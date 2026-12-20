// Cloud Functions of מצויינים בהלכה. Everything a student must not see or
// change on their own goes through here: the list of students and their
// phones, the correct answers, the grade, and the SMS to the parents.

const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { setGlobalOptions } = require('firebase-functions/v2');
const { defineSecret } = require('firebase-functions/params');
const logger = require('firebase-functions/logger');
const admin = require('firebase-admin');
const crypto = require('crypto');
const https = require('https');
const L = require('./logic');

const { getFirestore, FieldValue, Timestamp } = require('firebase-admin/firestore');

admin.initializeApp();
// The site has its own database in the project, so its rules and data never
// touch the class board's (default) database. Keep in sync with DATABASE in js/config.js.
const db = getFirestore('halacha');

// Tel Aviv. Keep in sync with REGION in js/config.js.
setGlobalOptions({ region: 'me-west1', maxInstances: 10 });

// The project is shared with the class board, whose admin has the claim
// 'admin'; this site's admin gets 'halachaAdmin' so the two stay apart.
const ADMIN_PASSWORD = defineSecret('HALACHA_ADMIN_PASSWORD');
// One password for all the teachers; the class is picked from the menu.
const TEACHER_PASSWORD = defineSecret('HALACHA_TEACHER_PASSWORD');
const SMS4FREE_KEY = defineSecret('SMS4FREE_KEY');
const SMS4FREE_USER = defineSecret('SMS4FREE_USER');
const SMS4FREE_PASS = defineSecret('SMS4FREE_PASS');
const SMS_SECRETS = [SMS4FREE_KEY, SMS4FREE_USER, SMS4FREE_PASS];

const IS_EMULATOR = process.env.FUNCTIONS_EMULATOR === 'true';

// ---------------------------------------------------------------- helpers

function fail(code, message){
  throw new HttpsError(code, message);
}

function clientIp(request){
  const raw = request.rawRequest || {};
  const fwd = String((raw.headers && raw.headers['x-forwarded-for']) || '').split(',')[0].trim();
  return fwd || raw.ip || 'unknown';
}

function hashKey(...parts){
  return crypto.createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 40);
}

// Counts failed attempts per key in a time window. A school computer room
// shares one address, so the limits are generous: they only stop someone
// from trying many numbers or passwords one after the other.
async function assertNotLocked(key, maxFails, windowMs){
  const snap = await db.collection('rateLimits').doc(key).get();
  const d = snap.exists ? snap.data() : null;
  if (d && d.windowStart + windowMs > Date.now() && d.fails >= maxFails){
    const minutes = Math.ceil((d.windowStart + windowMs - Date.now()) / 60000);
    fail('resource-exhausted', `יותר מדי ניסיונות. אפשר לנסות שוב בעוד ${minutes} דקות.`);
  }
}

async function recordFail(key, windowMs){
  const ref = db.collection('rateLimits').doc(key);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const d = snap.exists ? snap.data() : null;
    const now = Date.now();
    if (!d || d.windowStart + windowMs <= now) tx.set(ref, { fails: 1, windowStart: now });
    else tx.update(ref, { fails: d.fails + 1 });
  });
}

function requireStudent(request){
  const t = request.auth && request.auth.token;
  if (!t || t.role !== 'student' || !t.studentId || !t.cls) fail('unauthenticated', 'צריך להיכנס מחדש.');
  return { studentId: t.studentId, cls: t.cls };
}

function requireTeacher(request){
  const t = request.auth && request.auth.token;
  if (!t || t.role !== 'teacher' || !L.CLASSES.includes(t.cls)) fail('unauthenticated', 'צריך להיכנס מחדש כמורה.');
  return { uid: request.auth.uid, cls: t.cls };
}

function samePassword(given, expected){
  const a = Buffer.from(String(given || ''));
  const b = Buffer.from(String(expected || ''));
  return b.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function findStudentsByPhone(cls, phones){
  const snap = await db.collection('students')
    .where('cls', '==', cls)
    .where('phones', 'array-contains-any', phones)
    .limit(2)
    .get();
  return snap.docs;
}

// ---------------------------------------------------------------- SMS

// Keep in sync with SMS_ERRORS in js/admin.js.
const SMS4FREE_ERRORS = {
  0: 'שגיאה כללית',
  '-1': 'מפתח, שם משתמש או סיסמה שגויים',
  '-2': 'שם או מספר שולח ההודעה שגוי',
  '-3': 'לא נמצאו נמענים',
  '-4': 'יתרת ההודעות נמוכה',
  '-5': 'הודעה לא מתאימה',
  '-6': 'צריך לאמת מספר שולח'
};

function postSms(body){
  return new Promise((resolve, reject) => {
    const json = JSON.stringify(body);
    const req = https.request({
      hostname: 'api.sms4free.co.il',
      path: '/ApiSMS/SendSMS',
      method: 'POST',
      timeout: 15000,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(json) }
    }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve(parseInt(data, 10)));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.write(json);
    req.end();
  });
}

// Sends the grade to both parents. Never throws: the result is already saved,
// and a failed SMS is only written next to it so the admin can see it.
async function sendGradeSms(student, result){
  const settingsSnap = await db.collection('settings').doc('sms').get();
  const settings = settingsSnap.exists ? settingsSnap.data() : {};
  const msg = L.fillTemplate(settings.template, L.smsVars(student, result));
  const phones = [...new Set([student.dadPhone, student.momPhone].filter(Boolean))];
  const sender = settings.sender || '';

  if (settings.enabled === false) return { status: 'off', msg, phones };
  if (IS_EMULATOR){
    logger.info('SMS (emulator, not sent)', { phones, msg });
    return { status: 'test', msg, phones };
  }
  if (!sender) return { status: 'failed', error: 'לא הוגדר שולח ההודעה (בעמוד הניהול)', msg, phones };

  try {
    const code = await postSms({
      key: SMS4FREE_KEY.value(), user: SMS4FREE_USER.value(), pass: SMS4FREE_PASS.value(),
      sender, recipient: phones.join(';'), msg
    });
    if (Number.isNaN(code) || code <= 0){
      return { status: 'failed', error: SMS4FREE_ERRORS[String(code)] || ('קוד שגיאה ' + code), msg, phones };
    }
    return { status: 'sent', count: code, msg, phones };
  } catch (e){
    logger.error('SMS failed', e);
    return { status: 'failed', error: 'אין חיבור לשירות ההודעות', msg, phones };
  }
}

// ---------------------------------------------------------------- grading

// Grades one student's answers and saves the result once. Returns the saved
// result (also when it was saved before) and sends the SMS the first time.
async function gradeAndSave({ studentId, examId, answers, auto }){
  const resultRef = db.collection('results').doc(`${examId}_${studentId}`);
  const draftRef = db.collection('drafts').doc(`${examId}_${studentId}`);

  const outcome = await db.runTransaction(async (tx) => {
    const [resultSnap, studentSnap, examSnap, keySnap] = await Promise.all([
      tx.get(resultRef),
      tx.get(db.collection('students').doc(studentId)),
      tx.get(db.collection('exams').doc(examId)),
      tx.get(db.collection('examKeys').doc(examId))
    ]);
    if (resultSnap.exists){
      tx.delete(draftRef);
      return { result: resultSnap.data(), isNew: false };
    }
    if (!studentSnap.exists) fail('not-found', 'התלמיד לא נמצא.');
    if (!examSnap.exists || !keySnap.exists) fail('not-found', 'המבחן לא נמצא.');

    const student = studentSnap.data();
    const exam = examSnap.data();
    const clean = L.cleanAnswers(answers, exam.questions);
    const g = L.grade(exam.questions, keySnap.data().correct, clean);
    const result = {
      studentId, examId,
      cls: student.cls, first: student.first, last: student.last,
      examTitle: exam.title,
      answers: clean,
      details: g.details, total: g.total, correctCount: g.correctCount, score: g.score,
      auto: !!auto,
      submittedAt: Timestamp.now(),
      sms: { status: 'pending' }
    };
    tx.set(resultRef, result);
    tx.delete(draftRef);
    return { result, student, isNew: true };
  });

  if (outcome.isNew){
    const sms = await sendGradeSms(outcome.student, outcome.result);
    await resultRef.update({ sms });
    outcome.result.sms = sms;
  }
  return outcome.result;
}

// Grades what was left in drafts once their exam is no longer open: a student
// who closed the page, ran out of time or whose teacher closed the exam early.
async function finalizeDrafts(onlyCls){
  let q = db.collection('drafts');
  if (onlyCls) q = q.where('cls', '==', onlyCls);
  const drafts = await q.get();
  const openCache = {};
  const now = Date.now();
  let done = 0;
  for (const d of drafts.docs){
    const draft = d.data();
    if (!(draft.cls in openCache)){
      const s = await db.collection('openExams').doc(draft.cls).get();
      openCache[draft.cls] = s.exists ? s.data() : null;
    }
    const open = openCache[draft.cls];
    const stillOpen = open && open.examId === draft.examId && open.closesAt.toMillis() + L.SUBMIT_GRACE_MS > now;
    if (stillOpen) continue;
    try {
      await gradeAndSave({ studentId: draft.studentId, examId: draft.examId, answers: draft.answers, auto: true });
      done++;
    } catch (e){
      logger.error('finalize draft failed', d.id, e);
      if (e instanceof HttpsError && e.code === 'not-found') await d.ref.delete();
    }
  }
  return done;
}

// ---------------------------------------------------------------- students

exports.registerStudent = onCall(async (request) => {
  const data = request.data || {};
  const first = L.cleanName(data.first);
  const last = L.cleanName(data.last);
  const cls = String(data.cls || '');
  const dadPhone = L.normalizePhone(data.dadPhone);
  const momPhone = L.normalizePhone(data.momPhone);

  if (!first || !last) fail('invalid-argument', 'צריך למלא שם ומשפחה.');
  if (!L.CLASSES.includes(cls)) fail('invalid-argument', 'צריך לבחור כיתה.');
  if (!dadPhone) fail('invalid-argument', 'מספר הפלאפון של אבא לא תקין.');
  if (!momPhone) fail('invalid-argument', 'מספר הפלאפון של אמא לא תקין.');

  const limitKey = hashKey('register', clientIp(request));
  await assertNotLocked(limitKey, 40, 60 * 60 * 1000);
  await recordFail(limitKey, 60 * 60 * 1000); // every registration counts here

  const phones = [...new Set([dadPhone, momPhone])];
  const existing = await findStudentsByPhone(cls, phones);
  if (existing.length) fail('already-exists', 'בכיתה הזו כבר רשום תלמיד עם אחד ממספרי הפלאפון האלה.');

  const ref = await db.collection('students').add({
    first, last, cls, dadPhone, momPhone, phones,
    createdAt: FieldValue.serverTimestamp()
  });
  return { id: ref.id, first, last, cls };
});

exports.studentLogin = onCall(async (request) => {
  const data = request.data || {};
  const cls = String(data.cls || '');
  const phone = L.normalizePhone(data.phone);
  if (!L.CLASSES.includes(cls)) fail('invalid-argument', 'צריך לבחור כיתה.');
  if (!phone) fail('invalid-argument', 'מספר הפלאפון לא תקין.');

  const limitKey = hashKey('login', clientIp(request));
  const windowMs = 15 * 60 * 1000;
  await assertNotLocked(limitKey, 30, windowMs);

  const docs = await findStudentsByPhone(cls, [phone]);
  if (!docs.length){
    await recordFail(limitKey, windowMs);
    fail('not-found', 'לא נמצא תלמיד בכיתה הזו עם המספר הזה.');
  }
  const doc = docs[0];
  const s = doc.data();
  const token = await admin.auth().createCustomToken('st_' + doc.id, { role: 'student', studentId: doc.id, cls: s.cls });
  return { token, first: s.first, last: s.last, cls: s.cls };
});

exports.submitExam = onCall({ secrets: SMS_SECRETS }, async (request) => {
  const { studentId, cls } = requireStudent(request);
  const examId = String((request.data || {}).examId || '');
  const openSnap = await db.collection('openExams').doc(cls).get();
  const open = openSnap.exists ? openSnap.data() : null;

  const already = await db.collection('results').doc(`${examId}_${studentId}`).get();
  if (already.exists) return { result: already.data() };

  if (!open || open.examId !== examId) fail('failed-precondition', 'המבחן הזה כבר לא פתוח.');
  if (Date.now() > open.closesAt.toMillis() + L.SUBMIT_GRACE_MS) fail('deadline-exceeded', 'זמן המבחן נגמר.');

  const result = await gradeAndSave({ studentId, examId, answers: (request.data || {}).answers, auto: !!(request.data || {}).auto });
  return { result };
});

// ---------------------------------------------------------------- teachers

exports.openExam = onCall({ secrets: SMS_SECRETS }, async (request) => {
  const teacher = requireTeacher(request);
  const examId = String((request.data || {}).examId || '');
  const examSnap = await db.collection('exams').doc(examId).get();
  if (!examSnap.exists) fail('not-found', 'המבחן לא נמצא.');

  const ref = db.collection('openExams').doc(teacher.cls);
  const cur = await ref.get();
  if (cur.exists && cur.data().closesAt.toMillis() > Date.now()){
    fail('failed-precondition', 'כבר פתוח מבחן בכיתה. צריך לסגור אותו קודם.');
  }
  // Grade whatever was left of the previous exam before it is replaced.
  await finalizeDrafts(teacher.cls);

  const now = Date.now();
  const doc = {
    examId,
    examTitle: examSnap.data().title,
    cls: teacher.cls,
    openedBy: teacher.uid,
    openedAt: Timestamp.fromMillis(now),
    closesAt: Timestamp.fromMillis(now + L.EXAM_MINUTES * 60 * 1000)
  };
  await ref.set(doc);
  return { ok: true, closesAt: doc.closesAt.toMillis() };
});

exports.closeExam = onCall({ secrets: SMS_SECRETS }, async (request) => {
  const teacher = requireTeacher(request);
  const ref = db.collection('openExams').doc(teacher.cls);
  const cur = await ref.get();
  if (cur.exists && cur.data().closesAt.toMillis() > Date.now()){
    // Moved back by the grace time, so drafts are graded right away.
    await ref.update({ closesAt: Timestamp.fromMillis(Date.now() - L.SUBMIT_GRACE_MS), closedEarly: true });
  }
  const graded = await finalizeDrafts(teacher.cls);
  return { ok: true, graded };
});

exports.finalizeExpiredDrafts = onSchedule({
  schedule: 'every 5 minutes',
  timeZone: 'Asia/Jerusalem',
  secrets: SMS_SECRETS
}, async () => {
  const n = await finalizeDrafts(null);
  if (n) logger.info('finalized drafts', n);
});

// ---------------------------------------------------------------- staff login

// Teachers and the admin: "who" is a class (teacher of that class, with the
// teachers' password) or 'admin' (with the admin password).
exports.staffLogin = onCall({ secrets: [ADMIN_PASSWORD, TEACHER_PASSWORD] }, async (request) => {
  const data = request.data || {};
  const who = String(data.who || '');
  const isAdmin = who === 'admin';
  if (!isAdmin && !L.CLASSES.includes(who)) fail('invalid-argument', 'צריך לבחור כיתה או מנהל.');

  // The passwords are short, so besides the limit per computer there is a
  // limit for everyone together: guessing from many computers stops too.
  const key = hashKey('staff', clientIp(request));
  const globalKey = 'staff-all-' + (isAdmin ? 'admin' : 'teachers');
  const windowMs = 15 * 60 * 1000;
  const globalWindowMs = 60 * 60 * 1000;
  await assertNotLocked(key, 10, windowMs);
  await assertNotLocked(globalKey, 30, globalWindowMs);

  const ok = samePassword(data.password, isAdmin ? ADMIN_PASSWORD.value() : TEACHER_PASSWORD.value());
  if (!ok){
    await recordFail(key, windowMs);
    await recordFail(globalKey, globalWindowMs);
    fail('permission-denied', 'הסיסמה שגויה.');
  }
  const token = isAdmin
    ? await admin.auth().createCustomToken('halacha-admin', { halachaAdmin: true })
    : await admin.auth().createCustomToken('halacha-teacher-' + who, { role: 'teacher', cls: who });
  return { token, who };
});

// Lets the admin send the SMS of a result again (after fixing the sender, say).
exports.resendSms = onCall({ secrets: SMS_SECRETS }, async (request) => {
  if (!request.auth || request.auth.token.halachaAdmin !== true) fail('permission-denied', 'רק למנהל.');
  const id = String((request.data || {}).resultId || '');
  const ref = db.collection('results').doc(id);
  const snap = await ref.get();
  if (!snap.exists) fail('not-found', 'התוצאה לא נמצאה.');
  const result = snap.data();
  const studentSnap = await db.collection('students').doc(result.studentId).get();
  if (!studentSnap.exists) fail('not-found', 'התלמיד לא נמצא.');
  const sms = await sendGradeSms(studentSnap.data(), result);
  await ref.update({ sms });
  return { sms };
});
