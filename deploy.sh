#!/usr/bin/env bash
# Sets up and deploys the server side of מצויינים בהלכה in the Firebase project
# it shares with the class board (point-3a9cf). Run it in Google Cloud Shell:
#
#   git clone https://github.com/chabadr/bestInHalacha && cd bestInHalacha && bash deploy.sh
#
# Safe to run again (after a code change, for example): steps that are done are skipped.
# It touches only this site: its own database "halacha" and its own functions
# group "halacha". The class board's database, rules and functions are left as they are.
set -euo pipefail

PROJECT=point-3a9cf
PROJECT_NUMBER=953498896872
DB=halacha
REGION=me-west1
cd "$(dirname "$0")"

say(){ printf '\n== %s\n' "$1"; }

say "בדיקת כלים"
command -v firebase >/dev/null || npm install -g firebase-tools
if [ -z "$(gcloud auth list --filter=status:ACTIVE --format='value(account)' 2>/dev/null)" ]; then
  echo "צריך להתחבר לחשבון הגוגל של אתר הכיתה. פתח את הקישור שיופיע, אשר, והדבק כאן את הקוד:"
  gcloud auth login --no-launch-browser --update-adc
fi
echo "מחובר כ: $(gcloud auth list --filter=status:ACTIVE --format='value(account)')"
gcloud config set project "$PROJECT" >/dev/null
if ! gcloud projects describe "$PROJECT" >/dev/null 2>&1; then
  echo "לחשבון הזה אין גישה לפרויקט $PROJECT. צריך להתחבר עם החשבון שבו נפתח הפרויקט של אתר הכיתה:"
  echo "  gcloud auth login --no-launch-browser --update-adc   ואז שוב: bash deploy.sh"
  exit 1
fi
firebase projects:list >/dev/null 2>&1 || firebase login --no-localhost

say "מסד הנתונים $DB"
if gcloud firestore databases describe --database="$DB" >/dev/null 2>&1; then
  echo "קיים כבר."
else
  gcloud firestore databases create --database="$DB" --location="$REGION"
fi

say "הרשאה ליצירת אסימוני כניסה (לכניסת תלמידים ומנהל)"
gcloud services enable iamcredentials.googleapis.com
SA="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"
gcloud iam service-accounts add-iam-policy-binding "$SA" \
  --member="serviceAccount:$SA" --role=roles/iam.serviceAccountTokenCreator >/dev/null
echo "בוצע."

set_password(){ # secret name, what it is for
  say "סיסמת $2"
  if firebase functions:secrets:get "$1" --project "$PROJECT" >/dev/null 2>&1; then
    echo "קיימת כבר. להחלפה: firebase functions:secrets:set $1 --project $PROJECT ואז להריץ את הסקריפט שוב."
  else
    echo "הקלד את סיסמת $2 (בזמן ההקלדה לא רואים אותה) ולחץ Enter:"
    firebase functions:secrets:set "$1" --project "$PROJECT"
  fi
}
set_password HALACHA_TEACHER_PASSWORD "המורים (אחת לכל המורים)"
set_password HALACHA_ADMIN_PASSWORD "המנהל"
# The sms4free secrets (SMS4FREE_KEY / USER / PASS) are already in the project: the class board uses them.

say "התקנה והעלאה"
(cd functions && npm install --no-audit --no-fund)
firebase deploy --only firestore,functions:halacha --project "$PROJECT"

say "סיום"
echo "נשאר: להיכנס ל-https://chabadr.github.io/bestInHalacha/login.html → כניסת מורה → מנהל,"
echo "ולמלא בלשונית 'הודעה להורים' את שם השולח."
