// Reads a multiple-choice exam from an Excel file:
// column A = the question, columns B, C, D... = the answers,
// the correct answer is the one in bold.

const EXCELJS_URL = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';

// rows: [[{ text, bold }]] -> [{ q, options, correct, problem }]
// Pure, so it can be tested without a browser (tests/logic.test.mjs).
export function rowsToQuestions(rows){
  const out = [];
  let first = true;
  for (const row of rows){
    const cells = row.map(c => ({ text: String(c && c.text != null ? c.text : '').replace(/\s+/g, ' ').trim(), bold: !!(c && c.bold) }));
    const q = cells[0] ? cells[0].text : '';
    const opts = cells.slice(1).filter(c => c.text);
    if (!q && !opts.length) continue;
    // A header row ("שאלה | תשובה 1 | תשובה 2") is skipped: the first row, when
    // it starts with "שאלה" and none or all of its answers are bold. With
    // exactly some answers bold it is a real question.
    const someBold = opts.some(o => o.bold), allBold = opts.length > 0 && opts.every(o => o.bold);
    if (first && /^(שאלה|שאלות|השאלה|questions?)\s*:?$/i.test(q) && (!someBold || allBold)){ first = false; rows.headerSkipped = true; continue; }
    first = false;
    const boldIdx = opts.map((o, i) => o.bold ? i : -1).filter(i => i >= 0);
    out.push({
      q,
      options: opts.map(o => o.text),
      correct: boldIdx.length === 1 ? boldIdx[0] : -1,
      problem: questionProblem({ q, options: opts.map(o => o.text), correct: boldIdx.length === 1 ? boldIdx[0] : -1 }, boldIdx.length)
    });
  }
  return out;
}

// boldCount is only known right after reading the file; later (in the
// editor) a question has exactly one marked answer or none.
export function questionProblem(item, boldCount){
  if (!item.q) return 'חסר טקסט לשאלה';
  if (item.options.length < 2) return 'צריך לפחות שתי תשובות';
  if (item.options.some(o => !o)) return 'יש תשובה ריקה';
  if (boldCount > 1) return 'יותר מתשובה מודגשת אחת';
  if (item.correct < 0 || item.correct >= item.options.length) return 'לא סומנה תשובה נכונה (אין תשובה מודגשת)';
  return '';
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
    rows.push(cells);
  });
  const questions = rowsToQuestions(rows);
  if (!questions.length){
    throw new Error(rows.headerSkipped
      ? 'בקובץ יש רק שורת כותרת (שאלה | תשובה 1 | ...). צריך להוסיף שורות עם שאלות מתחתיה.'
      : 'לא נמצאו שאלות בקובץ. השאלות צריכות להיות בגיליון הראשון, בעמודה A.');
  }
  return questions;
}
