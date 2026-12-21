import { auth, db, call, currentUser, logout, signInWithCustomToken, esc, showMsg, setBusy, formatDate,
         formatPhone, normalizePhone, scoreClass, classLabel, CLASSES, fillClassSelect, notConfiguredBanner } from './common.js';
import { readExamFile, questionProblem } from './excel.js';
import { examsOf, examFilterOptions, classTableHtml, summaryTableHtml, resultDetailHtml } from './results-table.js';
import { collection, doc, getDoc, getDocs, setDoc, deleteDoc, updateDoc, onSnapshot, query, orderBy, limit, writeBatch, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js";

notConfiguredBanner();
const $ = (id) => document.getElementById(id);

// Keep in sync with DEFAULT_SMS_TEMPLATE in functions/logic.js.
const DEFAULT_SMS_TEMPLATE = 'שלום, {שם} {משפחה} מכיתה {כיתה} קיבל ציון {ציון} במבחן "{מבחן}" בתוכנית מצויינים בהלכה.';
const PLACEHOLDERS = [
  ['{שם}', 'שם התלמיד', 'יוסי'],
  ['{משפחה}', 'משפחה', 'כהן'],
  ['{כיתה}', 'כיתה', 'ה1'],
  ['{מבחן}', 'שם המבחן', 'הלכות שבת'],
  ['{ציון}', 'ציון', '95'],
  ['{נכונות}', 'מספר התשובות הנכונות', '19'],
  ['{שאלות}', 'מספר השאלות', '20']
];

const state = { exams: [], students: [], results: [], editor: null };

// ---------------------------------------------------------------- login

$('logout').addEventListener('click', () => logout('admin.html'));

const { claims } = await currentUser();
$('loading').classList.add('hidden');
if (claims.halachaAdmin === true) start();
else $('login').classList.remove('hidden');

$('login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const password = $('password').value;
  if (!password) return showMsg($('login-msg'), 'צריך להקליד סיסמה.');
  setBusy($('login-btn'), true, 'נכנסים...');
  try {
    const res = await call('staffLogin', { who: 'admin', password });
    await signInWithCustomToken(auth, res.token);
    $('login').classList.add('hidden');
    start();
  } catch (err){
    showMsg($('login-msg'), err.message);
  }
  setBusy($('login-btn'), false);
});

function start(){
  $('main').classList.remove('hidden');
  $('logout').classList.remove('hidden');

  onSnapshot(query(collection(db, 'exams'), orderBy('createdAt', 'desc')), (snap) => {
    state.exams = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderExamList();
  });
  onSnapshot(collection(db, 'students'), (snap) => {
    state.students = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderStudents();
    renderResults();
  });
  onSnapshot(query(collection(db, 'results'), orderBy('submittedAt', 'desc')), (snap) => {
    state.results = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderResults();
  });
  loadSms();
}

$('tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (!b) return;
  document.querySelectorAll('#tabs button').forEach(x => x.classList.toggle('active', x === b));
  document.querySelectorAll('[data-panel]').forEach(p => p.classList.toggle('hidden', p.dataset.panel !== b.dataset.tab));
});

function modal(html){
  $('modal-body').innerHTML = html;
  $('modal').classList.remove('hidden');
}
function closeModal(){ $('modal').classList.add('hidden'); }
$('modal').addEventListener('click', (e) => { if (e.target.id === 'modal' || e.target.dataset.close !== undefined) closeModal(); });

// ---------------------------------------------------------------- exams

function renderExamList(){
  $('exams-empty').classList.toggle('hidden', state.exams.length > 0);
  $('exam-list').innerHTML = state.exams.map(e => `
    <div class="list-item">
      <div class="grow"><b>${esc(e.title)}</b><br><span class="muted">${e.questions.length} שאלות · ${formatDate(e.createdAt)}</span></div>
      <button class="btn white small" type="button" data-preview="${esc(e.id)}">תצוגה מקדימה</button>
      <button class="btn white small" type="button" data-edit="${esc(e.id)}">עריכה</button>
      <button class="btn red small" type="button" data-del="${esc(e.id)}">מחיקה</button>
    </div>`).join('');
}

$('exam-list').addEventListener('click', async (e) => {
  const edit = e.target.closest('[data-edit]');
  const del = e.target.closest('[data-del]');
  const preview = e.target.closest('[data-preview]');
  if (preview){
    const id = preview.dataset.preview;
    const exam = state.exams.find(x => x.id === id);
    const key = await getDoc(doc(db, 'examKeys', id));
    const correct = key.exists() ? key.data().correct : [];
    modal(previewHtml({ title: exam.title, questions: exam.questions.map((q, i) => ({ q: q.q, options: q.options, correct: correct[i] })) }));
  }
  if (edit){
    const id = edit.dataset.edit;
    const exam = state.exams.find(x => x.id === id);
    const key = await getDoc(doc(db, 'examKeys', id));
    const correct = key.exists() ? key.data().correct : [];
    openEditor({
      id, title: exam.title, createdAt: exam.createdAt,
      questions: exam.questions.map((q, i) => ({ q: q.q, options: [...q.options], correct: Number.isInteger(correct[i]) ? correct[i] : -1 }))
    });
  }
  if (del){
    const exam = state.exams.find(x => x.id === del.dataset.del);
    const openIn = await openInClasses(exam.id);
    if (openIn.length) return alert(`המבחן "${exam.title}" פתוח עכשיו בכיתה ${openIn.join(', ')}. אפשר למחוק אותו אחרי שהמבחן נסגר.`);
    if (!confirm(`למחוק את המבחן "${exam.title}"? תוצאות של תלמידים שכבר נבחנו נשארות.`)) return;
    const batch = writeBatch(db);
    batch.delete(doc(db, 'exams', exam.id));
    batch.delete(doc(db, 'examKeys', exam.id));
    await batch.commit();
    if (state.editor && state.editor.id === exam.id) closeEditor();
  }
});

$('file').addEventListener('change', async () => {
  const file = $('file').files[0];
  if (!file) return;
  showMsg($('file-msg'), 'קורא את הקובץ...', 'info');
  try {
    const questions = await readExamFile(file);
    showMsg($('file-msg'), '');
    openEditor({ id: null, title: file.name.replace(/\.xlsx$/i, ''), questions, fromFile: true });
    modal(previewHtml(state.editor, { afterUpload: true }));
  } catch (err){
    showMsg($('file-msg'), err.message);
  }
  $('file').value = '';
});

function openEditor(model){
  state.editor = model;
  $('editor-title').textContent = model.id ? 'עריכת מבחן' : 'מבחן חדש (בדיקה לפני שמירה)';
  $('exam-name').value = model.title;
  showMsg($('editor-msg'), '');
  renderEditor();
  $('editor').classList.remove('hidden');
  $('exam-list-card').classList.add('hidden');
  window.scrollTo({ top: 0 });
}

function closeEditor(){
  state.editor = null;
  $('editor').classList.add('hidden');
  $('exam-list-card').classList.remove('hidden');
}

$('editor-cancel').addEventListener('click', () => {
  if (confirm('לצאת בלי לשמור?')) closeEditor();
});

function problemOf(item){
  return questionProblem(item, item.boldCount || 0);
}

// ---------------------------------------------------------------- preview

// The exam as the students will see it, with the right answer marked and,
// at the top, what has to be fixed before saving.
function previewHtml(model, { afterUpload = false } = {}){
  const qs = model.questions;
  const problems = qs.map((q, i) => ({ i, row: q.row, p: problemOf(q) })).filter(x => x.p);
  const head = `
    <h2 style="margin-bottom:4px">${esc(model.title || 'מבחן')}</h2>
    <p class="muted" style="margin-top:0">תצוגה מקדימה: כך התלמידים יראו את המבחן. ${qs.length} שאלות.</p>
    ${problems.length ? `<div class="msg error">
        <div>יש ${problems.length} שאלות עם בעיה. צריך לתקן אותן (כאן במסך העריכה, או בקובץ ולטעון שוב) לפני השמירה:</div>
        <ul style="margin:6px 0 0;padding-inline-start:20px;font-weight:400">
          ${problems.map(x => `<li>שאלה ${x.i + 1}${x.row ? ` (שורה ${x.row} בקובץ)` : ''}: ${esc(x.p)}</li>`).join('')}
        </ul></div>`
      : '<div class="msg ok">כל השאלות תקינות.</div>'}
    <div class="notice">ציוני המבחנים יישלחו להורים. זוהי ההזדמנות לשמח אותם.</div>`;
  const body = qs.map((q, i) => {
    const p = problemOf(q);
    return `
    <div class="question" style="padding:12px;margin-bottom:10px;border-radius:16px;border:2px solid ${p ? 'var(--bad)' : 'var(--line)'}">
      <div class="q-num">שאלה ${i + 1} מתוך ${qs.length}${q.row ? ` · שורה ${q.row} בקובץ` : ''}</div>
      ${p ? `<div class="problem-text" style="margin-bottom:6px">${esc(p)}</div>` : ''}
      <div class="q-text">${esc(q.q) || '<span class="muted">(אין טקסט)</span>'}</div>
      ${q.options.map((o, j) => `
        <div class="option${q.correct === j ? ' correct' : ''}"><span>${esc(o) || '<span class="muted">(ריקה)</span>'}</span>${q.correct === j ? '<span class="tag">התשובה הנכונה</span>' : ''}</div>`).join('')}
    </div>`;
  }).join('');
  const foot = afterUpload
    ? '<button class="btn yellow block" type="button" data-close>המשך לעריכה ושמירה</button>'
    : '<button class="btn white block" type="button" data-close>סגירה</button>';
  return head + body + foot;
}

$('preview-btn').addEventListener('click', () => {
  state.editor.title = $('exam-name').value.trim();
  modal(previewHtml(state.editor));
});

function renderEditor(){
  const qs = state.editor.questions;
  $('q-list').innerHTML = qs.map((item, i) => {
    const problem = problemOf(item);
    return `
    <div class="q-edit${problem ? ' problem' : ''}" data-q="${i}">
      <div class="q-top">
        <b>שאלה ${i + 1}${item.row ? ` <span class="muted" style="font-weight:400">· שורה ${item.row} בקובץ</span>` : ''}</b>
        <span class="problem-text">${esc(problem)}</span>
        <button class="btn red small" type="button" data-act="del-q">מחיקת שאלה</button>
      </div>
      <textarea data-act="q-text" rows="2" aria-label="טקסט השאלה">${esc(item.q)}</textarea>
      <div style="margin-top:8px" class="muted">התשובה הנכונה מסומנת בעיגול:</div>
      ${item.options.map((opt, j) => `
        <div class="opt${item.correct === j ? ' is-correct' : ''}">
          <input type="radio" name="c${i}" data-act="correct" data-o="${j}"${item.correct === j ? ' checked' : ''} aria-label="תשובה נכונה">
          <input type="text" data-act="opt-text" data-o="${j}" value="${esc(opt)}" aria-label="תשובה ${j + 1}">
          <button class="btn white small" type="button" data-act="del-opt" data-o="${j}" title="מחיקת תשובה" aria-label="מחיקת תשובה">✕</button>
        </div>`).join('')}
      <button class="link-btn" type="button" data-act="add-opt">+ הוספת תשובה</button>
    </div>`;
  }).join('');
  updateSummary();
}

function updateSummary(){
  const qs = state.editor.questions;
  const bad = qs.filter(q => problemOf(q)).length;
  if (!qs.length) showMsg($('editor-summary'), 'אין שאלות במבחן.', 'error');
  else if (bad) showMsg($('editor-summary'), `${qs.length} שאלות. ב-${bad} מהן יש בעיה (מסומנות באדום), וצריך לתקן אותן לפני השמירה.`, 'error');
  else showMsg($('editor-summary'), `${qs.length} שאלות, הכול תקין.`, 'ok');
}

function refreshQuestion(i){
  const box = $('q-list').querySelector(`[data-q="${i}"]`);
  const item = state.editor.questions[i];
  const problem = problemOf(item);
  box.classList.toggle('problem', !!problem);
  box.querySelector('.problem-text').textContent = problem;
  box.querySelectorAll('.opt').forEach((el, j) => el.classList.toggle('is-correct', item.correct === j));
  updateSummary();
}

$('q-list').addEventListener('input', (e) => {
  const box = e.target.closest('[data-q]');
  if (!box) return;
  const i = Number(box.dataset.q);
  const item = state.editor.questions[i];
  const act = e.target.dataset.act;
  if (act === 'q-text') item.q = e.target.value.trim() ? e.target.value : '';
  if (act === 'opt-text') item.options[Number(e.target.dataset.o)] = e.target.value.trim();
  refreshQuestion(i);
});

$('q-list').addEventListener('change', (e) => {
  if (e.target.dataset.act !== 'correct') return;
  const i = Number(e.target.closest('[data-q]').dataset.q);
  const item = state.editor.questions[i];
  item.correct = Number(e.target.dataset.o);
  refreshQuestion(i);
});

$('q-list').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const i = Number(btn.closest('[data-q]').dataset.q);
  const qs = state.editor.questions;
  const item = qs[i];
  if (btn.dataset.act === 'del-q'){
    if (!confirm(`למחוק את שאלה ${i + 1}?`)) return;
    qs.splice(i, 1);
  }
  if (btn.dataset.act === 'add-opt') item.options.push('');
  if (btn.dataset.act === 'del-opt'){
    const j = Number(btn.dataset.o);
    item.options.splice(j, 1);
    if (item.correct === j) item.correct = -1;
    else if (item.correct > j) item.correct--;
  }
  renderEditor();
});

$('add-q').addEventListener('click', () => {
  state.editor.questions.push({ q: '', options: ['', '', ''], correct: -1 });
  renderEditor();
  const last = $('q-list').lastElementChild;
  last.scrollIntoView({ behavior: 'smooth', block: 'center' });
  last.querySelector('textarea').focus();
});

// Classes where the exam is open right now: changing or deleting it then would
// mix up the answers of students in the middle of it.
async function openInClasses(examId){
  const snap = await getDocs(collection(db, 'openExams'));
  return snap.docs.map(d => d.data())
    .filter(o => o.examId === examId && o.closesAt.toMillis() > Date.now())
    .map(o => classLabel(o.cls));
}

$('save-exam').addEventListener('click', async () => {
  const ed = state.editor;
  if (ed.id){
    const openIn = await openInClasses(ed.id);
    if (openIn.length) return showMsg($('editor-msg'), `המבחן פתוח עכשיו בכיתה ${openIn.join(', ')}. אפשר לשמור שינויים אחרי שהמבחן נסגר.`);
  }
  const title = $('exam-name').value.trim();
  if (!title) return showMsg($('editor-msg'), 'צריך לתת שם למבחן.');
  if (!ed.questions.length) return showMsg($('editor-msg'), 'אין שאלות במבחן.');
  const badIdx = ed.questions.findIndex(q => problemOf(q));
  if (badIdx >= 0){
    showMsg($('editor-msg'), `בשאלה ${badIdx + 1} יש בעיה: ${problemOf(ed.questions[badIdx])}`);
    $('q-list').querySelector(`[data-q="${badIdx}"]`).scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  setBusy($('save-exam'), true, 'שומרים...');
  try {
    const ref = ed.id ? doc(db, 'exams', ed.id) : doc(collection(db, 'exams'));
    const batch = writeBatch(db);
    batch.set(ref, {
      title,
      questions: ed.questions.map(q => ({ q: q.q.trim(), options: q.options.map(o => o.trim()) })),
      createdAt: ed.createdAt || serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    batch.set(doc(db, 'examKeys', ref.id), { correct: ed.questions.map(q => q.correct) });
    await batch.commit();
    closeEditor();
    showMsg($('file-msg'), `המבחן "${title}" נשמר.`, 'ok');
  } catch (err){
    console.error(err);
    showMsg($('editor-msg'), 'השמירה לא הצליחה. נסו שוב.');
  }
  setBusy($('save-exam'), false);
});

// ---------------------------------------------------------------- sms

$('chips').innerHTML = PLACEHOLDERS.map(([p, label]) => `<button class="chip" type="button" data-p="${p}" title="${label}">${label} ${p}</button>`).join('');
$('chips').addEventListener('click', (e) => {
  const b = e.target.closest('[data-p]');
  if (!b) return;
  const ta = $('sms-template');
  const s = ta.selectionStart ?? ta.value.length, en = ta.selectionEnd ?? ta.value.length;
  ta.value = ta.value.slice(0, s) + b.dataset.p + ta.value.slice(en);
  ta.focus();
  ta.selectionStart = ta.selectionEnd = s + b.dataset.p.length;
  updatePreview();
});
$('sms-template').addEventListener('input', updatePreview);

function updatePreview(){
  let text = $('sms-template').value || DEFAULT_SMS_TEMPLATE;
  for (const [p, , sample] of PLACEHOLDERS) text = text.split(p).join(sample);
  $('sms-preview').textContent = text;
  const parts = text.length <= 70 ? 1 : Math.ceil(text.length / 67);
  $('sms-length').textContent = `${text.length} תווים · ${parts} ${parts === 1 ? 'הודעה' : 'הודעות'} לכל הורה`;
}

async function loadSms(){
  const s = await getDoc(doc(db, 'settings', 'sms'));
  const d = s.exists() ? s.data() : {};
  $('sms-enabled').checked = d.enabled !== false;
  $('sms-sender').value = d.sender || '';
  $('sms-template').value = d.template || DEFAULT_SMS_TEMPLATE;
  updatePreview();
}

$('sms-save').addEventListener('click', async () => {
  const template = $('sms-template').value.trim();
  const sender = $('sms-sender').value.trim();
  if (!template) return showMsg($('sms-msg'), 'צריך לכתוב נוסח.');
  if ($('sms-enabled').checked && !sender) return showMsg($('sms-msg'), 'צריך למלא את שם השולח.');
  setBusy($('sms-save'), true, 'שומרים...');
  try {
    await setDoc(doc(db, 'settings', 'sms'), { template, sender, enabled: $('sms-enabled').checked, updatedAt: serverTimestamp() });
    showMsg($('sms-msg'), 'נשמר.', 'ok');
  } catch (err){
    showMsg($('sms-msg'), 'השמירה לא הצליחה.');
  }
  setBusy($('sms-save'), false);
});

// ---------------------------------------------------------------- results

fillClassSelect($('results-cls'), 'כל הכיתות');
$('results-cls').addEventListener('change', renderResults);
$('results-exam').addEventListener('change', renderResults);

const SMS_STATUS = { sent: 'נשלח', test: 'ניסיון (לא נשלח)', off: 'כבוי', failed: 'נכשל', pending: 'בשליחה' };

function renderResults(){
  const cls = $('results-cls').value;
  const inCls = state.results.filter(r => !cls || r.cls === cls);

  // Grades: a summary of class averages, then one students × exams table per class.
  const exams = examsOf(inCls);
  const f = examFilterOptions(exams, $('results-exam').value);
  $('results-exam').innerHTML = f.html;
  $('results-exam').value = f.value;
  const shown = f.value ? [f.value] : exams.ids;
  const has = exams.ids.length > 0;
  $('results-empty').classList.toggle('hidden', has);
  $('summary-wrap').classList.toggle('hidden', !has || !!cls);
  $('subs-card').classList.toggle('hidden', !has);
  $('summary-table').innerHTML = has && !cls ? summaryTableHtml(inCls, exams, shown) : '';
  $('class-tables').innerHTML = !has ? '' : CLASSES
    .filter(c => (!cls || c === cls) && inCls.some(r => r.cls === c))
    .map(c => {
      const results = inCls.filter(r => r.cls === c);
      const shownHere = shown.filter(id => results.some(r => r.examId === id));
      return `<div class="card"><h2>כיתה ${esc(classLabel(c))}</h2>${shownHere.length
        ? `<div class="table-wrap"><table>${classTableHtml(state.students.filter(s => s.cls === c), results, exams, shownHere)}</table></div>`
        : '<p class="muted">לא נבחנו במבחן הזה.</p>'}</div>`;
    }).join('');

  // Latest submissions with their SMS.
  const list = inCls.slice(0, 200);
  if (!list.length){ $('results-table').innerHTML = ''; return; }
  $('results-table').innerHTML = '<thead><tr><th>תאריך</th><th>כיתה</th><th>תלמיד</th><th>מבחן</th><th class="num">ציון</th><th>SMS</th><th></th></tr></thead><tbody>' +
    list.map(r => {
      const st = (r.sms && r.sms.status) || '';
      return `<tr>
        <td>${formatDate(r.submittedAt)}</td>
        <td>${esc(classLabel(r.cls))}</td>
        <td>${esc(r.first + ' ' + r.last)}</td>
        <td>${esc(r.examTitle)}</td>
        <td class="num"><span class="cell-score ${scoreClass(r.score)}" data-id="${esc(r.id)}" title="פירוט">${r.score}</span></td>
        <td>${esc(SMS_STATUS[st] || st)}${r.sms && r.sms.error ? `<br><span class="muted">${esc(r.sms.error)}</span>` : ''}</td>
        <td>${st === 'failed' || st === 'test' || st === 'off' ? `<button class="btn white small" type="button" data-resend="${esc(r.id)}">שליחה שוב</button>` : ''}
            <button class="btn red small" type="button" data-del-result="${esc(r.id)}" title="מחיקת התוצאה (התלמיד יוכל להיבחן שוב)">מחיקה</button></td>
      </tr>`;
    }).join('') + '</tbody>';
}

// A score in any table opens the student's answers.
document.querySelector('[data-panel="results"]').addEventListener('click', (e) => {
  const cell = e.target.closest('.cell-score[data-id]');
  const r = cell && state.results.find(x => x.id === cell.dataset.id);
  if (!r) return;
  modal(resultDetailHtml(r) + '<button class="btn white block" type="button" data-close style="margin-top:12px">סגירה</button>');
});

$('results-table').addEventListener('click', async (e) => {
  const resend = e.target.closest('[data-resend]');
  const del = e.target.closest('[data-del-result]');
  if (resend){
    setBusy(resend, true, 'שולח...');
    try {
      const res = await call('resendSms', { resultId: resend.dataset.resend });
      if (res.sms.status !== 'sent') alert('השליחה לא הצליחה: ' + (res.sms.error || SMS_STATUS[res.sms.status] || ''));
    } catch (err){ alert(err.message); }
    setBusy(resend, false);
  }
  if (del){
    const r = state.results.find(x => x.id === del.dataset.delResult);
    if (!confirm(`למחוק את התוצאה של ${r.first} ${r.last} במבחן "${r.examTitle}"? אחרי המחיקה הוא יוכל להיבחן עליו שוב.`)) return;
    await deleteDoc(doc(db, 'results', r.id));
  }
});

// ---------------------------------------------------------------- students

fillClassSelect($('students-cls'), 'כל הכיתות');
$('students-cls').addEventListener('change', renderStudents);

function renderStudents(){
  const cls = $('students-cls').value;
  const list = state.students.filter(s => !cls || s.cls === cls)
    .sort((a, b) => (CLASSES.indexOf(a.cls) - CLASSES.indexOf(b.cls)) || (a.last + a.first).localeCompare(b.last + b.first, 'he'));
  $('students-count').textContent = list.length;
  $('students-table').innerHTML = '<thead><tr><th>תלמיד</th><th>כיתה</th><th>פלאפון אבא</th><th>פלאפון אמא</th><th></th></tr></thead><tbody>' +
    list.map(s => `<tr>
      <td>${esc(s.first + ' ' + s.last)}</td>
      <td>${esc(classLabel(s.cls))}</td>
      <td dir="ltr" style="text-align:right">${esc(formatPhone(s.dadPhone))}</td>
      <td dir="ltr" style="text-align:right">${esc(formatPhone(s.momPhone))}</td>
      <td><button class="btn white small" type="button" data-edit-st="${esc(s.id)}">עריכה</button>
          <button class="btn red small" type="button" data-del-st="${esc(s.id)}">מחיקה</button></td>
    </tr>`).join('') + '</tbody>';
}

$('students-table').addEventListener('click', async (e) => {
  const edit = e.target.closest('[data-edit-st]');
  const del = e.target.closest('[data-del-st]');
  if (del){
    const s = state.students.find(x => x.id === del.dataset.delSt);
    if (confirm(`למחוק את ${s.first} ${s.last}? התוצאות שלו נשארות.`)) await deleteDoc(doc(db, 'students', s.id));
  }
  if (edit){
    const s = state.students.find(x => x.id === edit.dataset.editSt);
    modal(`
      <h2>עריכת תלמיד</h2>
      <div class="row">
        <div class="field"><label for="e-first">שם</label><input type="text" id="e-first" value="${esc(s.first)}"></div>
        <div class="field"><label for="e-last">משפחה</label><input type="text" id="e-last" value="${esc(s.last)}"></div>
      </div>
      <div class="field"><label for="e-cls">כיתה</label><select id="e-cls"></select></div>
      <div class="row">
        <div class="field"><label for="e-dad">פלאפון אבא</label><input type="tel" id="e-dad" value="${esc(s.dadPhone)}"></div>
        <div class="field"><label for="e-mom">פלאפון אמא</label><input type="tel" id="e-mom" value="${esc(s.momPhone)}"></div>
      </div>
      <div class="msg" id="e-msg" hidden></div>
      <div class="row"><button class="btn yellow" type="button" id="e-save">שמירה</button><button class="btn white" type="button" data-close>ביטול</button></div>`);
    fillClassSelect($('e-cls'));
    $('e-cls').value = s.cls;
    $('e-save').addEventListener('click', async () => {
      const first = $('e-first').value.trim(), last = $('e-last').value.trim(), cls = $('e-cls').value;
      const dadPhone = normalizePhone($('e-dad').value), momPhone = normalizePhone($('e-mom').value);
      if (!first || !last || !cls) return showMsg($('e-msg'), 'צריך למלא שם, משפחה וכיתה.');
      if (!dadPhone || !momPhone) return showMsg($('e-msg'), 'מספר פלאפון לא תקין.');
      const phones = [...new Set([dadPhone, momPhone])];
      const clash = state.students.find(x => x.id !== s.id && x.cls === cls && x.phones.some(p => phones.includes(p)));
      if (clash) return showMsg($('e-msg'), `בכיתה הזו כבר רשום ${clash.first} ${clash.last} עם אחד מהמספרים האלה.`);
      try {
        await updateDoc(doc(db, 'students', s.id), { first, last, cls, dadPhone, momPhone, phones });
        closeModal();
      } catch (err){ showMsg($('e-msg'), 'השמירה לא הצליחה.'); }
    });
  }
});
