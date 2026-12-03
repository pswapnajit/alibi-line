#!/usr/bin/env bash
# One-time Twilio setup. Asks for the Auth Token at a hidden prompt and pipes every
# secret straight into Cloudflare (wrangler secret put). Nothing secret is printed.
#   bash tools/setup-twilio.sh                 first run: credentials, API key, TwiML App, number
#   bash tools/setup-twilio.sh --number-only   after upgrading: just get the phone number
set -euo pipefail
cd "$(dirname "$0")/.."

SID="${TWILIO_ACCOUNT_SID:-}"
if [ -z "$SID" ]; then printf "Twilio Account SID (starts with AC): "; read -r SID; fi
BASE="https://alibi-line.alibi-line.workers.dev"
API="https://api.twilio.com/2010-04-01/Accounts/$SID"

printf 'Paste your Twilio Auth Token (Console home > Account Info), then press Enter: '
read -rs TOKEN
echo
TOKEN=$(printf "%s" "$TOKEN" | tr -d "[:space:]")
[ ${#TOKEN} -eq 32 ] || { echo "That doesn't look like an Auth Token (got ${#TOKEN} characters, expected 32). Run it again: bash tools/setup-twilio.sh"; exit 1; }

tw() { curl -sS -u "$SID:$TOKEN" "$@"; }
field() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);const v=process.argv[1].split(".").reduce((o,k)=>o?.[k],j);if(v===undefined){console.error("Twilio said: "+(j.message||s.slice(0,200)));process.exit(1)}process.stdout.write(String(v))})' "$1"; }
secret() { printf '%s' "$2" | npx wrangler secret put "$1" >/dev/null 2>&1 && echo "  stored $1"; }

echo "Checking the token..."
tw "$API.json" | field friendly_name >/dev/null && echo "  token OK"

if [ "${1:-}" != "--number-only" ]; then
echo "Storing account credentials in Cloudflare..."
secret TWILIO_ACCOUNT_SID "$SID"
secret TWILIO_AUTH_TOKEN "$TOKEN"

echo "Creating an API key for the browser phone..."
KEY_JSON=$(tw -X POST "$API/Keys.json" --data-urlencode "FriendlyName=alibi-line browser phone")
secret TWILIO_API_KEY_SID "$(printf '%s' "$KEY_JSON" | field sid)"
secret TWILIO_API_KEY_SECRET "$(printf '%s' "$KEY_JSON" | field secret)"
unset KEY_JSON

echo "Creating the TwiML App..."
APP_SID=$(tw -X POST "$API/Applications.json" --data-urlencode "FriendlyName=Alibi Line" --data-urlencode "VoiceUrl=$BASE/voice" --data-urlencode "VoiceMethod=POST" | field sid)
secret TWILIO_TWIML_APP_SID "$APP_SID"

fi
echo "Getting a US phone number..."
EXISTING=$(tw "$API/IncomingPhoneNumbers.json?PageSize=1" | field incoming_phone_numbers.0.phone_number 2>/dev/null || true)
if [ -n "$EXISTING" ]; then
  NUM_SID=$(tw "$API/IncomingPhoneNumbers.json?PageSize=1" | field incoming_phone_numbers.0.sid)
  tw -X POST "$API/IncomingPhoneNumbers/$NUM_SID.json" --data-urlencode "VoiceUrl=$BASE/voice" --data-urlencode "VoiceMethod=POST" >/dev/null
  NUMBER="$EXISTING"
else
  CANDIDATE=$(tw "$API/AvailablePhoneNumbers/US/Local.json?VoiceEnabled=true&PageSize=1" | field available_phone_numbers.0.phone_number)
  NUMBER=$(tw -X POST "$API/IncomingPhoneNumbers.json" --data-urlencode "PhoneNumber=$CANDIDATE" --data-urlencode "VoiceUrl=$BASE/voice" --data-urlencode "VoiceMethod=POST" | field phone_number) || NUMBER=""
fi
if [ -n "$NUMBER" ]; then
  PRETTY=$(node -e 'const n=process.argv[1];console.log(`+1 ${n.slice(2,5)} ${n.slice(5,8)} ${n.slice(8)}`)' "$NUMBER")
  secret PHONE_NUMBER "$PRETTY"
  echo "  number: $PRETTY -> $BASE/voice"
else
  echo "  could not get a number yet (fine for now; rerun after the upgrade)"
fi
unset TOKEN
echo "Done. You can close this tab."
