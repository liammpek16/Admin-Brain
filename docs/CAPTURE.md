# Capture inbox: iPhone → vault/Inbox

Press the Action button, say the thought, done. It lands as a note in `vault/Inbox` (`type: inbox`,
`status: open`) and shows up in the brief and the HUD's Focus. Sorting the inbox into People /
Knowledge / goals is a separate, later step.

## How it works
- The iPhone Shortcut sends `POST https://<your-pc>.ts.net/api/capture` with JSON
  `{ "text": "…", "urgency": "normal" | "high", "source": "iphone" }`.
- It goes through Tailscale to the HUD's phone listener (see `docs/PHONE.md`), so it only works
  from your own tailnet devices, and only while the PC is awake and the HUD is running.
- It authenticates with a **capture token**: `Authorization: Bearer <token>`. That token is
  accepted on `/api/capture` and nowhere else. If the phone or the Shortcut is lost, the token can
  add notes but can't read the vault. Make a new one to cut the old one off.
- The token lives in `hud/capture-token.local` (git-ignored). Wrong tokens count toward the same
  15-minute lockout as wrong sign-ins.

## 1. Make the token (on the PC)
1. Open the HUD on the PC (`npm run hud`, http://127.0.0.1:4173).
2. Click **✎ CAPTURE TOKEN → Make a new token**.
3. Keep the dialog open: it shows the **URL** and the **Authorization header value**
   (`Bearer …`). It's the only time the token is shown; making a new one replaces it.

Getting them onto the phone: copy both into a note to yourself, or use Universal Clipboard
(copy on the PC, paste on the iPhone) — don't send the token through a third-party chat app.

## 2. Build the Shortcut (on the iPhone)
In **Shortcuts → +**, name it **Capture to Brain**, and add these actions:

1. **Dictate Text** (Stop Listening: After Pause). Use **Ask for Input** instead if you'd rather type.
2. **Get Contents of URL**
   - URL: the URL from step 1 (`https://….ts.net/api/capture`)
   - Method: **POST**
   - Headers: `Authorization` = the `Bearer …` value; `Content-Type` = `application/json`
   - Request Body: **JSON** — `text` (Text) = *Dictated Text*; `source` (Text) = `iphone`
     (optional: `urgency` (Text) = `high` in a second "urgent" Shortcut)
3. **Get Dictionary Value** — `output` from *Contents of URL*
4. **Show Notification** — *Dictionary Value*

You'll see "Saved to Inbox: …" on success, or the reason it failed (wrong token, PC asleep, etc.).

## 3. Put it on the Action button
**Settings → Action Button →** swipe to **Shortcut → Capture to Brain**. Optional: add it to the
Lock Screen or Control Center too.

## Check it worked
- The phone shows "Saved to Inbox: …".
- A new file appears in `vault/Inbox/<date-time>-<words>.md`, and the HUD / morning brief lists it
  as an open capture (high urgency ones go to the top of Focus).

## Troubleshooting
| You see | Fix |
| --- | --- |
| "Wrong capture token" | Make a new token in the HUD and paste the new `Bearer …` value into the Shortcut. |
| "Too many wrong tokens" | Wait 15 minutes, then fix the token. |
| Request times out | Tailscale is off on the phone, the PC is asleep, or the HUD isn't running. |
| "Phone access is off" | The phone listener isn't on: pair once with **📱 PAIR PHONE** on the PC. |
