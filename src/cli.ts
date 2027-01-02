import { writeFile } from "node:fs/promises";
import { renderTrendChart } from "./trend-chart.js";
import { AdMobClient } from "./admob.js";
import { loadConfig } from "./config.js";
import { authorize, authorizedClient } from "./oauth.js";
import { DiscordNotifier, formatDiscordRevenue } from "./notifier.js";
import { runOnce } from "./run.js";

const command = process.argv[2] ?? "once";
const configPath = process.env.ADMOB_REVENUE_PING_CONFIG ?? "config.json";

if (command === "demo") {
  // Illustrative placements and daily metrics for an offline Discord preview.
  const app = (platform: string, earningsMicros: number, impressions: number) => ({
    platform, appId: `demo-${platform}`, appName: "데모 앱", earningsMicros, impressions,
  });
  const history = [
    [140_000, 72, 180_000, 380], [200_000, 91, 165_000, 395],
    [130_000, 82, 187_000, 375], [212_000, 86, 231_000, 425],
    [242_000, 95, 208_000, 412], [185_000, 93, 239_000, 430],
    [360_000, 102, 205_000, 407],
    [180_000, 90, 240_000, 400], [290_000, 110, 220_000, 430],
    [260_000, 85, 170_000, 380], [370_000, 105, 320_000, 480],
    [300_000, 96, 270_000, 460], [161_000, 83, 286_000, 492],
    [580_000, 160, 360_000, 500],
  ] as const;
  const demo = {
    date: { year: 2026, month: 9, day: 17 },
    currencyCode: "USD",
    trendStartDate: { year: 2026, month: 9, day: 4 },
    trendRows: history.flatMap(([androidRevenue, androidImpressions, iosRevenue, iosImpressions], index) =>
      [app("Android", androidRevenue, androidImpressions), app("iOS", iosRevenue, iosImpressions)].map((row) => ({
        ...row, date: `202609${String(4 + index).padStart(2, "0")}`,
      }))),
    cumulativeStartDate: { year: 2026, month: 1, day: 1 },
    cumulativeEarningsMicros: 72_430_000,
    payoutTargetMicros: 100_000_000,
    mrecAdUnitIds: ["ca-app-pub-0000000000000000/0000000003"],
    apps: [
      { ...app("Android", 480_000, 60), adFormat: "INTERSTITIAL", adUnitName: "demo_trip_register", adUnitId: "ca-app-pub-0000000000000000/0000000001", clicks: 6, matchedRequests: 80, adRequests: 100 },
      { ...app("iOS", 240_000, 300), adFormat: "BANNER", adUnitName: "demo_home_banner", adUnitId: "ca-app-pub-0000000000000000/0000000002", clicks: 9, matchedRequests: 350, adRequests: 400 },
      { ...app("iOS", 120_000, 200), adFormat: "BANNER", adUnitName: "demo_detail_rectangle", adUnitId: "ca-app-pub-0000000000000000/0000000003", clicks: 3, matchedRequests: 220, adRequests: 240 },
      { ...app("Android", 100_000, 100), adFormat: "NATIVE", adUnitName: "demo_native_exit_dialog", adUnitId: "ca-app-pub-0000000000000000/0000000004", clicks: 2, matchedRequests: 120, adRequests: 160 },
    ],
  };
  console.log(JSON.stringify(formatDiscordRevenue(demo), null, 2));
  const chartPath = process.argv[3];
  if (chartPath) await writeFile(chartPath, new Uint8Array(await (await renderTrendChart(demo)).arrayBuffer()));
} else if (command === "auth") {
  const config = await loadConfig(configPath);
  await authorize(config.oauthClientFile, config.oauthTokenFile);
} else if (command === "once") {
  const config = await loadConfig(configPath);
  const webhookUrl = process.env[config.discordWebhookEnv];
  if (!webhookUrl) {
    throw new Error(`Discord 웹훅 환경 변수 ${config.discordWebhookEnv}가 필요합니다.`);
  }
  const auth = await authorizedClient(config.oauthClientFile, config.oauthTokenFile);
  const result = await runOnce(
    config,
    new AdMobClient(auth),
    new DiscordNotifier(webhookUrl),
    { force: process.argv.includes("--force") },
  );
  console.log(result.sent
    ? `${result.date} 앱 ${result.appCount}개의 수익 알림을 전송했습니다.`
    : `${result.date} 알림은 이미 전송되어 건너뜁니다.`);
} else {
  throw new Error(`알 수 없는 명령: ${command}`);
}
