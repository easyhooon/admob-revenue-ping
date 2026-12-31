import type { AppRevenue } from "./admob.js";
import { TREND_DAYS, dateKey, type CalendarDate } from "./date.js";
import { renderTrendChart } from "./trend-chart.js";

// Discord HTTP API requires a descriptive, honest client User-Agent.
export const DISCORD_USER_AGENT = "DiscordBot (https://github.com/easyhooon/admob-revenue-ping, 0.1.0)";

export interface RevenueNotification {
  date: CalendarDate;
  currencyCode: string;
  apps: AppRevenue[];
  mrecAdUnitIds?: string[];
  trendStartDate: CalendarDate;
  trendRows: AppRevenue[];
  cumulativeStartDate: CalendarDate;
  cumulativeEarningsMicros: number;
  payoutTargetMicros: number;
}

export interface Notifier {
  send(notification: RevenueNotification): Promise<void>;
}

export class DiscordNotifier implements Notifier {
  constructor(
    private readonly webhookUrl: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async send(notification: RevenueNotification): Promise<void> {
    const response = await this.fetcher(this.webhookUrl, {
      method: "POST",
      headers: { "user-agent": DISCORD_USER_AGENT },
      body: await discordForm(notification),
    });
    if (!response.ok) {
      throw new Error(`Discord 웹훅 전송 실패: HTTP ${response.status}`);
    }
  }
}

type Metrics = Pick<AppRevenue, "earningsMicros" | "impressions">;

function sum(rows: Metrics[]): Metrics {
  return rows.reduce((total, row) => ({
    earningsMicros: total.earningsMicros + row.earningsMicros,
    impressions: total.impressions + row.impressions,
  }), { earningsMicros: 0, impressions: 0 });
}

function ecpm(row: Metrics): number | null {
  return row.impressions > 0 ? row.earningsMicros * 1_000 / row.impressions : null;
}

export async function discordForm(notification: RevenueNotification): Promise<FormData> {
  const filename = `admob-trend-${dateKey(notification.date)}.png`;
  const form = new FormData();
  form.set("payload_json", JSON.stringify({
    content: formatMessage(notification),
    allowed_mentions: { parse: [] },
    attachments: [{ id: 0, filename, description: `최근 ${TREND_DAYS}일의 날짜별 예상 수익과 eCPM` }],
  }));
  form.set("files[0]", await renderTrendChart(notification), filename);
  return form;
}

type Count = "clicks" | "matchedRequests" | "adRequests";

function sumCount(rows: AppRevenue[], key: Count): number | null {
  let total = 0;
  for (const row of rows) {
    const count = row[key];
    if (count === undefined) return null;
    total += count;
  }
  return total;
}

function rate(numerator: number | null, denominator: number | null): string {
  if (numerator === null || !denominator) return "—";
  return `${(100 * numerator / denominator).toFixed(2)}%`;
}

function placementRates(rows: AppRevenue[]): string[] {
  const { impressions } = sum(rows);
  const matched = sumCount(rows, "matchedRequests");
  return [
    `   - CTR : ${rate(sumCount(rows, "clicks"), impressions)}`,
    `   - Show rate : ${rate(impressions, matched)}`,
    `   - Match rate : ${rate(matched, sumCount(rows, "adRequests"))}`,
  ];
}

function displayLabel(value: string): string {
  const chars = Array.from(value.replace(/\s+/gu, " ").trim());
  const label = chars.length > 48 ? chars.slice(0, 47).join("") + "…" : chars.join("");
  return label.replace(/[\\`*_~|<>\[\]]/gu, "\\$&");
}

function formatName(row: AppRevenue, mrecIds: readonly string[]): string {
  const key = row.adFormat?.trim().toUpperCase().replace(/[ _-]/g, "");
  switch (key) {
    case "BANNER": return row.adUnitId && mrecIds.includes(row.adUnitId) ? "MREC" : "Banner";
    case "MREC":
    case "MEDIUMRECTANGLE": return "MREC";
    case "NATIVE":
    case "NATIVEAD":
    case "NATIVEADVANCED": return "NativeAd";
    case "INTERSTITIAL": return "Interstitial";
    case "REWARDED":
    case "REWARDEDVIDEO": return "Rewarded Video";
    case "APPOPEN":
    case "APPOPENAD": return "App Open";
    case "REWARDEDINTERSTITIAL": return "Rewarded Interstitial";
    default: return displayLabel(row.adFormat || "미분류");
  }
}

function platformName(row: AppRevenue): string {
  switch (row.platform.trim().toLowerCase()) {
    case "android":
    case "안드로이드": return "Android";
    case "ios": return "iOS";
    default: return "기타 플랫폼";
  }
}

export function formatMessage(notification: RevenueNotification): string {
  const { apps, trendRows, trendStartDate, date, cumulativeStartDate,
    cumulativeEarningsMicros, payoutTargetMicros, currencyCode } = notification;
  const formatter = new Intl.NumberFormat("ko-KR", {
    style: "currency", currency: currencyCode, maximumFractionDigits: currencyCode === "KRW" ? 0 : 2,
  });
  const money = (micros: number | null) => micros === null ? "—" : formatter.format(micros / 1_000_000);
  const number = new Intl.NumberFormat("ko-KR");
  const metrics = (row: Metrics) =>
    `**${money(row.earningsMicros)}** · 노출 ${number.format(row.impressions)}회 · eCPM ${money(ecpm(row))}`;
  const total = sum(apps);
  const units = [...apps].sort((a, b) => b.earningsMicros - a.earningsMicros
    || b.impressions - a.impressions || (a.adUnitName ?? "").localeCompare(b.adUnitName ?? ""));
  const period = sum(trendRows);
  const platforms = [
    { name: "Android", heading: "## 🤖 Android" },
    { name: "iOS", heading: "## 🍎 iOS" },
    { name: "기타 플랫폼", heading: "## 기타 플랫폼" },
  ].map(({ name, heading }) => {
    const rows = units.filter(row => platformName(row) === name);
    const periodRows = trendRows.filter(row => platformName(row) === name);
    return {
      heading, rows,
      visible: name !== "기타 플랫폼" || rows.length > 0 || periodRows.length > 0,
      summary: `합계 ${metrics(sum(rows))} · ${TREND_DAYS}일 eCPM ${money(ecpm(sum(periodRows)))}`,
    };
  }).filter(platform => platform.visible);
  const percent = (cumulativeEarningsMicros / payoutTargetMicros * 100).toFixed(1);
  const remaining = payoutTargetMicros - cumulativeEarningsMicros;
  const daysLabel = `${trendStartDate.month}/${trendStartDate.day} → ${date.month}/${date.day}`;
  const header = [
    `💰 **AdMob 일일 수익 — ${date.month}월 ${date.day}일**`,
    "## 주요 지표 요약",
    `- 예상 수익 **${money(total.earningsMicros)}**`,
    `- eCPM ${money(ecpm(total))}`,
    ...(apps.length ? [] : ["⚠️ AdMob 보고서에 이 날짜 데이터가 없습니다."]),
  ];
  const footer = [
    "",
    `📈 **최근 ${TREND_DAYS}일 추이 · ${daysLabel}**`,
    `수익 합계 ${money(trendRows.length ? period.earningsMicros : null)} · 기간 eCPM ${money(ecpm(period))}`,
    "",
    `🎯 **누적 예상 수익 (${dateKey(cumulativeStartDate)}~${dateKey(date)})**`,
    `${money(cumulativeEarningsMicros)} / ${money(payoutTargetMicros)} (${percent}%) · ${remaining > 0 ? `목표까지 ${money(remaining)}` : "지급 목표 달성 🎉"}`,
    "_월말 확정액·실제 지급 잔액과 다를 수 있습니다._",
  ];

  // Keep the whole notification and its chart in one Discord post (2,000 UTF-16 units).
  for (let limit = Math.min(5, units.length); limit >= 0; limit--) {
    const sections = platforms.flatMap(({ heading, rows, summary }) => {
      const lines = ["", heading, summary];
      if (!rows.length) lines.push("집계된 지면 없음");
      rows.slice(0, limit).forEach((row, index) => {
        const name = displayLabel(row.adUnitName || "미분류 지면");
        lines.push(
          `${index + 1}. (${formatName(row, notification.mrecAdUnitIds ?? [])}) ${name}`,
          `   - 수익 : **${money(row.earningsMicros)}**`,
          ...placementRates([row]),
          "   - 애드유닛 ID : " + (row.adUnitId ? "`" + row.adUnitId + "`" : "—"),
        );
      });
      if (rows.length > limit) {
        const rest = rows.slice(limit);
        lines.push(`기타 ${rest.length}개 지면 · ${metrics(sum(rest))}`, ...placementRates(rest));
      }
      return lines;
    });
    const content = [...header, ...sections, ...footer].join("\n");
    if (content.length <= 2000) return content;
  }
  throw new Error("Discord 알림 길이 제한을 초과했습니다.");
}
