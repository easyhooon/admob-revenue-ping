import type { AppRevenue } from "./admob.js";
import { addDays, dateKey, type CalendarDate } from "./date.js";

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
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: formatMessage(notification), allowed_mentions: { parse: [] } }),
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

// Each glyph represents one day, scaled within this metric's seven-day range.
function sparkline(values: (number | null)[]): string {
  const points = values.filter((v) => v !== null);
  const min = Math.min(...points);
  const max = Math.max(...points);
  const levels = "▁▂▃▄▅▆▇█";
  return values.map((v) => {
    if (v === null) return "·";
    if (max === min) return v === 0 ? "▁" : "▄";
    return levels[Math.round((v - min) / (max - min) * 7)];
  }).join("");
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
  const positions = units.slice(0, 5).map((row, index) => {
    const name = displayLabel(row.adUnitName || "미분류 지면");
    return `${index + 1}. ${name} (${displayLabel(row.platform)}) · ${metrics(row)}`;
  });
  if (units.length > 5) positions.push(`기타 ${units.length - 5}개 지면 · ${metrics(sum(units.slice(5)))}`);

  const days = Array.from({ length: 7 }, (_, index) => {
    const key = dateKey(addDays(weeklyStartDate, index)).replaceAll("-", "");
    const rows = weeklyApps.filter((row) => row.date === key);
    return rows.length ? sum(rows) : null;
  });
  const week = sum(weeklyApps);
  const trend = (values: (number | null)[]) => `\`${sparkline(values)}\``;
  const platforms = ["Android", "iOS"].map((platform) => {
    const onPlatform = (row: AppRevenue) => row.platform.toLowerCase() === platform.toLowerCase();
    const daily = sum(apps.filter(onPlatform));
    const weekly = sum(weeklyApps.filter(onPlatform));
    return `${platform === "Android" ? "🤖" : "🍎"} ${platform} · ${metrics(daily)} (7일 eCPM ${money(ecpm(weekly))})`;
  });
  const percent = (cumulativeEarningsMicros / payoutTargetMicros * 100).toFixed(1);
  const remaining = payoutTargetMicros - cumulativeEarningsMicros;
  const daysLabel = `${weeklyStartDate.month}/${weeklyStartDate.day} → ${date.month}/${date.day}`;
  return [
    `💰 **AdMob 일일 수익 — ${date.month}월 ${date.day}일**`,
    `예상 수익 ${metrics(total)}`,
    ...(apps.length ? [] : ["⚠️ AdMob 보고서에 이 날짜 데이터가 없습니다."]),
    "",
    "📍 **지면별 수익**",
    ...(positions.length ? positions : ["집계된 지면 없음"]),
    "",
    `📈 **최근 7일 추이 · ${daysLabel}**`,
    `수익 ${trend(days.map((day) => day?.earningsMicros ?? null))}  합계 ${money(weeklyApps.length ? week.earningsMicros : null)}`,
    `eCPM ${trend(days.map((day) => day && ecpm(day)))}  기간 eCPM ${money(ecpm(week))}`,
    ...(days.some((day) => !day || !day.impressions) ? ["· 집계값 없음"] : []),
    "",
    "📊 **플랫폼별 실적**",
    ...platforms,
    "",
    `🎯 **누적 예상 수익 (${dateKey(cumulativeStartDate)}~${dateKey(date)})**`,
    `${money(cumulativeEarningsMicros)} / ${money(payoutTargetMicros)} (${percent}%) · ${remaining > 0 ? `목표까지 ${money(remaining)}` : "지급 목표 달성 🎉"}`,
    "_월말 확정액·실제 지급 잔액과 다를 수 있습니다._",
  ].join("\n");
}
