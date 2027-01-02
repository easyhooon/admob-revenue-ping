import assert from "node:assert/strict";
import test from "node:test";
import { DiscordNotifier, formatDiscordRevenue, formatMessage } from "../src/notifier.js";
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

test("Discord 웹훅은 이미지 없는 단일 JSON 카드만 전송한다", async () => {
  const fetcher = async (_url: string | URL | Request, init?: RequestInit) => {
    const request = new Request("https://example.test/webhook", init);
    assert.equal(request.headers.get("user-agent"), "DiscordBot (https://github.com/easyhooon/admob-revenue-ping, 0.1.0)");
    assert.equal(request.headers.get("content-type"), "application/json");
    const body = await request.json();
    assert.equal(body.embeds.length, 1);
    assert.match(body.embeds[0].title, /AdMob 일일 수익/);
    assert.deepEqual(body.allowed_mentions, { parse: [] });
    assert.equal(body.content, undefined);
    assert.equal(body.attachments, undefined);
    assert.equal(body.embeds[0].image, undefined);
    assert.equal(body.embeds[0].thumbnail, undefined);
    assert.deepEqual(body, formatDiscordRevenue(notification));
    return new Response(null, { status: 204 });
  };
  await new DiscordNotifier("https://example.test/webhook", fetcher).send(notification);
});

test("카드는 합계·가중 eCPM·플랫폼·상위 지면·14일/누적을 짧게 표시한다", () => {
  const apps = notification.apps.map(r=>({ ...r, adUnitName: "홈 배너", adUnitId: "ca-app-pub-demo/0", adFormat: "BANNER" }));
  const embed = formatDiscordRevenue({ ...notification, apps }).embeds[0];
  assert.match(embed.description, /₩12,430.*노출 18,420회.*eCPM ₩675/);
  assert.match(embed.fields.find(f=>f.name==="Android")!.value, /₩8,210.*eCPM ₩667.*\n14일 eCPM ₩600/);
  assert.match(embed.fields.find(f=>f.name==="iOS")!.value, /₩4,220.*eCPM ₩690.*\n14일 eCPM ₩500/);
  assert.match(embed.fields.find(f=>f.name.includes("최근 14일"))!.value, /₩80,000.*eCPM ₩571/);
  assert.match(embed.fields.find(f=>f.name.includes("누적"))!.value, /₩72,430.*₩100,000.*72\.4%.*₩27,570/);
  assert.doesNotMatch(JSON.stringify(embed), /ca-app-pub|애드유닛 ID/);
  assert.equal(embed.url, "https://admob.google.com/");
});

test("많은 지면·긴 유니코드 제목도 최대 3개와 기타 합계로 제한한다", () => {
  const apps=Array.from({length: 40},(_,i)=>({...notification.apps[0]!,adUnitName:`${"*_🐱".repeat(80)}${i}`,adFormat:"UNKNOWN".repeat(70),earningsMicros:(i+1)*1_000_000,impressions:i+1}));
  const embed=formatDiscordRevenue({...notification,apps}).embeds[0];
  assert.equal(embed.fields.length,5);
  const placements=embed.fields.find(f=>f.name.includes("상위"))!.value;
  assert.match(placements,/기타 37개/);
  assert.equal((placements.match(/CTR /g)??[]).length,3);
  assert.ok(embed.fields.every(f=>f.value.length<=1024 && f.name.length<=256));
  assert.ok(embed.description.length<=4096);
  assert.ok([embed.title,embed.description,embed.footer.text,...embed.fields.flatMap(f=>[f.name,f.value])].join("").length<=6000);
});

test("데이터 누락과 실제 0을 분리하고 비율 분모가 없으면 대시를 표시한다", () => {
  const empty=formatDiscordRevenue({...notification,apps:[],trendRows:[]}).embeds[0];
  assert.match(empty.description,/이 날짜 데이터가 없습니다/);
  assert.equal(empty.fields.find(f=>f.name.startsWith("최근"))!.value,"데이터 없음");
  const row={...notification.apps[0]!,earningsMicros:0,impressions:0,matchedRequests:0,adRequests:10,clicks:0};
  const zero=formatDiscordRevenue({...notification,apps:[row]}).embeds[0];
  assert.match(zero.description,/₩0.*노출 0회.*eCPM —/);
  assert.match(zero.fields.find(f=>f.name.includes("상위"))!.value,/CTR — · Show — · Match 0\.00%/);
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
