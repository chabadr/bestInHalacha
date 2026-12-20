import { db, call, currentUser, logout, esc, showMsg, setBusy, formatDate, formatClock, scoreClass, classLabel, notConfiguredBanner } from './common.js';
import { doc, getDoc, onSnapshot, collection, query, where, orderBy }
  from "https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js";

notConfiguredBanner();
const $ = (id) => document.getElementById(id);

const state = { cls: null, exams: [], students: [], results: [], open: null, busy: false };

$('logout').addEventListener('click', () => logout('login.html'));
$('modal-close').addEventListener('click', () => $('modal').classList.add('hidden'));
$('modal').addEventListener('click', (e) => { if (e.target.id === 'modal') $('modal').classList.add('hidden'); });

const { user } = await currentUser();
const isGoogle = user && user.providerData.some(p => p.providerId === 'google.com');
if (!isGoogle){
  location.replace('login.html');
} else {
  const t = await getDoc(doc(db, 'teachers', user.uid)).catch(() => null);
  $('loading').classList.add('hidden');
  if (!t || !t.exists()){
    $('denied').classList.remove('hidden');
    $('denied-email').textContent = user.email || '';
  } else {
    start(t.data(), user);
  }
}

function start(teacher, user){
  state.cls = teacher.cls;
  $('main').classList.remove('hidden');
  $('who').textContent = `${teacher.name || user.email} · כיתה ${classLabel(state.cls)}`;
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
  const examIdsWithResults = new Set(state.results.map(r => r.examId));
  // Exams in the order they were first taken in the class.
  const firstTaken = {};
  for (const r of state.results){
    const t = r.submittedAt.toMillis();
    if (!(r.examId in firstTaken) || t < firstTaken[r.examId]) firstTaken[r.examId] = t;
  }
  const titles = {};
  for (const r of state.results) titles[r.examId] = r.examTitle;
  const examIds = [...examIdsWithResults].sort((a, b) => firstTaken[a] - firstTaken[b]);

  const sel = $('filter');
  const cur = sel.value;
  sel.innerHTML = '<option value="">כל המבחנים</option>' +
    examIds.map(id => `<option value="${esc(id)}">${esc(titles[id])}</option>`).join('');
  sel.value = examIds.includes(cur) ? cur : '';
  sel.classList.toggle('hidden', examIds.length < 2);

  const shown = sel.value ? [sel.value] : examIds;
  $('results-empty').classList.toggle('hidden', examIds.length > 0);
  if (!examIds.length){ $('table').innerHTML = ''; return; }

  const byKey = new Map(state.results.map(r => [r.examId + '_' + r.studentId, r]));
  // Students that left the class list but have results still appear.
  const students = [...state.students];
  for (const r of state.results){
    if (!students.some(s => s.id === r.studentId)) students.push({ id: r.studentId, first: r.first, last: r.last, gone: true });
  }

  const avg = (list) => list.length ? Math.round(list.reduce((a, b) => a + b, 0) / list.length) : null;
  let html = '<thead><tr><th>תלמיד</th>' +
    shown.map(id => `<th class="num">${esc(titles[id])}<br><span class="muted" style="font-weight:400">${formatDate(new Date(firstTaken[id]))}</span></th>`).join('') +
    (shown.length > 1 ? '<th class="num">ממוצע</th>' : '') + '</tr></thead><tbody>';

  for (const s of students){
    const scores = [];
    html += `<tr><td>${esc(s.first + ' ' + s.last)}${s.gone ? ' <span class="muted">(נמחק)</span>' : ''}</td>`;
    for (const id of shown){
      const r = byKey.get(id + '_' + s.id);
      if (r){
        scores.push(r.score);
        html += `<td class="num"><span class="cell-score ${scoreClass(r.score)}" data-id="${esc(r.id)}" title="פירוט">${r.score}</span></td>`;
      } else {
        html += '<td class="num muted">לא נבחן</td>';
      }
    }
    if (shown.length > 1){
      const a = avg(scores);
      html += `<td class="num"><b>${a === null ? '' : a}</b></td>`;
    }
    html += '</tr>';
  }
  html += '<tr class="avg"><td>ממוצע הכיתה</td>';
  for (const id of shown){
    const a = avg(state.results.filter(r => r.examId === id).map(r => r.score));
    html += `<td class="num">${a === null ? '' : a}</td>`;
  }
  if (shown.length > 1) html += '<td></td>';
  html += '</tr></tbody>';
  $('table').innerHTML = html;
}

$('table').addEventListener('click', (e) => {
  const cell = e.target.closest('.cell-score');
  if (!cell) return;
  const r = state.results.find(x => x.id === cell.dataset.id);
  if (!r) return;
  const smsText = { sent: 'נשלח להורים', test: 'מצב ניסיון', off: 'שליחת SMS כבויה', failed: 'השליחה נכשלה', pending: 'בשליחה' }[r.sms && r.sms.status] || '';
  $('modal-body').innerHTML = `
    <h2>${esc(r.first + ' ' + r.last)} · ${esc(r.examTitle)}</h2>
    <p><span class="pill ${scoreClass(r.score)}">${r.score}</span> &nbsp; ${r.correctCount} נכונות מתוך ${r.total} · ${formatDate(r.submittedAt)}${r.auto ? ' · הוגש אוטומטית' : ''}</p>
    <p class="muted">SMS: ${esc(smsText)}${r.sms && r.sms.error ? ' (' + esc(r.sms.error) + ')' : ''}</p>
    ${r.details.map((d, i) => `
      <div style="padding:8px 0;border-bottom:1px solid var(--line)">
        <div><b>${i + 1}. ${esc(d.q)}</b></div>
        <div>${d.ok ? '<span style="color:var(--ok)">✓</span> ' + esc(d.options[d.correct])
          : `<span style="color:var(--bad)">✗</span> ${d.chosen === null ? 'לא ענה' : esc(d.options[d.chosen])}
             <span class="muted"> · נכון: ${esc(d.options[d.correct])}</span>`}</div>
      </div>`).join('')}`;
  $('modal').classList.remove('hidden');
});
