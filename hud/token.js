// Phone-access token: `npm run hud:token` shows it (creating it the first time);
// `npm run hud:token -- --rotate` replaces it, which signs out every phone/device.
// The token lives in hud/remote-token.local (git-ignored). Restart the HUD after creating it.
import fs from 'node:fs';
import { TOKEN_FILE, ensureToken } from './remote.js';

if (process.argv.includes('--rotate')) {
  try { fs.unlinkSync(TOKEN_FILE); } catch {}
}
const { token, created } = ensureToken();
console.log(created ? 'Created a new phone-access token.' : 'Existing phone-access token:');
console.log(`\n  ${token}\n`);
console.log(`Stored in ${TOKEN_FILE} (never committed).`);
console.log('Paste it once into the sign-in page on your phone. Restart the HUD (npm run hud) if it was running.');
