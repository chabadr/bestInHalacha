# מצויינים בהלכה

אתר מבחנים לתלמידי כיתות ד'-ו'. אתר סטטי (HTML/CSS/JS בלי build) ב-GitHub Pages, עם Firebase: Firestore לנתונים, Authentication לכניסה ו-Cloud Functions לכל מה שתלמיד לא אמור לראות או לשנות (רשימת התלמידים, התשובות הנכונות, הציון, ה-SMS).

## עמודים

| עמוד | מה יש בו |
|---|---|
| `index.html` | דף הבית: התמונה, "כניסת מצויינים בהלכה", "רישום מצויין בהלכה" |
| `register.html` → `registered.html` | רישום תלמיד ומסך אישור |
| `login.html` | כניסת תלמיד (כיתה + פלאפון של הורה) וכפתור "כניסת מורה" (גוגל) |
| `exam.html` | התלמיד: מבחן פתוח, או התוצאות שלו עד עכשיו (כולל איפה טעה) |
| `teacher-signup.html` | רישום מורה (גוגל + שכבה וכיתה). **לא מקושר מהאתר** |
| `teacher.html` | המורה: פתיחת מבחן לשעה, סגירה מוקדמת, תוצאות הכיתה |
| `admin.html` | ניהול (סיסמה): טעינת מבחנים מאקסל ועריכתם, נוסח ה-SMS, תוצאות, תלמידים, מורים. **לא מקושר מהאתר** |

## איך זה עובד

- **כניסת תלמיד:** `studentLogin` מחפש בשרת תלמיד בכיתה עם המספר (של אבא או של אמא), ומחזיר אסימון כניסה. התלמיד לא רואה אף פעם את רשימת התלמידים.
- **מבחן:** המורה פותח (`openExam`), והמבחן פתוח לכיתה 60 דקות. התשובות של התלמיד נשמרות תוך כדי (`drafts`). בהגשה (`submitExam`) השרת בודק מול `examKeys`, ששום תלמיד לא יכול לקרוא, שומר ב-`results` ושולח SMS לשני ההורים.
- **מי שלא הגיש:** כשהזמן נגמר או שהמורה סוגר, מה שסומן נבדק אוטומטית (`closeExam`, ובנוסף `finalizeExpiredDrafts` כל 5 דקות).
- **כל תלמיד נבחן פעם אחת על כל מבחן.** כדי לתת לתלמיד להיבחן שוב, מוחקים את התוצאה שלו בעמוד הניהול (לשונית "תוצאות").
- **קובץ האקסל:** עמודה A היא השאלה, ועמודות B, C, D... הן התשובות. התשובה הנכונה מודגשת (Bold). שורת כותרת ("שאלה") מדולגת. שאלה בלי תשובה מודגשת, או עם כמה תשובות מודגשות, מסומנת באדום עד שמתקנים אותה.
- **נוסח ה-SMS:** נכתב בעמוד הניהול, עם השדות `{שם}` `{משפחה}` `{כיתה}` `{מבחן}` `{ציון}` `{נכונות}` `{שאלות}`.

## הקמה (פעם אחת)

1. **פרויקט Firebase חדש** ב-[console.firebase.google.com](https://console.firebase.google.com). צריך תוכנית **Blaze** (תשלום לפי שימוש; בהיקף של בית ספר זה בדרך כלל בחינם), כי Cloud Functions וסודות דורשים אותה.
2. **Firestore Database** → Create database → מצב Production.
3. **Authentication** → Get started → Sign-in method → להפעיל את **Google**. אחר כך Settings → Authorized domains → להוסיף את `chabadr.github.io`.
4. **אפליקציית Web:** Project settings → Your apps → `</>` → להעתיק את ה-config ל-`LIVE_CONFIG` בקובץ `js/config.js`.
5. **פריסה** (ב-Cloud Shell של Google, או במחשב עם Node 22):
   ```bash
   npm install -g firebase-tools
   firebase login
   git clone https://github.com/chabadr/bestInHalacha && cd bestInHalacha
   firebase use --add            # לבחור את הפרויקט החדש
   firebase functions:secrets:set ADMIN_PASSWORD   # הסיסמה לעמוד הניהול
   firebase functions:secrets:set SMS4FREE_KEY
   firebase functions:secrets:set SMS4FREE_USER
   firebase functions:secrets:set SMS4FREE_PASS
   (cd functions && npm install)
   firebase deploy --only firestore,functions
   ```
6. **הרשאה ליצירת אסימוני כניסה** (בלעדיה כניסת תלמיד ומנהל נכשלת). `PROJECT_NUMBER` מופיע ב-Project settings:
   ```bash
   gcloud iam service-accounts add-iam-policy-binding PROJECT_NUMBER-compute@developer.gserviceaccount.com \
     --member=serviceAccount:PROJECT_NUMBER-compute@developer.gserviceaccount.com \
     --role=roles/iam.serviceAccountTokenCreator
   ```
7. **GitHub Pages:** במאגר → Settings → Pages → Deploy from a branch → `main` / `(root)`.
8. **בעמוד הניהול:** להיכנס עם הסיסמה. בלשונית "הודעה להורים" למלא את שם השולח (כפי שהוא מאומת ב-sms4free) ואת הנוסח.

**כתובות:**
- האתר: `https://chabadr.github.io/bestInHalacha/`
- רישום מורה: `https://chabadr.github.io/bestInHalacha/teacher-signup.html`
- ניהול: `https://chabadr.github.io/bestInHalacha/admin.html`

**החלפת סיסמת הניהול:** `firebase functions:secrets:set ADMIN_PASSWORD`, ואחר כך `firebase deploy --only functions`.

## בדיקות

```bash
node --test tests/          # בדיקות יחידה (ציון, טלפונים, קריאת אקסל)
```

בדיקה מלאה בדפדפן מול האמולטורים של Firebase. לפני כן צריך ליצור את `functions/.secret.local` עם `ADMIN_PASSWORD=test-pass` ושורות `SMS4FREE_*=x`:
```bash
firebase emulators:start --project demo-bestinhalacha
python3 -m http.server 8000          # בחלון נוסף; האתר ב-localhost מתחבר לאמולטורים לבד
node tests/e2e.mjs                   # צריך playwright ו-exceljs
```
באמולטור לא נשלחים SMS. ההודעה נכתבת ללוג, והסטטוס שלה הוא "ניסיון".
