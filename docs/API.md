# ShifaCare API for the frontend

Base URL in development: `http://localhost:3001`

The server is the source of truth. Do not compute "today" with `new Date()` and do not decide whether a slot is free in the browser. Show the strings this API returns.

Send the token from login on every later request:

```
Authorization: Bearer <token>
```

## Screens to build

1. Login. Email and password only. No signup, no OTP, no captcha.
2. Patient: clinic banner, chat, and a "My appointments" panel.
3. Reception: table of appointments, filter by doctor and date, a walk-in form, and a **Reset demo data** button.
4. Doctor: that doctor's appointments, a weekly hours editor, and buttons to close or reopen a free slot.

Route by `user.role`: `PATIENT`, `RECEPTION`, or `DOCTOR`.

## Clinic date

`GET /api/clinic` is public.

Show `banner` exactly, for example `Clinic date: Tue 15 Dec 2026`.

```json
{
  "name": "ShifaCare Family Clinic",
  "city": "Islamabad",
  "banner": "Clinic date: Tue 15 Dec 2026",
  "clinicDate": "2026-12-15",
  "clinicNow": "2026-12-15T09:00:00+05:00",
  "timezone": "Asia/Karachi",
  "slotMinutes": 30,
  "closedDays": ["Saturday", "Sunday"],
  "doctors": [
    {
      "id": "…",
      "name": "Dr. Nadia Rehman",
      "speciality": "General Physician",
      "workingDays": "Mon–Fri",
      "hours": "10:00–13:00",
      "lastSlot": "12:30",
      "schedule": [{ "day": "Monday", "start": "10:00", "end": "13:00" }]
    }
  ]
}
```

## Login and logout

`POST /api/auth/login`

```json
{ "email": "bilal@shifacare.example", "password": "Demo123!" }
```

```json
{
  "token": "…",
  "user": { "id": "…", "email": "bilal@shifacare.example", "name": "Bilal Hassan", "role": "PATIENT" }
}
```

Wrong password: `401` `{ "error": "Invalid email or password.", "code": "INVALID_LOGIN" }`.

`POST /api/auth/logout` clears the cookie. Also forget the token in the browser.

`GET /api/me` returns the same `user` object.

Password for every demo account is `Demo123!`. Emails are in the root README.

## My appointments

`GET /api/appointments/mine` (patient only)

Replace the panel with `appointments` from this call, and also from every chat result. Each item:

```json
{
  "id": "…",
  "patientName": "Bilal Hassan",
  "patientLabel": "Bilal Hassan",
  "phone": null,
  "walkIn": false,
  "doctorName": "Dr. Nadia Rehman",
  "speciality": "General Physician",
  "fullLabel": "Thursday 17 December 2026 at 11:00",
  "listLabel": "Thu 17 Dec 2026, 11:00",
  "timeLabel": "11:00",
  "startAt": "2026-12-17T11:00:00+05:00",
  "status": "BOOKED",
  "forChild": false,
  "history": []
}
```

Rabia's label is `Rabia Anwar (for her child)`. Use `patientLabel` in the reception table.

## Chat

This is the part the judge watches. `POST /api/chat` must be read as a stream. Show each progress sentence while it is happening, not after the reply arrives.

```javascript
async function sendMessage(token, message, onStatus) {
  const response = await fetch("http://localhost:3001/api/chat", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify({ message }),
  });
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let result = null;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop() || "";
    for (const part of parts) {
      const line = part.split("\n").find((item) => item.startsWith("data:"));
      if (!line) continue;
      const event = JSON.parse(line.slice(5).trim());
      if (event.type === "status") onStatus(event.message);
      if (event.type === "result") result = event;
    }
  }
  return result;
}
```

Put `onStatus` in the chat as a temporary line, for example "Checking Dr. Nadia Rehman's availability on Friday 18 December 2026...". When `result` arrives, replace that line with `result.assistantMessage.content`.

Then:

- If `result.pending` is not null, show **Confirm** and **Cancel**. The question is already in the assistant message. Do not change the appointment yourself.
- If `result.offers` has items, show them as buttons.
- Set the appointments panel to `result.appointments`.
- If `result.error` is set, show `result.error.message`. A failed model call does not change bookings.

`GET /api/chat` restores the thread after refresh:

```json
{ "messages": [{ "id": "…", "role": "user", "content": "…", "createdAt": "…" }], "pending": null, "offers": [] }
```

Only the top-level `pending` and `offers` are clickable. Older messages are history.

### Confirm, cancel, and choosing a slot

These are normal JSON calls.

`POST /api/chat/confirm` with `{ "pendingActionId": "<pending.id>" }` or `{}`.

`POST /api/chat/decline` with the same body. This is the Cancel button. It does not cancel an existing appointment. It drops the proposal.

`POST /api/chat/choose` with `{ "startAt": "<offer.startAt>" }`.

All three return the same shape as a chat result: `assistantMessage`, `pending`, `offers`, `appointments`. Choosing a slot only creates the confirmation. The booking is saved on Confirm.

The patient can also type "Yes", "Haan", "No, leave it", or "11:30 is fine" into the chat. The server understands those. Keep the buttons anyway.

## Reception

`GET /api/reception/appointments?doctorId=&date=2026-12-17&status=BOOKED`

`date` is `YYYY-MM-DD`. Leave a filter off to skip it. Default status is booked rows only.

Show patient, doctor, date, time, status, and `history[].summary` when it exists. Every row includes `walkIn` and `phone`. A chat booking has `walkIn: false` and usually `phone: null`. A walk-in has `walkIn: true` and the phone reception entered.

`GET /api/reception/slots?doctorId=<id>` returns that doctor's free slots for the next 7 days. Use these `startAt` values in the walk-in form. Do not invent times in the browser.

`POST /api/reception/walk-in` books a person who is at the desk. This saves immediately. It does not go through the patient chat.

```json
{
  "name": "Sara Ali",
  "phone": "03001234567",
  "doctorId": "<id>",
  "startAt": "<free.startAt>",
  "forChild": false
}
```

`name`, `phone`, `doctorId`, and `startAt` are required. `forChild` is optional. `phone` is digits, optionally starting with `+`, with spaces or dashes allowed. A successful reply creates the visit immediately:

```json
{
  "ok": true,
  "message": "Walk-in booked. Sara Ali with Dr. Nadia Rehman is on Tuesday 15 December 2026 at 10:00.",
  "patientCreated": true,
  "patient": { "id": "…", "name": "Sara Ali", "phone": "03001234567" },
  "appointment": { "walkIn": true, "phone": "03001234567" },
  "appointments": []
}
```

`patientCreated` is true when this call inserted a new patient. It is false when the name already existed; that record is reused and its phone is updated. A new patient has no login. The saved appointment has `walkIn: true`. The same flag is on every item in `appointments`, which is the list to reload in the reception table. `GET /api/reception/appointments` returns that same appointment shape, so a walk-in row is `walkIn: true` there too.

If the slot is taken, closed, in the past, or outside that doctor's hours, the API returns `400` with `error` and `offers`. Show `error` and let reception pick one of `offers`. **Reset demo data** removes patients who were created only as walk-ins.

`POST /api/reception/reset` with an empty body. Then reload the table from `appointments` in the response. The button text must be **Reset demo data**.

## Doctor

`GET /api/doctor/appointments` returns that doctor's bookings only.

`GET /api/doctor/availability` returns this doctor's weekly hours, the free slots for the next 7 days, and any slots they have closed.

```json
{
  "doctorName": "Dr. Nadia Rehman",
  "speciality": "General Physician",
  "days": [{ "dayOfWeek": 1, "day": "Monday", "start": "10:00", "end": "13:00", "lastSlot": "12:30" }],
  "free": [{ "startAt": "2026-12-15T10:00:00+05:00", "fullLabel": "Tuesday 15 December 2026 at 10:00", "timeLabel": "10:00" }],
  "closed": []
}
```

`dayOfWeek` is Monday = 1 through Friday = 5. Saturday and Sunday are closed for the whole clinic.

`PUT /api/doctor/availability` replaces this doctor's hours. A patient who is already booked stays booked. The reply includes `kept`, a list of those visits if they now fall outside the new hours.

```json
{ "days": [{ "dayOfWeek": 1, "start": "10:00", "end": "14:00" }, { "dayOfWeek": 3, "start": "10:00", "end": "14:00" }] }
```

Times are `HH:mm`, on the hour or half hour, between 08:00 and 20:00. Each day needs at least one hour.

`POST /api/doctor/time-off` closes or reopens one free slot. `startAt` comes from `free` or `closed`.

```json
{ "startAt": "2026-12-15T10:00:00+05:00", "closed": true }
```

Send `closed: false` to make that slot free again. A slot with a patient booking cannot be closed. **Reset demo data** restores the original hours and clears closed slots.

## Errors

```json
{ "error": "Please log in.", "code": "UNAUTHORIZED" }
```

`401` not logged in. `403` wrong role. `400` bad input. Chat failures that the patient should read are `200` with `error` set, plus an assistant message, so the thread still renders.
