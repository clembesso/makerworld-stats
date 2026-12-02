/*
 * DEMO=1: an invented account so the site can be tried or photographed
 * without a MakerWorld account. Never use it with real data: demo mode has no
 * page password.
 */
import { localDay } from "../public/lib/core.js";
import { demoData } from "../public/lib/demo-data.js";
import { loadState, saveDays, saveSettings, saveState } from "./store.js";

export async function seedDemo() {
  const existing = await loadState();
  if (existing && existing.demo) return;
  if (existing) throw new Error("DEMO=1 needs an empty DATA_DIR (it would overwrite real data)");
  const { state, days, settings } = demoData(localDay(new Date()));
  await saveDays(days);
  await saveSettings(settings);
  await saveState(state);
}
