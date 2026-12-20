// Pure helpers shared by the Cloud Functions. Kept apart from index.js so they
// can be tested without Firebase (tests/logic.test.mjs).

// Keep in sync with CLASSES in js/common.js and validCls() in firestore.rules.
const CLASSES = ['ד1', 'ד2', 'ה1', 'ה2', 'ו1', 'ו2'];

const EXAM_MINUTES = 60;
// Extra time the server accepts after the exam closes, for a submission that
// was sent at the last second (slow network, a clock that is a bit off).
const SUBMIT_GRACE_MS = 2 * 60 * 1000;

const DEFAULT_SMS_TEMPLATE =
  'שלום, {שם} {משפחה} מכיתה {כיתה} קיבל ציון {ציון} במבחן "{מבחן}" בתוכנית מצויינים בהלכה.';

// "050-123 4567", "+972501234567", "972-50-1234567" -> "0501234567".
// Returns '' when it is not an Israeli mobile number.
function normalizePhone(raw){
  let d = String(raw == null ? '' : raw).replace(/\D/g, '');
  if (d.startsWith('972')) d = '0' + d.slice(3);
  return /^05\d{8}$/.test(d) ? d : '';
}

function cleanName(raw){
  return String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim().slice(0, 40);
}

// questions: [{ q, options: [..] }], correct: [index per question],
// answers: [index or null per question].
function grade(questions, correct, answers){
  const details = questions.map((item, i) => {
    const chosen = Number.isInteger(answers && answers[i]) ? answers[i] : null;
    return {
      q: item.q,
      options: item.options,
      chosen,
      correct: correct[i],
      ok: chosen !== null && chosen === correct[i]
    };
  });
  const total = details.length;
  const correctCount = details.filter(d => d.ok).length;
  const score = total ? Math.round(correctCount * 100 / total) : 0;
  return { details, total, correctCount, score };
}

// Keeps only whole numbers that point at an existing option; anything else
// counts as "not answered".
function cleanAnswers(raw, questions){
  const list = Array.isArray(raw) ? raw : [];
  return questions.map((item, i) => {
    const a = list[i];
    return Number.isInteger(a) && a >= 0 && a < item.options.length ? a : null;
  });
}

function fillTemplate(template, vars){
  return String(template || DEFAULT_SMS_TEMPLATE).replace(/\{([^{}]+)\}/g, (m, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : m);
}

function smsVars(student, result){
  return {
    'שם': student.first || '',
    'משפחה': student.last || '',
    'כיתה': student.cls || '',
    'מבחן': result.examTitle || '',
    'ציון': result.score,
    'נכונות': result.correctCount,
    'שאלות': result.total
  };
}

module.exports = {
  CLASSES, EXAM_MINUTES, SUBMIT_GRACE_MS, DEFAULT_SMS_TEMPLATE,
  normalizePhone, cleanName, grade, cleanAnswers, fillTemplate, smsVars
};
