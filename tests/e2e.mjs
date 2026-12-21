// End-to-end test against the Firebase emulators.
//
//   firebase emulators:start --project demo-bestinhalacha   (functions/.secret.local: HALACHA_ADMIN_PASSWORD=admin-pass, HALACHA_TEACHER_PASSWORD=teach-pass ...)
//   python3 -m http.server 8000
//   FIREBASE_SDK_DIR=<node_modules/firebase> EXCELJS_DIR=<node_modules/exceljs> node tests/e2e.mjs [screenshot-dir]
//
// FIREBASE_SDK_DIR / EXCELJS_DIR serve the CDN files from disk, for machines that cannot reach the CDN.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8000/';
const SDK = process.env.FIREBASE_SDK_DIR;
const EXCELJS = process.env.EXCELJS_DIR;
const SHOTS = process.argv[2];
const PROJECT = 'demo-bestinhalacha';

if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

// Start from empty emulators.
await fetch(`http://127.0.0.1:8080/emulator/v1/projects/${PROJECT}/databases/halacha/documents`, { method: 'DELETE' });
await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });

const browser = await chromium.launch();
const errors = [];

async function newPage(opts = {}){
  const ctx = await browser.newContext({ locale: 'he-IL', ...opts });
  if (SDK){
    await ctx.route('https://www.gstatic.com/firebasejs/**', (route) => {
      const file = path.join(SDK, path.basename(new URL(route.request().url()).pathname));
      route.fulfill({ path: file, contentType: 'text/javascript' });
    });
  }
  if (EXCELJS){
    await ctx.route('https://cdn.jsdelivr.net/npm/exceljs@*/**', (route) =>
      route.fulfill({ path: path.join(EXCELJS, 'dist/exceljs.min.js'), contentType: 'text/javascript' }));
  }
  await ctx.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ body: '', contentType: 'text/css' }));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  return page;
}

async function shot(page, name){
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png'), fullPage: true });
}

const phone = { width: 390, height: 844 };
const desktop = { width: 1280, height: 860 };

// ---------------------------------------------------------------- home
{
  const p = await newPage({ viewport: phone });
  await p.goto(BASE);
  await p.waitForLoadState('networkidle');
  assert.equal(await p.locator('a.btn').first().textContent(), 'כניסת מצויינים בהלכה');
  assert.equal(await p.locator('a.btn').nth(1).textContent(), 'רישום מצויין בהלכה');
  await shot(p, '01-home-phone');
  await p.setViewportSize(desktop);
  await shot(p, '02-home-desktop');
  await p.context().close();
  console.log('ok home');
}

// ---------------------------------------------------------------- register
async function register(p, first, last, cls, dad, mom){
  await p.goto(BASE + 'register.html');
  await p.fill('#first', first);
  await p.fill('#last', last);
  await p.selectOption('#cls', cls);
  await p.fill('#dad', dad);
  await p.fill('#mom', mom);
  await p.click('#submit');
}
{
  const p = await newPage({ viewport: phone });
  await p.goto(BASE + 'register.html');
  await p.click('#submit');
  assert.match(await p.textContent('#msg'), /שם התלמיד/);
  await shot(p, '03-register');

  await register(p, 'יוסי', 'כהן', 'ה1', '050-111-1111', '0502222222');
  await p.waitForURL(/registered\.html/);
  assert.match(await p.textContent('#who'), /יוסי כהן/);
  await shot(p, '04-registered');

  await register(p, 'דוד', 'לוי', 'ה1', '0503333333', '0504444444');
  await p.waitForURL(/registered\.html/);
  await register(p, 'משה', 'פרץ', 'ו2', '0505555555', '0506666666');
  await p.waitForURL(/registered\.html/);

  await register(p, 'כפול', 'כפול', 'ה1', '0502222222', '0509999999');
  await p.waitForSelector('#msg:not([hidden])');
  assert.match(await p.textContent('#msg'), /כבר רשום/);
  await register(p, 'טלפון', 'שגוי', 'ה1', '1234', '0509999999');
  assert.match(await p.textContent('#msg'), /אבא לא תקין/);
  await p.context().close();
  console.log('ok register');
}

// ---------------------------------------------------------------- admin
async function staffLogin(p, who, password){
  await p.goto(BASE + 'login.html');
  await p.click('#teacher');
  await p.selectOption('#who', who);
  await p.fill('#spass', password);
  await p.click('#staff-submit');
}
async function makeXlsx(file){
  const ExcelJS = require(EXCELJS || 'exceljs');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('מבחן');
  ws.addRow(['שאלה', 'תשובה 1', 'תשובה 2', 'תשובה 3']).font = { bold: true };
  ws.addRow(['מה מברכים על לחם?', 'שהכל', 'המוציא', 'בורא פרי האדמה']);
  ws.getCell('C2').font = { bold: true };
  ws.addRow(['כמה נרות מדליקים בשבת לפחות?', 'אחד', 'שניים', 'שלושה']);
  ws.getCell('C3').font = { bold: true };
  ws.addRow(['שאלה בלי תשובה מודגשת', 'א', 'ב']);
  ws.addRow(['שאלה שתימחק', 'א', 'ב']);
  ws.getCell('B5').font = { bold: true };
  ws.addRow(['מה מברכים על תפוח?', 'בורא פרי העץ', 'בורא פרי האדמה', 'שהכל']);
  ws.getCell('B6').font = { bold: true };
  await wb.xlsx.writeFile(file);
}
{
  const xlsx = path.join(SHOTS || '/tmp', 'exam-brachot.xlsx');
  await makeXlsx(xlsx);
  const p = await newPage({ viewport: desktop });
  // The teachers' password does not open the admin page.
  await staffLogin(p, 'admin', 'teach-pass');
  await p.waitForSelector('#tmsg:not([hidden])');
  assert.match(await p.textContent('#tmsg'), /הסיסמה שגויה/);
  await shot(p, '09-staff-login');
  await staffLogin(p, 'admin', 'admin-pass');
  await p.waitForURL(/admin\.html/);
  await p.waitForSelector('#main:not(.hidden)');

  await p.setInputFiles('#file', xlsx);
  // A preview opens first: the exam as students see it, and what to fix.
  await p.waitForSelector('#modal:not(.hidden)');
  assert.match(await p.textContent('#modal'), /יש 2 שאלות עם בעיה/);
  assert.match(await p.textContent('#modal'), /שאלה 1 \(שורה 1 בקובץ\).*שורת כותרת/);
  assert.match(await p.textContent('#modal'), /שאלה 4 \(שורה 4 בקובץ\): אין תשובה מודגשת/);
  assert.equal(await p.locator('#modal .option.correct').count(), 4);
  await shot(p, '05a-admin-preview');
  await p.click('#modal [data-close]');
  await p.waitForSelector('#editor:not(.hidden)');
  assert.equal(await p.inputValue('#exam-name'), 'exam-brachot');
  assert.equal(await p.locator('.q-edit').count(), 6);
  assert.equal(await p.locator('.q-edit.problem').count(), 2);
  await shot(p, '05-admin-editor-problem');
  // Saving is blocked until the problems are fixed.
  await p.click('#save-exam');
  assert.match(await p.textContent('#editor-msg'), /בשאלה 1 יש בעיה/);
  // The header row: delete it.
  await p.click('.q-edit[data-q="0"] [data-act="del-q"]');
  assert.equal(await p.locator('.q-edit').count(), 5);
  assert.equal(await p.locator('.q-edit.problem').count(), 1);

  // Fix the problem question, edit a text, delete a question.
  await p.check('.q-edit[data-q="2"] input[data-o="1"]');
  assert.equal(await p.locator('.q-edit.problem').count(), 0);
  await p.fill('.q-edit[data-q="2"] textarea', 'שאלה שתוקנה');
  await p.click('.q-edit[data-q="3"] [data-act="del-q"]');
  assert.equal(await p.locator('.q-edit').count(), 4);
  await p.fill('#exam-name', 'ברכות הנהנין');
  await p.click('#save-exam');
  await p.waitForSelector('#editor.hidden', { state: 'attached' });
  await p.waitForSelector('#exam-list .list-item');
  assert.match(await p.textContent('#exam-list'), /ברכות הנהנין/);
  assert.match(await p.textContent('#exam-list'), /4 שאלות/);

  // Edit again: the right answers come back from examKeys.
  await p.click('[data-edit]');
  await p.waitForSelector('#editor:not(.hidden)');
  assert.ok(await p.isChecked('.q-edit[data-q="0"] input[data-o="1"]'));
  assert.ok(await p.isChecked('.q-edit[data-q="2"] input[data-o="1"]'));
  await shot(p, '06-admin-editor');
  await p.click('#editor-cancel');

  await p.click('[data-tab="sms"]');
  await p.fill('#sms-sender', 'TalmudTora');
  await p.fill('#sms-template', 'שלום, {שם} קיבל {ציון} במבחן {מבחן}.');
  assert.match(await p.textContent('#sms-preview'), /יוסי קיבל 95 במבחן הלכות שבת/);
  await p.click('#sms-save');
  await p.waitForSelector('#sms-msg.ok');
  await shot(p, '07-admin-sms');

  await p.click('[data-tab="students"]');
  assert.equal(await p.textContent('#students-count'), '3');
  await shot(p, '08-admin-students');
  await p.context().close();
  console.log('ok admin');
}

// ---------------------------------------------------------------- teacher
const teacher = await newPage({ viewport: desktop });
{
  const p = teacher;
  // The admin password is not a teacher password.
  await staffLogin(p, 'ה1', 'admin-pass');
  await p.waitForSelector('#tmsg:not([hidden])');
  assert.match(await p.textContent('#tmsg'), /הסיסמה שגויה/);
  await staffLogin(p, 'ה1', 'teach-pass');
  await p.waitForURL(/teacher\.html/);
  await p.waitForSelector('#exam-select');
  assert.match(await p.textContent('#who'), /ה'1/);
  await p.selectOption('#exam-select', { label: 'ברכות הנהנין (4 שאלות)' });
  await p.click('#open-btn');
  await p.waitForSelector('.status-box.open');
  assert.match(await p.textContent('#open-box'), /הגישו 0 מתוך 2/);
  await shot(p, '10-teacher-open');
  console.log('ok teacher open');
}

// While the exam is open, the admin cannot delete or change it.
{
  const p = await newPage({ viewport: desktop });
  const alerts = [];
  p.on('dialog', (d) => alerts.push(d.message()));
  await staffLogin(p, 'admin', 'admin-pass');
  await p.waitForSelector('#exam-list .list-item');
  await p.click('[data-del]');
  await p.waitForFunction(() => true);
  await p.waitForTimeout(800);
  assert.ok(alerts.some(m => /פתוח עכשיו בכיתה ה'1/.test(m)), 'delete blocked: ' + alerts.join(' | '));
  assert.equal(await p.locator('#exam-list .list-item').count(), 1);
  await p.click('[data-edit]');
  await p.waitForSelector('#editor:not(.hidden)');
  await p.click('#save-exam');
  await p.waitForSelector('#editor-msg:not([hidden])');
  assert.match(await p.textContent('#editor-msg'), /פתוח עכשיו בכיתה ה'1/);
  await p.context().close();
  console.log('ok exam locked while open');
}

// A teacher of another class sees nothing of ה1.
{
  const p = await newPage({ viewport: desktop });
  await staffLogin(p, 'ו2', 'teach-pass');
  await p.waitForURL(/teacher\.html/);
  await p.waitForSelector('#main:not(.hidden)');
  const out = await p.evaluate(async () => {
    const { db } = await import('./js/common.js');
    const { collection, getDocs, query, where, doc, getDoc } = await import('https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js');
    const res = [];
    for (const f of [
      () => getDocs(query(collection(db, 'students'), where('cls', '==', 'ה1'))),
      () => getDoc(doc(db, 'openExams', 'ה1')),
      () => getDocs(collection(db, 'examKeys'))
    ]){ try { await f(); res.push('read'); } catch (e){ res.push(e.code); } }
    const own = await getDocs(query(collection(db, 'students'), where('cls', '==', 'ו2')));
    res.push(own.size);
    return res;
  });
  assert.deepEqual(out, ['permission-denied', 'permission-denied', 'permission-denied', 1]);
  assert.match(await p.textContent('#open-box'), /פתיחת מבחן/);
  await p.context().close();
  console.log('ok other class teacher');
}

// ---------------------------------------------------------------- students
async function studentLogin(p, cls, phone){
  await p.goto(BASE + 'login.html');
  await p.selectOption('#cls', cls);
  await p.fill('#phone', phone);
  await p.click('#submit');
}

const yossi = await newPage({ viewport: phone });
{
  const p = yossi;
  await studentLogin(p, 'ה2', '0502222222');
  await p.waitForSelector('#msg:not([hidden])');
  assert.match(await p.textContent('#msg'), /לא נמצא תלמיד/);
  await shot(p, '11-login-error');

  await studentLogin(p, 'ה1', '0502222222'); // mom's phone
  await p.waitForURL(/exam\.html/);
  await p.waitForSelector('#exam:not(.hidden)');
  assert.match(await p.textContent('#exam .notice'), /זוהי ההזדמנות לשמח אותם/);
  assert.equal(await p.locator('.question').count(), 4);
  await p.check('#q0 input[value="1"]'); // right
  await p.check('#q1 input[value="0"]'); // wrong
  await p.waitForTimeout(1200);          // draft saved
  await p.reload();
  await p.waitForSelector('#exam:not(.hidden)');
  assert.ok(await p.isChecked('#q0 input[value="1"]'), 'answer kept after reload');
  await p.check('#q2 input[value="1"]'); // right
  await shot(p, '12-exam-phone');

  // Rules: no correct answers, no other students.
  const denied = await p.evaluate(async () => {
    const { db } = await import('./js/common.js');
    const { doc, getDoc, collection, getDocs } = await import('https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js');
    const out = [];
    for (const f of [() => getDocs(collection(db, 'examKeys')), () => getDocs(collection(db, 'students')), () => getDoc(doc(db, 'settings', 'sms'))]){
      try { await f(); out.push('read'); } catch (e){ out.push(e.code); }
    }
    return out;
  });
  assert.deepEqual(denied, ['permission-denied', 'permission-denied', 'permission-denied']);

  await p.click('#submit');
  await p.waitForSelector('#confirm:not(.hidden)');
  assert.match(await p.textContent('#confirm-text'), /לא ענית על 1/);
  await p.click('#confirm-yes');
  await p.waitForSelector('#last .score-badge');
  assert.equal((await p.textContent('#last .score-badge')).trim(), '50');
  assert.equal(await p.locator('#last .option.wrong').count(), 1);
  await shot(p, '13-exam-result');
  console.log('ok student submit');
}

const david = await newPage({ viewport: phone });
{
  const p = david;
  await studentLogin(p, 'ה1', '0503333333');
  await p.waitForSelector('#exam:not(.hidden)');
  await p.check('#q0 input[value="1"]');
  await p.check('#q3 input[value="0"]');
  await p.waitForTimeout(1200);
}

// Teacher sees 1 of 2, then closes: David's saved answers are graded.
{
  const p = teacher;
  await p.waitForFunction(() => /הגישו 1 מתוך 2/.test(document.querySelector('#open-box').textContent));
  await p.click('#close-btn');
  await p.waitForSelector('#exam-select');
  await p.waitForFunction(() => document.querySelectorAll('#table .cell-score').length === 2);
  const table = await p.textContent('#table');
  assert.match(table, /יוסי כהן/);
  assert.match(table, /דוד לוי/);
  await shot(p, '14-teacher-results');
  await p.click('#table .cell-score >> nth=0');
  await p.waitForSelector('#modal:not(.hidden)');
  await shot(p, '15-teacher-detail');
  console.log('ok teacher close and results');
}
{
  const p = david;
  await p.waitForSelector('#history:not(.hidden)');
  await p.waitForSelector('.result-row');
  assert.match(await p.textContent('#history-list'), /50/);
  await p.click('.result-row');
  await shot(p, '16-student-history');
  console.log('ok auto-graded on close');
}

// ---------------------------------------------------------------- admin results + SMS status
{
  const p = await newPage({ viewport: desktop });
  await staffLogin(p, 'admin', 'admin-pass');
  await p.waitForSelector('#main:not(.hidden)');
  await p.click('[data-tab="results"]');
  await p.waitForFunction(() => document.querySelectorAll('#results-table tbody tr').length === 2);
  assert.match(await p.textContent('#results-table'), /ניסיון/);
  // Grades of all classes: a summary row per class that took an exam, a table per class.
  assert.match(await p.textContent('#summary-table'), /כיתה ה'1/);
  assert.match(await p.textContent('#summary-table'), /2 נבחנו/);
  assert.equal(await p.locator('#class-tables .card').count(), 1);
  assert.match(await p.textContent('#class-tables'), /יוסי כהן/);
  await p.click('#class-tables .cell-score >> nth=0');
  await p.waitForSelector('#modal:not(.hidden)');
  await p.click('#modal [data-close]');
  await p.selectOption('#results-cls', 'ו2');
  assert.match(await p.textContent('#results-empty'), /עוד אין תוצאות/);
  assert.ok(await p.isVisible('#results-empty'));
  await p.selectOption('#results-cls', '');
  await shot(p, '17-admin-results');
  await p.context().close();
  console.log('ok admin results');
}

await browser.close();
if (errors.length){
  console.error('page errors:', errors);
  process.exit(1);
}
console.log('ALL OK');
