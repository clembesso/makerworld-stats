/*
 * `npm run reset-password`: forget the page password chosen at first start
 * and sign every browser out. At the next start a new setup code is printed.
 * Stop the server first. The MakerWorld connection is kept.
 * (secrets.json is encrypted: it cannot be edited by hand.)
 */
import { loadSecrets, saveSecrets, DATA_DIR } from "./store.js";

const secrets = await loadSecrets();
delete secrets.passwordHash;
delete secrets.sessionKey;
delete secrets.setupCode;
await saveSecrets(secrets);
process.stdout.write(`Page password removed in ${DATA_DIR}. Start the server again: it prints a new setup code.\n`);
if (process.env.DASHBOARD_PASSWORD) process.stdout.write("Note: DASHBOARD_PASSWORD is set, so it stays the page password." + "\n");
