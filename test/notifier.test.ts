import assert from "node:assert/strict";
import test from "node:test";
import { DiscordNotifier, formatMessage } from "../src/notifier.js";
import { dailyTrendPoints } from "../src/trend-chart.js";

const notification = {
  date: { year: 2026, month: 9, day: 3 },
  currencyCode: "KRW",
  trendStartDate: { year: 2026, month: 8, day: 21 },
  trendRows: [
    { date: "20260903", appId: "b", appName: "여비 - iOS", platform: "iOS", earningsMicros: 20_000_000_000, impressions: 40_000 },
    { date: "20260903", appId: "a", appName: "여비 - Android", platform: "Android", earningsMicros: 60_000_000_000, impressions: 100_000 },
  ],
  cumulativeStartDate: { year: 2026, month: 1, day: 1 },
  cumulativeEarningsMicros: 72_430_000_000,
  payoutTargetMicros: 100_000_000_000,
  apps: [
    { appId: "b", appName: "여비 - iOS", platform: "iOS", earningsMicros: 4_220_000_000, impressions: 6_120, clicks: 0 },
    { appId: "a", appName: "여비 - Android", platform: "Android", earningsMicros: 8_210_000_000, impressions: 12_300, clicks: 123 },
  ],
};

test("지면 수익순으로 표시하고 계정과 플랫폼의 eCPM은 합계로 계산한다", () => {
  const apps = notification.apps.map((row) => ({ ...row, adFormat: "banner", adUnitName: "홈 배너" }));
  const message = formatMessage({ ...notification, apps });
  assert.match(message, /## 주요 지표 요약\n- 예상 수익 \*\*₩12,430\*\*\n- eCPM ₩675/);
  assert.match(message, /## 🤖 Android\n합계 .*eCPM ₩667 · 14일 eCPM ₩600\n1\. \(Banner\) 홈 배너\n   - 수익 : \*\*₩8,210\*\*/);
  assert.match(message, /## 🍎 iOS\n합계 .*eCPM ₩690 · 14일 eCPM ₩500\n1\. \(Banner\) 홈 배너\n   - 수익 : \*\*₩4,220\*\*/);
  assert.match(message, /₩72,430 \/ ₩100,000 \(72\.4%\) · 목표까지 ₩27,570/);
  assert.doesNotMatch(message, /우세/);
});

test("날짜 순으로 14칸을 채우고 누락된 날과 노출 0회를 구분한다", () => {
  const row = notification.apps[0]!;
  const trendRows = [
    { ...row, date: "20260903", impressions: 1, earningsMicros: 8_000_000 },
    { ...row, date: "20260821", impressions: 0, earningsMicros: 0 },
    { ...row, date: "20260823", impressions: 3, earningsMicros: 4_000_000 },
  ];
  const points = dailyTrendPoints({ ...notification, trendRows });
  assert.equal(points[0]?.date, "8/21");
  assert.equal(points[13]?.date, "9/3");
  assert.deepEqual(points.map(p => p.revenue), [0, null, 4, ...Array(10).fill(null), 8]);
  assert.deepEqual(points.map(p => p.ecpm), [null, null, 4000 / 3, ...Array(10).fill(null), 8000]);
});

test("상위 5개 뒤에는 나머지 지면 합계와 가중 eCPM을 표시한다", () => {
  const apps = Array.from({ length: 7 }, (_, index) => ({
    ...notification.apps[0]!, adUnitName: "긴_이름".repeat(100), impressions: index + 1,
    earningsMicros: (index + 1) * 1_000_000,
    clicks: index, matchedRequests: 4 + index, adRequests: 7 + index,
  }));
  const message = formatMessage({ ...notification, apps });
  assert.match(message, /기타 2개 지면 · \*\*₩3\*\* · 노출 3회 · eCPM ₩1,000/);
  assert.match(message, /기타 2개 지면[^\n]+\n   - CTR : 33.33%\n   - Show rate : 33.33%\n   - Match rate : 60.00%/);
  assert.ok(message.length <= 2000);
});

test("Discord 웹훅에 본문과 PNG를 한 요청으로 전송한다", async () => {
  const fetcher = async (_url: string | URL | Request, init?: RequestInit) => {
    const request = new Request("https://example.test/webhook", init);
    assert.equal(request.headers.get("user-agent"), "DiscordBot (https://github.com/easyhooon/admob-revenue-ping, 0.1.0)");
    assert.match(request.headers.get("content-type") ?? "", /^multipart\/form-data;\s*boundary=/);
    const form = await request.formData();
    const body = JSON.parse(String(form.get("payload_json")));
    assert.match(body.content, /AdMob 일일 수익/);
    assert.deepEqual(body.allowed_mentions, { parse: [] });
    const file = form.get("files[0]");
    assert.ok(file instanceof File);
    assert.equal(file.name, body.attachments[0].filename);
    assert.equal(file.type, "image/png");
    assert.deepEqual([...new Uint8Array(await file.slice(0, 8).arrayBuffer())], [137, 80, 78, 71, 13, 10, 26, 10]);
    return new Response(null, { status: 204 });
  };
  await new DiscordNotifier("https://example.test/webhook", fetcher).send(notification);
});

test("Discord가 오류를 반환하면 전송 실패로 처리한다", async () => {
  const fetcher = async () => new Response(null, { status: 429 });
  await assert.rejects(
    new DiscordNotifier("https://example.test/webhook", fetcher).send(notification),
    /HTTP 429/,
  );
});

test("보고서에 행이 없으면 데이터 없음 경고를 넣는다", () => {
  const message = formatMessage({ ...notification, apps: [] });

  assert.match(message, /AdMob 보고서에 이 날짜 데이터가 없습니다/);
});

test("보고서에 행이 있으면 데이터 없음 경고를 넣지 않는다", () => {
  const message = formatMessage(notification);

  assert.doesNotMatch(message, /데이터가 없습니다/);
});

test("분모가 0이거나 지표가 누락되면 해당 비율만 비워 둔다", () => {
  const base = notification.apps[0]!;
  const row = { ...base, impressions: 0, clicks: 0, matchedRequests: 0, adRequests: 10 };
  assert.match(formatMessage({ ...notification, apps: [row] }), /CTR : —\n   - Show rate : —\n   - Match rate : 0.00%/);
  assert.match(formatMessage({ ...notification, apps: [base] }), /CTR : 0.00%\n   - Show rate : —\n   - Match rate : —/);
});

test("광고 포맷은 보고서 값으로 표시하고 지정한 배너만 MREC로 구분한다", () => {
  for (const [adFormat, expected] of [
    ["banner", "MREC"], ["interstitial", "Interstitial"], ["native", "NativeAd"],
    ["rewarded_video", "Rewarded Video"], ["app_open", "App Open"],
  ] as const) {
    const row = { ...notification.apps[0]!, adFormat, adUnitName: "demo", adUnitId: "ca-app-pub-0/3" };
    const message = formatMessage({ ...notification, mrecAdUnitIds: [row.adUnitId], apps: [row] });
    assert.ok(message.includes(`1. (${expected}) demo\n   - 수익 : **₩4,220**`));
    assert.ok(message.includes("   - 애드유닛 ID : `ca-app-pub-0/3`"));
  }
});
