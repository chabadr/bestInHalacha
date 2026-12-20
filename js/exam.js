import { db, call, currentUser, logout, esc, showMsg, setBusy, formatDate, formatClock, scoreClass, classLabel, notConfiguredBanner } from './common.js';
import { doc, getDoc, setDoc, onSnapshot, collection, query, where, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js";

notConfiguredBanner();
const $ = (id) => document.getElementById(id);

const state = {
  studentId: null,
  cls: null,
  open: null,          // openExams/{cls}
  results: new Map(),  // examId -> result
  resultsLoaded: false,
  openLoaded: false,
  exam: null,          // { id, title, questions }
  answers: [],
  submitting: false,
  justSubmitted: null  // examId
};

$('logout').addEventListener('click', () => logout('login.html'));

const { user, claims } = await currentUser();
if (!user || claims.role !== 'student'){
  location.replace('login.html');
} else {
  start(claims);
}

async function start(claims){
  state.studentId = claims.studentId;
  state.cls = claims.cls;

  getDoc(doc(db, 'students', state.studentId)).then((s) => {
    if (!s.exists()){ logout('login.html'); return; }
    const d = s.data();
    $('who').textContent = `${d.first} ${d.last} · ${classLabel(d.cls)}`;
  }).catch(() => {});

  onSnapshot(doc(db, 'openExams', state.cls), (snap) => {
    state.open = snap.exists() ? snap.data() : null;
    state.openLoaded = true;
    render();
  }, () => { state.openLoaded = true; render(); });

  onSnapshot(query(collection(db, 'results'), where('studentId', '==', state.studentId)), (snap) => {
    state.results = new Map(snap.docs.map(d => [d.data().examId, d.data()]));
    state.resultsLoaded = true;
    render();
  }, () => { state.resultsLoaded = true; render(); });

  setInterval(tick, 1000);
}

function isOpenForMe(){
  const o = state.open;
  return !!(o && o.closesAt.toMillis() > Date.now() && !state.results.has(o.examId));
}

async function render(){
  if (!state.openLoaded || !state.resultsLoaded) return;
  $('loading').classList.add('hidden');

  if (isOpenForMe()){
    if (!state.exam || state.exam.id !== state.open.examId) await loadExam(state.open.examId);
    if (state.exam){
      $('exam').classList.remove('hidden');
      $('last').classList.add('hidden');
      $('history').classList.add('hidden');
      tick();
      return;
    }
  }

  // An exam was being shown and is now closed (time is up or the teacher
  // closed it): hand in what was marked.
  if (state.exam && !state.results.has(state.exam.id) && !state.submitting){
    submit(true);
    return;
  }

  $('exam').classList.add('hidden');
  renderLast();
  renderHistory();
}

async function loadExam(examId){
  try {
    const [examSnap, draftSnap] = await Promise.all([
      getDoc(doc(db, 'exams', examId)),
      getDoc(doc(db, 'drafts', `${examId}_${state.studentId}`)).catch(() => null)
    ]);
    if (!examSnap.exists()) return;
    const exam = examSnap.data();
    state.exam = { id: examId, title: exam.title, questions: exam.questions };
    const saved = draftSnap && draftSnap.exists() ? draftSnap.data().answers : [];
    state.answers = exam.questions.map((_, i) => Number.isInteger(saved[i]) ? saved[i] : null);
    renderQuestions();
  } catch (e){
    console.error(e);
  }
}

function renderQuestions(){
  const ex = state.exam;
  $('exam-title').textContent = ex.title;
  $('questions').innerHTML = ex.questions.map((q, i) => `
    <div class="card question" id="q${i}">
      <div class="q-num">שאלה ${i + 1} מתוך ${ex.questions.length}</div>
      <div class="q-text">${esc(q.q)}</div>
      ${q.options.map((opt, j) => `
        <label class="option${state.answers[i] === j ? ' selected' : ''}">
          <input type="radio" name="q${i}" value="${j}"${state.answers[i] === j ? ' checked' : ''}>
          <span>${esc(opt)}</span>
        </label>`).join('')}
    </div>`).join('');
  updateProgress();
}

$('questions').addEventListener('change', (e) => {
  const input = e.target;
  if (input.type !== 'radio') return;
  const i = Number(input.name.slice(1));
  state.answers[i] = Number(input.value);
  const card = $('q' + i);
  card.classList.remove('unanswered');
  card.querySelectorAll('.option').forEach((l, j) => l.classList.toggle('selected', j === state.answers[i]));
  updateProgress();
  saveDraftSoon();
});

function updateProgress(){
  const done = state.answers.filter(a => a !== null).length;
  $('progress').textContent = `ענית על ${done} מתוך ${state.answers.length}`;
}

let saveTimer = null;
function saveDraftSoon(){
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveDraft, 500);
}
async function saveDraft(){
  if (!state.exam) return;
  try {
    await setDoc(doc(db, 'drafts', `${state.exam.id}_${state.studentId}`), {
      examId: state.exam.id,
      studentId: state.studentId,
      cls: state.cls,
      answers: state.answers,
      updatedAt: serverTimestamp()
    });
    $('saved-note').textContent = 'התשובות נשמרו.';
  } catch (e){
    $('saved-note').textContent = 'שמירת התשובות לא הצליחה. כדאי לבדוק את החיבור לאינטרנט.';
  }
}

function tick(){
  if (!state.open || $('exam').classList.contains('hidden')) return;
  const left = state.open.closesAt.toMillis() - Date.now();
  $('timer').textContent = formatClock(left);
  $('timer').classList.toggle('low', left < 5 * 60 * 1000);
  if (left <= 0 && !state.submitting) render();
}

$('submit').addEventListener('click', () => {
  const missing = state.answers.map((a, i) => a === null ? i : -1).filter(i => i >= 0);
  document.querySelectorAll('.question').forEach((el, i) => el.classList.toggle('unanswered', missing.includes(i)));
  $('confirm-text').textContent = missing.length
    ? `לא ענית על ${missing.length} שאלות (מסומנות בצהוב). אחרי ההגשה אי אפשר לשנות.`
    : 'ענית על כל השאלות. אחרי ההגשה אי אפשר לשנות.';
  $('confirm').classList.remove('hidden');
});
$('confirm-no').addEventListener('click', () => $('confirm').classList.add('hidden'));
$('confirm-yes').addEventListener('click', () => { $('confirm').classList.add('hidden'); submit(false); });

async function submit(auto){
  if (state.submitting || !state.exam) return;
  state.submitting = true;
  clearTimeout(saveTimer);
  const examId = state.exam.id;
  setBusy($('submit'), true, 'מגישים...');
  showMsg($('exam-msg'), auto ? 'הזמן נגמר. המבחן מוגש...' : '', 'info');
  try {
    const res = await call('submitExam', { examId, answers: state.answers, auto });
    state.results.set(examId, res.result);
  } catch (err){
    // Closed before we got there: the server grades the saved answers itself.
    if (!['functions/deadline-exceeded', 'functions/failed-precondition'].includes(err.code)){
      showMsg($('exam-msg'), err.message);
      setBusy($('submit'), false);
      state.submitting = false;
      return;
    }
  }
  state.justSubmitted = examId;
  state.exam = null;
  state.submitting = false;
  setBusy($('submit'), false);
  showMsg($('exam-msg'), '');
  window.scrollTo({ top: 0 });
  render();
}

function renderLast(){
  const id = state.justSubmitted;
  const r = id && state.results.get(id);
  if (!id){ $('last').classList.add('hidden'); return; }
  $('last').classList.remove('hidden');
  if (!r){
    $('last').innerHTML = `<div class="card center"><h2>המבחן הוגש</h2><p class="muted">הציון ייבדק בעוד כמה דקות ויופיע כאן.</p></div>`;
    return;
  }
  $('last').innerHTML = `
    <div class="card center">
      <h2>${esc(r.examTitle)}</h2>
      <div class="score-badge ${scoreClass(r.score)}">${r.score}</div>
      <p><b>${r.correctCount}</b> תשובות נכונות מתוך <b>${r.total}</b></p>
      <p class="muted">הציון נשלח להורים.</p>
    </div>
    <div class="card"><h2>איפה טעית</h2>${detailsHtml(r)}</div>`;
}

function renderHistory(){
  const list = [...state.results.values()].sort((a, b) => b.submittedAt.toMillis() - a.submittedAt.toMillis());
  $('history').classList.remove('hidden');
  $('history-empty').classList.toggle('hidden', list.length > 0);
  if (state.open && state.open.closesAt.toMillis() > Date.now() && state.results.has(state.open.examId)){
    $('history-empty').classList.add('hidden');
  }
  $('history-list').innerHTML = list.map(r => `
    <li>
      <button class="result-row" type="button" data-id="${esc(r.examId)}" aria-expanded="false">
        <span class="name">${esc(r.examTitle)}</span>
        <span class="date">${formatDate(r.submittedAt)}</span>
        <span class="pill ${scoreClass(r.score)}">${r.score}</span>
      </button>
      <div class="result-details hidden"></div>
    </li>`).join('');
}

$('history-list').addEventListener('click', (e) => {
  const btn = e.target.closest('.result-row');
  if (!btn) return;
  const box = btn.nextElementSibling;
  const opening = box.classList.contains('hidden');
  if (opening && !box.innerHTML){
    const r = state.results.get(btn.dataset.id);
    box.innerHTML = `<p><b>${r.correctCount}</b> נכונות מתוך <b>${r.total}</b></p>` + detailsHtml(r);
  }
  box.classList.toggle('hidden', !opening);
  btn.setAttribute('aria-expanded', String(opening));
});

function detailsHtml(r){
  const wrong = r.details.filter(d => !d.ok).length;
  const head = wrong ? '' : '<p class="msg ok">כל התשובות נכונות. כל הכבוד!</p>';
  return head + r.details.map((d, i) => `
    <div class="question" style="padding:10px 0">
      <div class="q-num">שאלה ${i + 1} · ${d.ok ? '<span style="color:var(--ok)">נכון ✓</span>' : (d.chosen === null ? '<span style="color:var(--bad)">לא נענתה</span>' : '<span style="color:var(--bad)">טעות ✗</span>')}</div>
      <div class="q-text">${esc(d.q)}</div>
      ${d.options.map((opt, j) => {
        let cls = '', tag = '';
        if (j === d.correct){ cls = 'correct'; tag = j === d.chosen ? 'התשובה שלך ✓' : 'התשובה הנכונה'; }
        else if (j === d.chosen){ cls = 'wrong'; tag = 'התשובה שלך'; }
        return `<div class="option ${cls}"><span>${esc(opt)}</span>${tag ? `<span class="tag">${tag}</span>` : ''}</div>`;
      }).join('')}
    </div>`).join('<hr class="divider" style="margin:6px 0">');
}
