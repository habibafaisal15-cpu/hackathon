# ShifaCare booking API

Backend for the AI Clinic Booking Assistant challenge. A patient writes in ordinary language. The model only classifies that message. This server checks the real diary, asks the patient to confirm, and only then books, moves, or cancels.

The clinic clock is Tuesday 15 December 2026, 09:00, Asia/Karachi. Change it in one place: `CLINIC_TODAY` in `.env`.

## Team

- Team name: The Algorithmists
- Members:
  - FA24-ELC-047 Habiba Faisal
  - FA24-ELC-020 Dua Maaz Awan
  - FA24-ELC-026 Sheeza Mehmood
  - FA23-BCS-007 Maseera Arshad
- University: (fill in)
- Live demo: https://aiclinic-frontend.vercel.app/
- API: https://shifacare-api-production.up.railway.app/
- Demo video: (fill in)
- GitHub: https://github.com/Maseera14/The-Algorithmists

## Stack

- Node.js, TypeScript, Express
- Prisma and Supabase Postgres
- Gemini for intent classification, with an optional OpenRouter or other backup provider
- Passwords hashed with bcrypt, sessions as signed tokens

The web UI is a separate app. It should live in `frontend/` and call this API. The contract is in [docs/API.md](docs/API.md).

## What the server guarantees

- Demo logins and the three seed appointments from the challenge pack
- No change until the patient confirms (button or a reply such as "Yes" / "No, leave it")
- No double booking. Booked rows have a unique doctor + start time
- 30-minute slots, inside each doctor's hours, not in the past, and never on Saturday or Sunday
- One patient cannot read another patient's appointments or chat
- Emergencies are not booked. The reply tells the patient to call 1122
- Reception can list, filter, and reset the demo
- A short change history is stored on each appointment ("Rescheduled from Thu 17 Dec 11:00 by patient")
- Roman Urdu dates such as kal, parson, and "Friday kar do" are understood

## Setup

```bash
npm install
copy .env.example .env
```

Put the Gemini key in `.env` as `GEMINI_API_KEY`. Do not commit that file.

```bash
npm run setup
npm run dev
```

The API listens on http://localhost:3001.

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the API with reload |
| `npm run setup` | Create the database and restore demo data |
| `npm test` | Run the rule and judge-flow tests |
| `npm run build` then `npm start` | Production build |

## Environment variables

Names only. Do not commit real keys. `.env.example` has the placeholders.

- `DATABASE_URL` — Supabase Postgres connection string. Keep the password in `.env` or the host settings.
- `JWT_SECRET`
- `CLINIC_TODAY` — required demo date, default `2026-12-15`
- `CLINIC_NOW_TIME` — default `09:00`
- `CLINIC_TIMEZONE` — default `Asia/Karachi`
- `PORT` — default `3001`
- `GEMINI_API_KEY`
- `GEMINI_MODEL` — default `gemini-3.5-flash-lite`
- `GEMINI_BASE_URL`
- `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`, `OPENROUTER_BASE_URL` — optional fallback
- `BACKUP_API_KEY`, `BACKUP_MODEL`, `BACKUP_BASE_URL` — optional second OpenAI-compatible provider
- `STATUS_HOLD_MS` — how long the progress line stays up. Default `800`
- `APP_URL`
- `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` — public frontend client settings, not the database password

## Demo logins

Password for every account: `Demo123!`

| Email | Role |
| --- | --- |
| reception@shifacare.example | Reception |
| bilal@shifacare.example | Bilal Hassan |
| usama@shifacare.example | Usama Tariq |
| rabia@shifacare.example | Rabia Anwar |
| hira@shifacare.example | Hira Siddiqui |
| nadia@shifacare.example | Dr. Nadia Rehman |
| kashif@shifacare.example | Dr. Kashif Mir |
| amna@shifacare.example | Dr. Amna Farooq |

Seeded bookings:

- Bilal Hassan with Dr. Nadia Rehman, Thu 17 Dec 2026, 11:00
- Usama Tariq with Dr. Kashif Mir, Wed 16 Dec 2026, 16:00
- Rabia Anwar (for her child) with Dr. Amna Farooq, Thu 17 Dec 2026, 11:00
- Hira Siddiqui has no appointment

`POST /api/reception/reset` deletes appointments and chats and puts those three bookings back. Wire this to the reception button labelled **Reset demo data**.

## Deploy

The live API is https://shifacare-api-production.up.railway.app/. The website is https://aiclinic-frontend.vercel.app/ and should call that API.

`render.yaml` is an alternate free Render setup. On Railway, set `GEMINI_API_KEY` and `DATABASE_URL` in the service variables. Press **Reset demo data** at the start of a judging session.

```bash
npm run build
npm start
```

Set the environment variables on the host, including `GEMINI_API_KEY`. Leave Vercel Deployment Protection off if the frontend is on Vercel, and point the frontend at this API's public URL. The live link must open without a Vercel or Google login.

Keep a spare AI key. Judging is about 10–15 messages.

## Known limitations

- The screen UI is not in this repo yet. The judge needs the frontend as well as this API.
- Unusual wording needs `GEMINI_API_KEY`. Clear requests (a named doctor, "to Friday", "same time", "parson", "Yes", "11:30 is fine") still work if the model is down, and nothing is saved until confirm.
- Keep the Gemini key in the host's environment when you deploy. It is not in this repository.
- The API is one Node process. The shared database is Supabase Postgres.
- No signup, email verification, or payments. This is the demo clinic only.
