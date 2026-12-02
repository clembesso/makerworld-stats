/* `npm start` on any system (Linux, macOS, Windows): reads the settings from
   a .env file next to package.json when there is one, then starts the server. */
import { existsSync } from "node:fs";

if (existsSync(".env") && typeof process.loadEnvFile === "function") process.loadEnvFile(".env");
await import("./index.js");
