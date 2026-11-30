import type { AccountInfo, AdMobClient } from "./admob.js";
import { TREND_DAYS, addDays, type CalendarDate } from "./date.js";
import type { RevenueNotification } from "./notifier.js";
import type { ReportSettings } from "./settings.js";

// 하루치 알림 내용을 모은다. 로컬 CLI(run.ts)와 Worker(worker.ts)가 함께 쓰므로 Node API를 import하지 않는다.

export type ReportClient = Pick<AdMobClient, "getDailyRevenue" | "getRangeRevenue" | "getCumulativeRevenue">;

export async function collectNotification(
  settings: ReportSettings,
  client: ReportClient,
  account: Pick<AccountInfo, "currencyCode">,
  date: CalendarDate,
): Promise<RevenueNotification> {
  const trendStartDate = addDays(date, 1 - TREND_DAYS);
  const [apps, trendRows, cumulativeEarningsMicros] = await Promise.all([
    client.getDailyRevenue(
      settings.publisherId,
      settings.reportType,
      date,
      account.currencyCode,
    ),
    client.getRangeRevenue(
      settings.publisherId,
      settings.reportType,
      trendStartDate,
      date,
      account.currencyCode,
      ["DATE", "PLATFORM"],
    ),
    client.getCumulativeRevenue(
      settings.publisherId,
      settings.reportType,
      settings.cumulativeStartDate,
      date,
      account.currencyCode,
    ),
  ]);
  return {
    date,
    currencyCode: account.currencyCode,
    ...(settings.mrecAdUnitIds && { mrecAdUnitIds: settings.mrecAdUnitIds }),
    apps,
    trendStartDate,
    trendRows,
    cumulativeStartDate: settings.cumulativeStartDate,
    cumulativeEarningsMicros,
    payoutTargetMicros: settings.payoutTarget * 1_000_000,
  };
}
