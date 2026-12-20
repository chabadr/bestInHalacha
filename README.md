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

האתר משתמש באותו פרויקט Firebase של אתר הכיתה (`point-3a9cf`), שכבר נמצא בתוכנית Blaze. כדי שהאתרים לא יתנגשו:
- **מסד נתונים נפרד:** האתר עובד עם מסד נתונים משלו בשם `halacha`, עם חוקי גישה משלו. המסד `(default)` של אתר הכיתה לא משתנה.
- **קבוצת פונקציות נפרדת:** הפונקציות של האתר מועלות בקבוצה `halacha` (באזור me-west1, תל אביב). פונקציות אתר הכיתה לא משתנות.
- **הרשאת מנהל נפרדת:** למנהל של האתר יש הרשאה בשם `halachaAdmin`, ולא `admin` כמו באתר הכיתה. לכן מנהל של אתר אחד לא מקבל גישה לאתר השני.
- **סודות:** פרטי sms4free (`SMS4FREE_*`) משותפים עם אתר הכיתה. סיסמת הניהול נשמרת בסוד נפרד: `HALACHA_ADMIN_PASSWORD`.

**שלבים:**
1. **GitHub Pages:** במאגר → [Settings → Pages](https://github.com/chabadr/bestInHalacha/settings/pages) → Deploy from a branch → `main` / `(root)`.
2. **כניסה עם גוגל:** [Authentication → Sign-in method](https://console.firebase.google.com/project/point-3a9cf/authentication/providers) → Add new provider → Google → Enable. הדומיין `chabadr.github.io` כבר מורשה, כי אתר הכיתה משתמש בו.
3. **העלאת השרת:** ב-[Cloud Shell](https://shell.cloud.google.com/) מריצים:
   ```bash
   git clone https://github.com/chabadr/bestInHalacha && cd bestInHalacha && bash deploy.sh
   ```
   הסקריפט יוצר את מסד הנתונים `halacha`, נותן את ההרשאה ליצירת אסימוני כניסה, שואל את סיסמת הניהול ומעלה את חוקי הגישה ואת הפונקציות. אפשר להריץ אותו שוב בכל שינוי קוד: מה שכבר נעשה מדולג.
4. **בעמוד הניהול:** להיכנס עם הסיסמה, ובלשונית "הודעה להורים" למלא את שם השולח (כפי שהוא מאומת ב-sms4free) ואת הנוסח.

**עלות:** המכסה החינמית של Firestore חלה רק על המסד `(default)`. לכן על המסד `halacha` יש חיוב לפי שימוש, אבל בהיקף של כמה כיתות זה סנטים בודדים בחודש. קיימת גם משימה מתוזמנת נוספת אחת.

**כתובות:**
- האתר: `https://chabadr.github.io/bestInHalacha/`
- רישום מורה: `https://chabadr.github.io/bestInHalacha/teacher-signup.html`
- ניהול: `https://chabadr.github.io/bestInHalacha/admin.html`

**החלפת סיסמת הניהול:** `firebase functions:secrets:set HALACHA_ADMIN_PASSWORD --project point-3a9cf`, ואחר כך `bash deploy.sh`.

## בדיקות

```bash
node --test tests/          # בדיקות יחידה (ציון, טלפונים, קריאת אקסל)
```

בדיקה מלאה בדפדפן מול האמולטורים של Firebase. לפני כן צריך ליצור את `functions/.secret.local` עם `HALACHA_ADMIN_PASSWORD=test-pass` ושורות `SMS4FREE_*=x`:
```bash
firebase emulators:start --project demo-bestinhalacha
python3 -m http.server 8000          # בחלון נוסף; האתר ב-localhost מתחבר לאמולטורים לבד
node tests/e2e.mjs                   # צריך playwright ו-exceljs
```
באמולטור לא נשלחים SMS. ההודעה נכתבת ללוג, והסטטוס שלה הוא "ניסיון".
