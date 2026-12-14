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
- **Sign-in:** the phone listener needs a secret token (kept in `hud/remote-token.local`, never
  committed). You enter it once; the phone then keeps a sign-in cookie for 90 days. Five wrong tries
  lock sign-in for 15 minutes. Rotating the token signs every device out.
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
3. Create the phone token (prints it):
   ```powershell
   npm run hud:token
   ```
4. Start (or restart) the HUD: `npm run hud`. It prints both addresses; the second line should read
   `Phone access → http://127.0.0.1:4174`.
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
2. Open the `https://<pc-name>.<your-tailnet>.ts.net` address in **Safari**, paste the token, sign in.
3. Share → **Add to Home Screen**.

### Check it's private
- Wi-Fi off (cellular only): the app opens. ✓
- Tailscale off on the phone: the app can't connect. ✓
- From the phone, the command deck and Run/Approve buttons are hidden. ✓

## Turning it off
- Phone access off: delete `hud/remote-token.local` and restart the HUD (no token → no phone listener).
- Remove the address: `tailscale serve --https=443 off` (or `tailscale serve reset`).
- Sign every device out: `npm run hud:token -- --rotate`, then restart the HUD.
