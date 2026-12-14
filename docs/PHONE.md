# Admin Brain on your phone

The HUD becomes an iPhone home-screen app, reachable from anywhere, but only from your own devices.

## How it works

```
iPhone (Safari / home-screen app)
   │  HTTPS, inside your private Tailscale network only
   ▼
Tailscale on the PC  ──  "tailscale serve" forwards to ──▶  HUD phone listener 127.0.0.1:4174
                                                              (token sign-in, phone allowlist)
Desktop browser  ──────────────────────────────────────▶  HUD desktop listener 127.0.0.1:4173
                                                              (unchanged, PC only)
```

- **Nothing is opened to the internet or your home Wi-Fi.** Both listeners are bound to 127.0.0.1;
  the only way in from outside the PC is Tailscale, which only your signed-in devices can use.
- **Sign-in (pairing):** press **📱 PAIR PHONE** in the desktop HUD. It shows a QR and a 6-digit code,
  valid 5 minutes, usable 3 times, replaced by the next press. The QR holds only the private address and
  that code — never the secret token (kept in `hud/remote-token.local`, never committed, created on the
  first pairing). The phone then keeps a sign-in cookie for 90 days. Five wrong codes lock sign-in for 15
  minutes. Rotating the token (`npm run hud:token -- --rotate`) signs every device out.
- **What the phone can do:** view everything, and add, edit, reword, reclassify and reorder goals.
- **PC only:** the command deck, the feature loop (select/approve/run), launching webapps, creating
  projects, changing project health/priority, and deleting goals. The server refuses these from the
  phone even if someone crafts the request by hand.
- The PC must be on and awake. The data never leaves the PC.

## Setup

### On the PC
1. Install Tailscale from https://tailscale.com/download and sign in (use an account with two-step
   sign-in turned on — that login is the key to your network).
2. In the Tailscale admin console → **DNS**: turn on **MagicDNS** and **HTTPS Certificates**.
3. Start (or restart) the HUD: `npm run hud`.
5. Give the phone listener a private HTTPS address:
   ```powershell
   tailscale serve --bg 4174
   ```
   `tailscale serve status` shows the address, like `https://<pc-name>.<your-tailnet>.ts.net`.
   **Use `serve`, never `funnel`** — funnel publishes to the public internet.
6. Keep the PC awake when plugged in:
   ```powershell
   powercfg /change standby-timeout-ac 0
   ```
7. Optional, start the HUD at every sign-in:
   ```powershell
   powershell -ExecutionPolicy Bypass -File hud\install-autostart.ps1
   ```

### On the iPhone
1. Install Tailscale from the App Store; sign in with the same account; leave it connected.
2. In the desktop HUD press **📱 PAIR PHONE**; scan the QR with the iPhone camera → Safari signs in.
3. Share → **Add to Home Screen**. Open the new icon and type the same 6-digit code once (iOS gives
   home-screen apps their own sign-in, separate from Safari). Press PAIR again if the code expired.

### Check it's private
- Wi-Fi off (cellular only): the app opens. ✓
- Tailscale off on the phone: the app can't connect. ✓
- From the phone, the command deck and Run/Approve buttons are hidden. ✓

## Turning it off
- Phone access off: delete `hud/remote-token.local` and restart the HUD (no token → no phone listener until you pair again).
- Remove the address: `tailscale serve --https=443 off` (or `tailscale serve reset`).
- Sign every device out: `npm run hud:token -- --rotate`, then restart the HUD.
