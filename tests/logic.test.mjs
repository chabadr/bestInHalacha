// Unit tests: node --test tests/
// The Excel test needs exceljs: NODE_PATH=<folder with node_modules> or `npm i exceljs` here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { rowsToQuestions, questionProblem, cellText, cellBold } from '../js/excel.js';

const require = createRequire(import.meta.url);
const L = require('../functions/logic.js');

test('normalizePhone', () => {
  assert.equal(L.normalizePhone('050-123 4567'), '0501234567');
  assert.equal(L.normalizePhone('+972 50 123 4567'), '0501234567');
  assert.equal(L.normalizePhone('972501234567'), '0501234567');
  assert.equal(L.normalizePhone('03-1234567'), '');
  assert.equal(L.normalizePhone('05012345'), '');
  assert.equal(L.normalizePhone(null), '');
});

test('grade counts right answers and rounds', () => {
  const qs = [{ q: 'a', options: ['1', '2'] }, { q: 'b', options: ['1', '2', '3'] }, { q: 'c', options: ['x', 'y'] }];
  const g = L.grade(qs, [0, 2, 1], [0, 1, null]);
  assert.equal(g.total, 3);
  assert.equal(g.correctCount, 1);
  assert.equal(g.score, 33);
  assert.deepEqual(g.details.map(d => d.ok), [true, false, false]);
  assert.equal(g.details[2].chosen, null);
  assert.equal(L.grade(qs, [0, 2, 1], [0, 2, 1]).score, 100);
});

test('cleanAnswers drops anything that is not a real option', () => {
  const qs = [{ q: 'a', options: ['1', '2'] }, { q: 'b', options: ['1', '2'] }, { q: 'c', options: ['1', '2'] }];
  assert.deepEqual(L.cleanAnswers([1, 5, '0'], qs), [1, null, null]);
  assert.deepEqual(L.cleanAnswers('junk', qs), [null, null, null]);
});

test('fillTemplate', () => {
  const vars = L.smsVars({ first: 'יוסי', last: 'כהן', cls: 'ה1' }, { examTitle: 'שבת', score: 90, correctCount: 9, total: 10 });
  assert.equal(L.fillTemplate('{שם} {משפחה} {כיתה}: {ציון} ב{מבחן} ({נכונות}/{שאלות}) {אחר}', vars),
    'יוסי כהן ה1: 90 בשבת (9/10) {אחר}');
  assert.match(L.fillTemplate('', vars), /יוסי כהן מכיתה ה1 קיבל ציון 90/);
});

test('rowsToQuestions: bold answer, header row, empty rows, problems', () => {
  const t = (text, bold) => ({ text, bold: !!bold });
  const qs = rowsToQuestions([
    [t('שאלה'), t('תשובה 1'), t('תשובה 2')],
    [t('מה מברכים על לחם?'), t('שהכל'), t('המוציא', true), t('בורא פרי האדמה')],
    [],
    [t(''), t(''), t('')],
    [t('שאלה בלי תשובה מודגשת'), t('א'), t('ב')],
    [t('שתי מודגשות'), t('א', true), t('ב', true)],
    [t('תשובה אחת'), t('א', true)],
    [t('  רווחים   מיותרים '), t(' א '), t('', false), t('ב', true)]
  ]);
  assert.equal(qs.length, 5);
  // A first row that says "שאלה" but has one bold answer is a question, not a header.
  const one = rowsToQuestions([[t('שאלה'), t('תשובה 1'), t('תשובה 2'), t('תשובה 3', true)]]);
  assert.deepEqual(one, [{ q: 'שאלה', options: ['תשובה 1', 'תשובה 2', 'תשובה 3'], correct: 2, problem: '' }]);
  // A bold header row is still skipped.
  assert.equal(rowsToQuestions([[t('שאלה', true), t('א', true), t('ב', true)], [t('מה?'), t('כן', true), t('לא')]]).length, 1);
  assert.deepEqual(qs[0], { q: 'מה מברכים על לחם?', options: ['שהכל', 'המוציא', 'בורא פרי האדמה'], correct: 1, problem: '' });
  assert.match(qs[1].problem, /לא סומנה/);
  assert.equal(qs[2].problem, 'יותר מתשובה מודגשת אחת');
  assert.match(qs[3].problem, /שתי תשובות/);
  assert.deepEqual(qs[4], { q: 'רווחים מיותרים', options: ['א', 'ב'], correct: 1, problem: '' });
});

test('questionProblem in the editor', () => {
  assert.equal(questionProblem({ q: 'x', options: ['a', 'b'], correct: 0 }, 1), '');
  assert.match(questionProblem({ q: '', options: ['a', 'b'], correct: 0 }, 1), /טקסט/);
  assert.match(questionProblem({ q: 'x', options: ['a', ''], correct: 0 }, 1), /ריקה/);
});

test('a real .xlsx file: bold cells, rich text and numbers', async (t) => {
  let ExcelJS;
  try { ExcelJS = require('exceljs'); } catch { return t.skip('exceljs not installed'); }
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('מבחן');
  ws.addRow(['שאלה', 'תשובה 1', 'תשובה 2', 'תשובה 3']).font = { bold: true };
  ws.addRow(['כמה נרות מדליקים בשבת?', 1, 2, 3]);
  ws.getCell('C2').font = { bold: true };
  ws.addRow(['שאלה עם טקסט עשיר', 'לא', '']);
  ws.getCell('C3').value = { richText: [{ text: 'כן', font: { bold: true } }, { text: ' ', font: {} }] };
  const buf = await wb.xlsx.writeBuffer();

  const wb2 = new ExcelJS.Workbook();
  await wb2.xlsx.load(buf);
  const rows = [];
  wb2.worksheets[0].eachRow({ includeEmpty: false }, (row) => {
    const cells = [];
    for (let c = 1; c <= row.cellCount; c++){ const cell = row.getCell(c); cells.push({ text: cellText(cell), bold: cellBold(cell) }); }
    rows.push(cells);
  });
  const qs = rowsToQuestions(rows);
  assert.equal(qs.length, 2);
  assert.deepEqual(qs[0], { q: 'כמה נרות מדליקים בשבת?', options: ['1', '2', '3'], correct: 1, problem: '' });
  assert.deepEqual(qs[1].options, ['לא', 'כן']);
  assert.equal(qs[1].correct, 1);
});
