# Frontend

Build the clinic UI here. The API is already running from the project root.

Read [docs/API.md](../docs/API.md) before writing screens. In particular:

- Show the clinic banner from `GET /api/clinic`. Do not use the computer's date.
- Read `POST /api/chat` as a stream and show the progress sentence while the request is still running.
- Show Confirm and Cancel only from `pending`. Show offered times from `offers`.
- Refresh "My appointments" from the chat result.
- The reception screen needs a **Reset demo data** button that calls `POST /api/reception/reset`.
- Reception adds a walk-in with `GET /api/reception/slots?doctorId=` and `POST /api/reception/walk-in`. The body is `name`, `phone`, `doctorId`, and a `startAt` from `free`. A walk-in row has `walkIn: true`.

Start the API with `npm run dev` in the project root (port 3001), then point this app at `http://localhost:3001`.

Supabase client settings for this Next.js app belong in `frontend/.env.local`:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`

That file is not committed. Appointments, login, and chat still go through the API on port 3001. The publishable key is not the database password, so it cannot replace that API.
