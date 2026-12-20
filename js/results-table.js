// The grades tables, shared by the teacher page (one class) and the admin
// page (every class, plus a summary of class averages).
import { esc, formatDate, scoreClass, classLabel, CLASSES } from './common.js';

export const avg = (list) => list.length ? Math.round(list.reduce((a, b) => a + b, 0) / list.length) : null;

// The exams that have results, in the order they were first taken.
export function examsOf(results){
  const firstTaken = {}, titles = {};
  for (const r of results){
    const t = r.submittedAt.toMillis();
    if (!(r.examId in firstTaken) || t < firstTaken[r.examId]) firstTaken[r.examId] = t;
    titles[r.examId] = r.examTitle;
  }
  const ids = Object.keys(firstTaken).sort((a, b) => firstTaken[a] - firstTaken[b]);
  return { ids, titles, firstTaken };
}

export function examFilterOptions(exams, current){
  return {
    html: '<option value="">כל המבחנים</option>' +
      exams.ids.map(id => `<option value="${esc(id)}">${esc(exams.titles[id])}</option>`).join(''),
    value: exams.ids.includes(current) ? current : ''
  };
}

function examHead(exams, id){
  return `<th class="num">${esc(exams.titles[id])}<br><span class="muted" style="font-weight:400">${formatDate(new Date(exams.firstTaken[id]))}</span></th>`;
}

// Students × exams of one class. Cells hold data-id (the result id) for the details.
export function classTableHtml(students, results, exams, shown){
  const byKey = new Map(results.map(r => [r.examId + '_' + r.studentId, r]));
  // Students that were deleted but have results still appear.
  const rows = [...students].sort((a, b) => (a.last + a.first).localeCompare(b.last + b.first, 'he'));
  for (const r of results){
    if (!rows.some(s => s.id === r.studentId)) rows.push({ id: r.studentId, first: r.first, last: r.last, gone: true });
  }
  const many = shown.length > 1;
  let html = '<thead><tr><th>תלמיד</th>' + shown.map(id => examHead(exams, id)).join('') +
    (many ? '<th class="num">ממוצע</th>' : '') + '</tr></thead><tbody>';
  for (const s of rows){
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
    if (many){
      const a = avg(scores);
      html += `<td class="num"><b>${a === null ? '' : a}</b></td>`;
    }
    html += '</tr>';
  }
  html += '<tr class="avg"><td>ממוצע הכיתה</td>';
  const all = [];
  for (const id of shown){
    const list = results.filter(r => r.examId === id).map(r => r.score);
    all.push(...list);
    const a = avg(list);
    html += `<td class="num">${a === null ? '' : a}</td>`;
  }
  if (many){ const a = avg(all); html += `<td class="num">${a === null ? '' : a}</td>`; }
  html += '</tr></tbody>';
  return html;
}

// Classes × exams: the class average and how many took it.
export function summaryTableHtml(results, exams, shown){
  const many = shown.length > 1;
  let html = '<thead><tr><th>כיתה</th>' + shown.map(id => examHead(exams, id)).join('') +
    (many ? '<th class="num">ממוצע</th>' : '') + '</tr></thead><tbody>';
  const rowsFor = [...CLASSES.map(c => ({ label: 'כיתה ' + classLabel(c), list: results.filter(r => r.cls === c) })),
                   { label: 'כל הכיתות', list: results, total: true }];
  for (const row of rowsFor){
    if (!row.total && !row.list.length) continue;
    html += `<tr${row.total ? ' class="avg"' : ''}><td>${row.label}</td>`;
    const all = [];
    for (const id of shown){
      const list = row.list.filter(r => r.examId === id).map(r => r.score);
      all.push(...list);
      const a = avg(list);
      html += a === null ? '<td class="num muted">-</td>'
        : `<td class="num"><span class="cell-score ${scoreClass(a)}" style="cursor:default">${a}</span><br><span class="muted" style="font-size:.85rem">${list.length} נבחנו</span></td>`;
    }
    if (many){ const a = avg(all); html += `<td class="num"><b>${a === null ? '' : a}</b></td>`; }
    html += '</tr>';
  }
  return html + '</tbody>';
}

const SMS_TEXT = { sent: 'נשלח להורים', test: 'מצב ניסיון (לא נשלח)', off: 'שליחת SMS כבויה', failed: 'השליחה נכשלה', pending: 'בשליחה' };

export function resultDetailHtml(r){
  const st = r.sms && r.sms.status;
  return `
    <h2>${esc(r.first + ' ' + r.last)} · ${esc(classLabel(r.cls))} · ${esc(r.examTitle)}</h2>
    <p><span class="pill ${scoreClass(r.score)}">${r.score}</span> &nbsp; ${r.correctCount} נכונות מתוך ${r.total} · ${formatDate(r.submittedAt)}${r.auto ? ' · הוגש אוטומטית' : ''}</p>
    <p class="muted">SMS: ${esc(SMS_TEXT[st] || st || '')}${r.sms && r.sms.error ? ' (' + esc(r.sms.error) + ')' : ''}</p>
    ${r.details.map((d, i) => `
      <div style="padding:8px 0;border-bottom:1px solid var(--line)">
        <div><b>${i + 1}. ${esc(d.q)}</b></div>
        <div>${d.ok ? '<span style="color:var(--ok)">✓</span> ' + esc(d.options[d.correct])
          : `<span style="color:var(--bad)">✗</span> ${d.chosen === null ? 'לא ענה' : esc(d.options[d.chosen])}
             <span class="muted"> · נכון: ${esc(d.options[d.correct])}</span>`}</div>
      </div>`).join('')}`;
}
