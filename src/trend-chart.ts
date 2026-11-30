import { Resvg } from "@cf-wasm/resvg";
import { TREND_DAYS, addDays, dateKey } from "./date.js";
import type { RevenueNotification } from "./notifier.js";
import fontData from "./fonts/noto-sans-kr-subset.json" with { type: "json" };

// Noto Sans KR, subset of the chart's labels and digits. See fonts/OFL.txt.
const font = Uint8Array.from(atob(fontData), (char) => char.charCodeAt(0));

export function dailyTrendPoints({ trendRows, trendStartDate }: RevenueNotification) {
  return Array.from({ length: TREND_DAYS }, (_, index) => {
    const date = addDays(trendStartDate, index);
    const key = dateKey(date).replaceAll("-", "");
    const rows = trendRows.filter((row) => row.date === key);
    const earnings = rows.reduce((sum, row) => sum + row.earningsMicros, 0) / 1e6;
    const impressions = rows.reduce((sum, row) => sum + row.impressions, 0);
    return {
      date: `${date.month}/${date.day}`,
      revenue: rows.length ? earnings : null,
      ecpm: impressions ? earnings * 1000 / impressions : null,
    };
  });
}

export async function renderTrendChart(notification: RevenueNotification): Promise<Blob> {
  const points = dailyTrendPoints(notification);
  const currency = new Intl.NumberFormat("en", { style: "currency", currency: notification.currencyCode });
  const { maximumFractionDigits: decimals, currency: currencyCode } = currency.resolvedOptions();
  const values = new Intl.NumberFormat("en", { maximumFractionDigits: decimals, minimumFractionDigits: decimals });
  const label = (x: number, y: number, text: string, size: number, color: string, anchor = "start") =>
    `<text x="${x}" y="${y}" fill="${color}" font-size="${size}" text-anchor="${anchor}">${text}</text>`;
  const x = (index: number) => 44 + (904 / (points.length - 1)) * index;

  function panel(metric: "revenue" | "ecpm", top: number, title: string, color: string) {
    const series = points.map((point) => point[metric]);
    const data = series.filter((value) => value !== null);
    const min = Math.min(0, ...data);
    const max = Math.max(0, ...data);
    const baseline = top + 115;
    const y = (value: number) => baseline - (value - min) / (max - min || 1) * 70;
    const elements = [
      label(32, top + 15, title, 22, "#182e3b"),
      `<path d="M32 ${baseline} H960" stroke="#cbd7da"/>`,
    ];
    let previous: string | null = null;
    for (const [index, value] of series.entries()) {
      if (value === null) {
        previous = null; // Do not draw a line through dates without a measurement.
        elements.push(label(x(index), baseline - 9, "—", 16, "#647780", "middle"));
        continue;
      }
      const xy = `${x(index)} ${y(value)}`;
      if (previous) elements.push(`<path d="M${previous} L${xy}" stroke="${color}" stroke-width="3"/>`);
      elements.push(`<circle cx="${x(index)}" cy="${y(value)}" r="5" fill="${color}"/>`);
      const shown = Math.abs(value) >= 10000 ? value.toExponential(1) : values.format(value);
      elements.push(label(x(index), y(value) - 12, shown, 17, "#182e3b", "middle"));
      previous = xy;
    }
    return elements.join("");
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="992" height="400" font-family="Noto Sans KR">
    <rect width="992" height="400" fill="#f6f9f9"/>
    ${label(32, 44, `최근 ${TREND_DAYS}일 추이`, 30, "#182e3b")}
    ${label(960, 42, `${dateKey(notification.date).slice(0, 4)} · ${currencyCode}`, 19, "#4e6671", "end")}
    ${panel("revenue", 74, "예상 수익", "#008373")}
    ${panel("ecpm", 225, "eCPM", "#4f61b2")}
    ${points.map((point, i) => label(x(i), 378, point.date, 18, "#4e6671", "middle")).join("")}
  </svg>`;
  const renderer = await Resvg.async(svg, { font: { fontBuffers: [font], defaultFontFamily: "Noto Sans KR" } });
  try {
    const image = renderer.render();
    try {
      return new Blob([new Uint8Array(image.asPng())], { type: "image/png" });
    } finally {
      image.free();
    }
  } finally {
    renderer.free();
  }
}
