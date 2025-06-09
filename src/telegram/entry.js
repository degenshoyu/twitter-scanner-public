import { bot } from "./commands.js";
import { startWatcherLoop } from "./liveWatcherTgLight.js";

export async function startEntry() {
  await startWatcherLoop();
}
