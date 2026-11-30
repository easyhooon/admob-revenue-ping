import type { AppRevenue } from "./admob.js";
import { dateKey, type CalendarDate } from "./date.js";
import { renderTrendChart } from "./trend-chart.js";

export interface RevenueNotification {
  date: CalendarDate;
  currencyCode: string;
  apps: AppRevenue[];
  weeklyStartDate: CalendarDate;
  weeklyApps: AppRevenue[];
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
    attachments: [{ id: 0, filename, description: "최근 7일의 날짜별 예상 수익과 eCPM" }],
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

function placementRates(rows: AppRevenue[]): string {
  const { impressions } = sum(rows);
  const matched = sumCount(rows, "matchedRequests");
  return `CTR ${rate(sumCount(rows, "clicks"), impressions)} · Show rate ${rate(impressions, matched)} · Match rate ${rate(matched, sumCount(rows, "adRequests"))}`;
}

function displayLabel(value: string): string {
  const chars = Array.from(value.replace(/\s+/gu, " ").trim());
  const label = chars.length > 48 ? chars.slice(0, 47).join("") + "…" : chars.join("");
  return label.replace(/[\\`*_~|<>\[\]]/gu, "\\$&");
}

export function formatMessage(notification: RevenueNotification): string {
  const { apps, weeklyApps, weeklyStartDate, date, cumulativeStartDate,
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
  const clicks = sumCount(apps, "clicks");
  const week = sum(weeklyApps);
  const platforms = ["Android", "iOS"].map((platform) => {
    const onPlatform = (row: AppRevenue) => row.platform.toLowerCase() === platform.toLowerCase();
    const daily = sum(apps.filter(onPlatform));
    const weekly = sum(weeklyApps.filter(onPlatform));
    return `${platform === "Android" ? "🤖" : "🍎"} ${platform} · ${metrics(daily)} (7일 eCPM ${money(ecpm(weekly))})`;
  });
  const percent = (cumulativeEarningsMicros / payoutTargetMicros * 100).toFixed(1);
  const remaining = payoutTargetMicros - cumulativeEarningsMicros;
  const daysLabel = `${weeklyStartDate.month}/${weeklyStartDate.day} → ${date.month}/${date.day}`;
  const header = [
    `💰 **AdMob 일일 수익 — ${date.month}월 ${date.day}일**`,
    "## 주요 지표",
    `- 예상 수익 **${money(total.earningsMicros)}**`,
    `- impression ${number.format(total.impressions)}회`,
    `- click ${clicks === null ? "—" : number.format(clicks) + "회"}`,
    `- eCPM ${money(ecpm(total))}`,
    ...(apps.length ? [] : ["⚠️ AdMob 보고서에 이 날짜 데이터가 없습니다."]),
    "",
    "📍 **지면별 수익**",
  ];
  const footer = [
    "",
    `📈 **최근 7일 추이 · ${daysLabel}**`,
    `수익 합계 ${money(weeklyApps.length ? week.earningsMicros : null)} · 기간 eCPM ${money(ecpm(week))}`,
    "",
    "📊 **플랫폼별 실적**",
    ...platforms,
    "",
    `🎯 **누적 예상 수익 (${dateKey(cumulativeStartDate)}~${dateKey(date)})**`,
    `${money(cumulativeEarningsMicros)} / ${money(payoutTargetMicros)} (${percent}%) · ${remaining > 0 ? `목표까지 ${money(remaining)}` : "지급 목표 달성 🎉"}`,
    "_월말 확정액·실제 지급 잔액과 다를 수 있습니다._",
  ];

  // Keep the whole notification and its chart in one Discord post (2,000 UTF-16 units).
  for (let limit = Math.min(5, units.length); limit >= 0; limit--) {
    const positions = units.slice(0, limit).map((row, index) => {
      const name = displayLabel(row.adUnitName || "미분류 지면");
      const idLine = row.adUnitId ? "\n   ID `" + row.adUnitId + "`" : "";
      return `${index + 1}. ${name} (${displayLabel(row.platform)}) · ${metrics(row)}\n   ${placementRates([row])}${idLine}`;
    });
    if (units.length > limit) {
      const rest = units.slice(limit);
      positions.push(`기타 ${rest.length}개 지면 · ${metrics(sum(rest))}\n   ${placementRates(rest)}`);
    }
    const content = [...header, ...(positions.length ? positions : ["집계된 지면 없음"]), ...footer].join("\n");
    if (content.length <= 2000) return content;
  }
  throw new Error("Discord 알림 길이 제한을 초과했습니다.");
}
