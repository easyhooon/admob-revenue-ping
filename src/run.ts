import type { AdMobClient } from "./admob.js";
import type { Config } from "./config.js";
import { dateKey, previousDate } from "./date.js";
import type { Notifier } from "./notifier.js";
import { collectNotification } from "./report.js";
import { FileStateStore } from "./state-store.js";

export interface RunResult {
  date: string;
  sent: boolean;
  appCount: number;
}

export async function runOnce(
  config: Config,
  client: Pick<AdMobClient, "getAccount" | "getDailyRevenue" | "getRangeRevenue" | "getCumulativeRevenue">,
  notifier: Notifier,
  options: { now?: Date; force?: boolean } = {},
): Promise<RunResult> {
  const account = await client.getAccount(config.publisherId);
  const date = previousDate(options.now ?? new Date(), account.reportingTimeZone);
  const key = dateKey(date);
  const store = new FileStateStore(config.stateFile);
  await store.load();

  if (!options.force && store.wasSent(key)) {
    return { date: key, sent: false, appCount: 0 };
  }

  const notification = await collectNotification(config, client, account, date);
  await notifier.send(notification);
  await store.markSent(key);
  return { date: key, sent: true, appCount: new Set(notification.apps.map((row) => row.appId)).size };
}
