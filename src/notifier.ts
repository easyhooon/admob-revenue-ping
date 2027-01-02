import type { AppRevenue } from "./admob.js";
import { TREND_DAYS, dateKey, type CalendarDate } from "./date.js";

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
      headers: { "user-agent": DISCORD_USER_AGENT, "content-type": "application/json" },
      body: JSON.stringify(formatDiscordRevenue(notification)),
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

interface DiscordField { name: string; value: string; inline?: boolean }
export interface DiscordRevenuePayload {
  embeds: [{ title: string; url: string; description: string; color: number; fields: DiscordField[]; footer: { text: string } }];
  allowed_mentions: { parse: [] };
}

// Keep each Discord notification to a single text-only card. The original detailed
// report remains available to the CLI and AdMob; never attach a PNG or repeat IDs.
export function formatDiscordRevenue(notification: RevenueNotification): DiscordRevenuePayload {
  const { apps, trendRows, date, trendStartDate, cumulativeStartDate,
    cumulativeEarningsMicros, payoutTargetMicros, currencyCode } = notification;
  const formatter = new Intl.NumberFormat("ko-KR", {
    style: "currency", currency: currencyCode, maximumFractionDigits: currencyCode === "KRW" ? 0 : 2,
  });
  const money = (micros: number | null) => micros === null ? "—" : formatter.format(micros / 1_000_000);
  const number = new Intl.NumberFormat("ko-KR");
  const summary = (rows: AppRevenue[]) => rows.length
    ? `**${money(sum(rows).earningsMicros)}** · 노출 ${number.format(sum(rows).impressions)}회 · eCPM ${money(ecpm(sum(rows)))}`
    : "데이터 없음";
  const fields: DiscordField[] = [];
  for (const name of ["Android", "iOS", "기타 플랫폼"]) {
    const rows = apps.filter(row => platformName(row) === name);
    const history = trendRows.filter(row => platformName(row) === name);
    if (name === "기타 플랫폼" && !rows.length && !history.length) continue;
    fields.push({ name, value: `${summary(rows)}\n${TREND_DAYS}일 eCPM ${money(ecpm(sum(history)))}`, inline: true });
  }
  const sorted = [...apps].sort((a,b) => b.earningsMicros - a.earningsMicros
    || b.impressions - a.impressions || (a.adUnitName ?? "").localeCompare(b.adUnitName ?? ""));
  if (sorted.length) {
    const top = sorted.slice(0,3).map(row => {
      const name = displayLabel(row.adUnitName || row.appName || "미분류 지면");
      const matched = sumCount([row], "matchedRequests");
      return `**${platformName(row)} · ${formatName(row, notification.mrecAdUnitIds ?? [])} · ${name}** | ${money(row.earningsMicros)} · eCPM ${money(ecpm(row))}\nCTR ${rate(sumCount([row],"clicks"),row.impressions)} · Show ${rate(row.impressions,matched)} · Match ${rate(matched,sumCount([row],"adRequests"))}`;
    });
    const others = sorted.slice(3);
    if (others.length) top.push(`기타 ${others.length}개 · ${summary(others)}`);
    const value = top.join("\n");
    // Discord's field limit is 1,024 UTF-16 units; unusual Unicode names must not reject a whole report.
    const clipped = value.length <= 1000 ? value : value.slice(0, 999).replace(/[\uD800-\uDBFF]$/u, "") + "…";
    fields.push({ name: "수익 상위 지면 (최대 3개)", value: clipped, inline: false });
  }
  const period = sum(trendRows);
  fields.push({ name: `최근 ${TREND_DAYS}일 · ${trendStartDate.month}/${trendStartDate.day}–${date.month}/${date.day}`,
    value: trendRows.length ? `**${money(period.earningsMicros)}** · eCPM ${money(ecpm(period))}` : "데이터 없음", inline: false });
  const percent = payoutTargetMicros > 0 ? `${(cumulativeEarningsMicros / payoutTargetMicros * 100).toFixed(1)}%` : "—";
  const remaining = payoutTargetMicros - cumulativeEarningsMicros;
  fields.push({ name: `누적 예상 수익 · ${dateKey(cumulativeStartDate)}부터`,
    value: `**${money(cumulativeEarningsMicros)}** / ${money(payoutTargetMicros)} (${percent})${payoutTargetMicros > 0 ? ` · ${remaining > 0 ? `목표까지 ${money(remaining)}` : "지급 목표 달성"}` : ""}`, inline: false });
  return { embeds: [{ title: `AdMob 일일 수익 · ${date.month}월 ${date.day}일`, url: "https://admob.google.com/",
    description: apps.length ? summary(apps) : "⚠️ AdMob 보고서에 이 날짜 데이터가 없습니다.", color: 0x2a9d8f, fields,
    footer: { text: "예상액 · 확정액 및 실제 지급 잔액과 다를 수 있음" } }], allowed_mentions: { parse: [] } };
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

  // Keep the legacy CLI text preview within 2,000 UTF-16 units.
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
