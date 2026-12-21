// Reads a multiple-choice exam from an Excel file:
// column A = the question, columns B, C, D... = the answers,
// the correct answer is the one in bold.

const EXCELJS_URL = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';

// rows: [[{ text, bold }]] (a row may carry .n, its row number in the sheet)
// -> [{ q, options, correct, row, boldCount, headerLike }]
// Nothing is skipped except empty rows: a row with a problem is kept, and the
// admin sees what is wrong with it (questionProblem) and fixes or deletes it.
// Pure, so it can be tested without a browser (tests/logic.test.mjs).
export function rowsToQuestions(rows){
  const out = [];
  rows.forEach((row, idx) => {
    const cells = row.map(c => ({ text: String(c && c.text != null ? c.text : '').replace(/\s+/g, ' ').trim(), bold: !!(c && c.bold) }));
    const q = cells[0] ? cells[0].text : '';
    const opts = cells.slice(1).filter(c => c.text);
    if (!q && !opts.length) return;
    const boldIdx = opts.map((o, i) => o.bold ? i : -1).filter(i => i >= 0);
    out.push({
      q,
      options: opts.map(o => o.text),
      correct: boldIdx.length === 1 ? boldIdx[0] : -1,
      row: row.n || idx + 1,
      boldCount: boldIdx.length,
      // "שאלה | תשובה 1 | תשובה 2" at the top: most likely a header row.
      headerLike: out.length === 0 && /^(שאלה|שאלות|השאלה|questions?)\s*:?$/i.test(q)
    });
  });
  return out;
}

// What is wrong with a question, in words that say how to fix it ('' when fine).
// boldCount: how many answers were bold in the file; it only matters until an
// answer is picked in the editor.
export function questionProblem(item, boldCount = 0){
  let p = '';
  if (!item.q) p = 'חסר טקסט לשאלה (עמודה A ריקה)';
  else if (item.options.length < 2) p = 'צריך לפחות שתי תשובות (בעמודות B, C, D...)';
  else if (item.options.some(o => !o)) p = 'יש תשובה ריקה';
  else if (item.correct < 0 || item.correct >= item.options.length){
    p = boldCount > 1
      ? `${boldCount} תשובות מודגשות: צריך שרק התשובה הנכונה תהיה מודגשת, או לבחור אותה כאן`
      : 'אין תשובה מודגשת: צריך להדגיש (Bold) את התשובה הנכונה, או לבחור אותה כאן';
  }
  if (p && item.headerLike) p += '. נראה כמו שורת כותרת: אם כן, אפשר למחוק אותה';
  return p;
}

let loading = null;
function loadExcelJs(){
  if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
  if (!loading){
    loading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = EXCELJS_URL;
      s.onload = () => resolve(window.ExcelJS);
      s.onerror = () => { loading = null; reject(new Error('לא הצלחתי לטעון את קורא האקסל. כדאי לבדוק את החיבור לאינטרנט.')); };
      document.head.appendChild(s);
    });
  }
  return loading;
}

export function cellText(cell){
  const v = cell.value;
  if (v == null) return '';
  if (typeof v === 'object'){
    if (Array.isArray(v.richText)) return v.richText.map(r => r.text).join('');
    if ('result' in v) return v.result == null ? '' : String(v.result);
    if ('text' in v) return String(v.text);
  }
  return cell.text != null ? String(cell.text) : String(v);
}

export function cellBold(cell){
  const v = cell.value;
  if (v && typeof v === 'object' && Array.isArray(v.richText)){
    const parts = v.richText.filter(r => String(r.text).trim());
    if (parts.length && parts.every(r => (r.font && r.font.bold) || (!r.font && cell.font && cell.font.bold))) return true;
  }
  return !!(cell.font && cell.font.bold);
}

export async function readExamFile(file){
  if (!/\.xlsx$/i.test(file.name)) throw new Error('צריך קובץ אקסל מסוג ‎.xlsx (בקובץ ישן ‎.xls: לשמור בשם → חוברת עבודה של Excel).');
  const ExcelJS = await loadExcelJs();
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(await file.arrayBuffer());
  } catch (e){
    throw new Error('לא הצלחתי לקרוא את הקובץ. האם זה קובץ אקסל תקין?');
  }
  const ws = wb.worksheets[0];
  if (!ws) throw new Error('הקובץ ריק.');
  const rows = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const cells = [];
    for (let c = 1; c <= row.cellCount; c++){
      const cell = row.getCell(c);
      cells.push({ text: cellText(cell), bold: cellBold(cell) });
    }
    cells.n = row.number;
    rows.push(cells);
  });
  const questions = rowsToQuestions(rows);
  if (!questions.length) throw new Error('הגיליון הראשון בקובץ ריק. השאלות צריכות להיות בו: שאלה בעמודה A, והתשובות בעמודות B, C, D...');
  return questions;
}
