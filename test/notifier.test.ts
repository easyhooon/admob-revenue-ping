import assert from "node:assert/strict";
import test from "node:test";
import { DiscordNotifier, formatMessage } from "../src/notifier.js";

const notification = {
  date: { year: 2026, month: 9, day: 3 },
  currencyCode: "KRW",
  weeklyStartDate: { year: 2026, month: 8, day: 28 },
  weeklyApps: [
    { date: "20260903", appId: "b", appName: "여비 - iOS", platform: "iOS", earningsMicros: 20_000_000_000, impressions: 40_000 },
    { date: "20260903", appId: "a", appName: "여비 - Android", platform: "Android", earningsMicros: 60_000_000_000, impressions: 100_000 },
  ],
  cumulativeStartDate: { year: 2026, month: 1, day: 1 },
  cumulativeEarningsMicros: 72_430_000_000,
  payoutTargetMicros: 100_000_000_000,
  apps: [
    { appId: "b", appName: "여비 - iOS", platform: "iOS", earningsMicros: 4_220_000_000, impressions: 6_120 },
    { appId: "a", appName: "여비 - Android", platform: "Android", earningsMicros: 8_210_000_000, impressions: 12_300 },
  ],
};

test("지면 수익순으로 표시하고 계정과 플랫폼의 eCPM은 합계로 계산한다", () => {
  const apps = notification.apps.map((row) => ({ ...row, adUnitName: "홈 배너" }));
  const message = formatMessage({ ...notification, apps });
  assert.match(message, /예상 수익 \*\*₩12,430\*\* · 노출 18,420회 · eCPM ₩675/);
  assert.match(message, /1\. 홈 배너 \(Android\) · \*\*₩8,210\*\*/);
  assert.match(message, /2\. 홈 배너 \(iOS\) · \*\*₩4,220\*\*/);
  assert.match(message, /Android · .*eCPM ₩667 \(7일 eCPM ₩600\)/);
  assert.match(message, /iOS · .*eCPM ₩690 \(7일 eCPM ₩500\)/);
  assert.match(message, /₩72,430 \/ ₩100,000 \(72\.4%\) · 목표까지 ₩27,570/);
  assert.doesNotMatch(message, /우세/);
});

test("날짜 순으로 7칸을 채우고 누락된 날과 노출 0회를 구분한다", () => {
  const row = notification.apps[0]!;
  const weeklyApps = [
    { ...row, date: "20260903", impressions: 1, earningsMicros: 8_000_000 },
    { ...row, date: "20260828", impressions: 0, earningsMicros: 0 },
    { ...row, date: "20260830", impressions: 3, earningsMicros: 4_000_000 },
  ];
  const message = formatMessage({ ...notification, weeklyApps });
  assert.match(message, /수익 `▁·▅···█`  합계 ₩12/);
  assert.match(message, /eCPM `··▁···█`  기간 eCPM ₩3,000/);
});

test("상위 5개 뒤에는 나머지 지면 합계와 가중 eCPM을 표시한다", () => {
  const apps = Array.from({ length: 7 }, (_, index) => ({
    ...notification.apps[0]!, adUnitName: "긴_이름".repeat(100), impressions: index + 1,
    earningsMicros: (index + 1) * 1_000_000,
  }));
  const message = formatMessage({ ...notification, apps });
  assert.match(message, /기타 2개 지면 · \*\*₩3\*\* · 노출 3회 · eCPM ₩1,000/);
  assert.ok(message.length <= 2000);
});

test("Discord 웹훅에 content 본문을 전송한다", async () => {
  let body = "";
  const fetcher = async (_url: string | URL | Request, init?: RequestInit) => {
    body = String(init?.body);
    return new Response(null, { status: 204 });
  };
  await new DiscordNotifier("https://example.test/webhook", fetcher).send(notification);

  assert.match(JSON.parse(body).content, /AdMob 일일 수익/);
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
