import { db, call, currentUser, logout, esc, showMsg, setBusy, formatDate, formatClock, scoreClass, classLabel, notConfiguredBanner } from './common.js';
import { examsOf, examFilterOptions, classTableHtml, resultDetailHtml } from './results-table.js';
import { doc, onSnapshot, collection, query, where, orderBy }
  from "https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js";

notConfiguredBanner();
const $ = (id) => document.getElementById(id);

const state = { cls: null, exams: [], students: [], results: [], open: null, busy: false };

$('logout').addEventListener('click', () => logout('login.html'));
$('modal-close').addEventListener('click', () => $('modal').classList.add('hidden'));
$('modal').addEventListener('click', (e) => { if (e.target.id === 'modal') $('modal').classList.add('hidden'); });

const { claims } = await currentUser();
if (claims.role !== 'teacher' || !claims.cls){
  location.replace('login.html');
} else {
  $('loading').classList.add('hidden');
  start(claims.cls);
}

function start(cls){
  state.cls = cls;
  $('main').classList.remove('hidden');
  $('who').textContent = `מורה · כיתה ${classLabel(state.cls)}`;
  $('title').textContent = `כיתה ${classLabel(state.cls)}`;

  onSnapshot(query(collection(db, 'exams'), orderBy('createdAt', 'desc')), (snap) => {
    state.exams = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderOpen();
    renderResults();
  });
  onSnapshot(query(collection(db, 'students'), where('cls', '==', state.cls)), (snap) => {
    state.students = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.last + a.first).localeCompare(b.last + b.first, 'he'));
    renderOpen();
    renderResults();
  });
  onSnapshot(query(collection(db, 'results'), where('cls', '==', state.cls)), (snap) => {
    state.results = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderOpen();
    renderResults();
  });
  onSnapshot(doc(db, 'openExams', state.cls), (snap) => {
    state.open = snap.exists() ? snap.data() : null;
    renderOpen();
  });
  setInterval(tickOpen, 1000);
}

function isOpen(){
  return !!(state.open && state.open.closesAt.toMillis() > Date.now());
}

let lastOpenView = '';
function renderOpen(){
  const box = $('open-box');
  if (isOpen()){
    const o = state.open;
    const done = state.results.filter(r => r.examId === o.examId);
    const doneIds = new Set(done.map(r => r.studentId));
    const waiting = state.students.filter(s => !doneIds.has(s.id));
    const view = 'open:' + o.examId + ':' + done.length + ':' + state.students.length;
    if (view === lastOpenView) return;
    lastOpenView = view;
    box.innerHTML = `
      <div class="status-box open">
        <div class="big">פתוח עכשיו: ${esc(o.examTitle)}</div>
        <p>נשאר: <span class="timer" id="open-timer"></span></p>
        <p>הגישו <b>${done.length}</b> מתוך <b>${state.students.length}</b> תלמידים.</p>
        ${waiting.length ? `<p class="muted">עוד לא הגישו: ${waiting.map(s => esc(s.first + ' ' + s.last)).join(', ')}</p>` : ''}
        <button class="btn red" type="button" id="close-btn">סגירת המבחן עכשיו</button>
        <div class="msg" id="open-msg" hidden></div>
      </div>`;
    $('close-btn').addEventListener('click', closeExam);
    tickOpen();
    return;
  }
  const view = 'closed:' + state.exams.map(e => e.id + e.title).join('|');
  if (view === lastOpenView) return;
  lastOpenView = view;
  if (!state.exams.length){
    box.innerHTML = '<p class="muted">עוד אין מבחנים במערכת. המנהל מעלה אותם בעמוד הניהול.</p>';
    return;
  }
  box.innerHTML = `
    <div class="status-box">
      <label for="exam-select">פתיחת מבחן לכיתה למשך שעה</label>
      <div class="row" style="align-items:center">
        <select id="exam-select">
          <option value="">בחר מבחן</option>
          ${state.exams.map(e => `<option value="${esc(e.id)}">${esc(e.title)} (${e.questions.length} שאלות)</option>`).join('')}
        </select>
        <button class="btn yellow" type="button" id="open-btn">פתיחה לשעה</button>
      </div>
      <div class="msg" id="open-msg" hidden></div>
    </div>`;
  $('open-btn').addEventListener('click', openExam);
}

function tickOpen(){
  const t = document.getElementById('open-timer');
  if (!state.open) return;
  const left = state.open.closesAt.toMillis() - Date.now();
  if (t) t.textContent = formatClock(left);
  if (left <= 0 && lastOpenView.startsWith('open:')){ lastOpenView = ''; renderOpen(); }
}

async function openExam(){
  const examId = $('exam-select').value;
  if (!examId) return showMsg($('open-msg'), 'צריך לבחור מבחן.');
  const exam = state.exams.find(e => e.id === examId);
  const doneBefore = state.results.filter(r => r.examId === examId).length;
  const extra = doneBefore ? `\n${doneBefore} תלמידים כבר עשו את המבחן הזה, והם לא יעשו אותו שוב.` : '';
  if (!confirm(`לפתוח את "${exam.title}" לכיתה ${classLabel(state.cls)} למשך שעה?${extra}`)) return;
  setBusy($('open-btn'), true, 'פותחים...');
  try {
    await call('openExam', { examId });
  } catch (err){
    showMsg($('open-msg'), err.message);
    setBusy($('open-btn'), false);
  }
}

async function closeExam(){
  if (!confirm('לסגור את המבחן עכשיו? מי שלא הגיש, המבחן שלו ייבדק עם מה שסימן עד עכשיו.')) return;
  setBusy($('close-btn'), true, 'סוגרים...');
  try {
    await call('closeExam', {});
  } catch (err){
    showMsg($('open-msg'), err.message);
    setBusy($('close-btn'), false);
  }
}

// ---------------------------------------------------------------- results

$('filter').addEventListener('change', renderResults);

function renderResults(){
  const exams = examsOf(state.results);
  const f = examFilterOptions(exams, $('filter').value);
  $('filter').innerHTML = f.html;
  $('filter').value = f.value;
  $('filter').classList.toggle('hidden', exams.ids.length < 2);
  $('results-empty').classList.toggle('hidden', exams.ids.length > 0);
  $('table').innerHTML = exams.ids.length
    ? classTableHtml(state.students, state.results, exams, f.value ? [f.value] : exams.ids)
    : '';
}

$('table').addEventListener('click', (e) => {
  const cell = e.target.closest('.cell-score');
  const r = cell && state.results.find(x => x.id === cell.dataset.id);
  if (!r) return;
  $('modal-body').innerHTML = resultDetailHtml(r);
  $('modal').classList.remove('hidden');
});
