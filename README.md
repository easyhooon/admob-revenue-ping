# AdMob Revenue Ping

전날 AdMob 예상 수익을 지면별로 정리하고, 최근 14일 수익·eCPM 추이와 누적 예상 수익을 Discord로 보냅니다.

```text
AdMob Reporting API ──> 지면별 수익·일별 추이 집계 ──> Discord
                                  └──────> .data/state.json
```

## 알림 예시

`pnpm demo`로 카드에 들어갈 가상 JSON을 확인할 수 있습니다. Discord에는 첨부·이미지·긴 지면별 본문 없이 **단일 Embed 카드**를 전송합니다.

```text
AdMob 일일 수익 · 9월 17일
US$0.94 · 노출 660회 · eCPM US$1.42

Android                           iOS
US$0.58 · 노출 160회 · eCPM 3.63   US$0.36 · 노출 500회 · eCPM 0.72
14일 eCPM US$2.67                  14일 eCPM US$0.55

수익 상위 지면 (최대 3개)
Android · Interstitial · demo_trip_register | US$0.48 · eCPM US$8.00
CTR 10.00% · Show 75.00% · Match 80.00%
…
기타 1개 · US$0.10 · 노출 100회 · eCPM US$1.00

최근 14일 · 9/4–9/17: US$6.89 · eCPM US$0.94
누적 예상 수익 · 2026-01-01부터: US$72.43 / US$100.00 (72.4%)
```

카드 제목을 누르면 AdMob으로 이동합니다. 각 지면의 ID 전문과 일별 PNG는 더 이상 알림에 넣지 않습니다. 상위 3개 외 지면은 카드에서 합산하며 기간 eCPM은 `총수익 ÷ 총노출 × 1,000`, CTR은 `클릭수 ÷ 노출수`, Show rate는 `노출수 ÷ 일치 요청수`, Match rate는 `일치 요청수 ÷ 광고 요청수`입니다. 값이 없거나 분모가 0이면 `—`를 표시하고 보고서 누락은 0으로 취급하지 않습니다. MREC 지정은 기존 `mrecAdUnitIds` 설정을 그대로 사용합니다.

상세 수치 및 이미지가 필요하면 AdMob 콘솔을 확인합니다. `pnpm demo trend.png`는 Discord 전송 없이 로컬 가상 데이터 차트를 저장하는 옵션으로 남겨 둡니다. [Discord 웹훅 명세](https://docs.discord.com/developers/resources/webhook).

날짜는 실행 환경이 아니라 **AdMob 계정의 보고 시간대**를 따릅니다. 같은 날짜는 한 번만 보내며, Discord 전송에 실패하면 다음 실행에서 재시도합니다.

## 준비물

- Node.js 22 이상
- pnpm
- AdMob 게시자 ID (`pub-...`)
- Discord 웹훅 URL
- Google OAuth 데스크톱 클라이언트 JSON

## 1. 설치

```bash
pnpm install
cp config.example.json config.json
cp .env.example .env
mkdir -p .data
```

`config.json`의 `publisherId`를 자신의 AdMob 게시자 ID로 바꿉니다. 게시자 ID는 AdMob의 **설정 > 계정 정보**에서 확인할 수 있습니다. `cumulativeStartDate`는 누적 예상 수익을 계산할 시작일이며, 아직 지급받은 적이 없다면 기본값을 그대로 사용할 수 있습니다. 지급 후에는 마지막 지급 다음 날로 변경하세요. `payoutTarget`은 AdMob 계정 통화 기준 목표 금액입니다.

`.env`에는 Discord 채널의 **채널 설정 > 연동 > 웹후크**에서 만든 URL을 넣습니다.

```dotenv
DISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/...
```

## 2. AdMob API와 OAuth 설정

1. [Google Cloud Console](https://console.cloud.google.com/apis/library/admob.googleapis.com)에서 프로젝트를 만들거나 선택하고 **AdMob API**를 활성화합니다.
2. OAuth 동의 화면을 구성합니다. 테스트 상태라면 자신의 Google 계정을 테스트 사용자에 추가합니다.
3. **API 및 서비스 > 사용자 인증 정보 > 사용자 인증 정보 만들기 > OAuth 클라이언트 ID**에서 `데스크톱 앱`을 선택합니다.
4. JSON을 내려받아 `.data/oauth-client.json`으로 저장합니다.
5. 아래 명령을 실행하고 출력된 주소를 브라우저에서 열어 AdMob 계정으로 승인합니다.

```bash
pnpm auth
```

성공하면 refresh token이 `.data/oauth-token.json`에 저장됩니다. `.data`, `.env`, `config.json`은 Git에서 제외되며 공개 저장소에 올리면 안 됩니다.

> 장기간 자동 실행할 때 OAuth 동의 화면이 `테스트` 상태이면 refresh token이 만료될 수 있습니다. 개인용이어도 자동화가 안정적으로 유지되도록 앱 게시 상태와 Google OAuth 정책을 확인하세요.

## 3. 실행

메시지 모양만 확인:

```bash
pnpm demo
```

실제 전날 수익을 한 번 조회해 전송:

```bash
pnpm once
```

이미 보낸 날짜를 의도적으로 다시 보내려면:

```bash
pnpm once -- --force
```

기본 `reportType`은 `mediation`이며 AdMob 네트워크와 미디에이션 실적을 집계합니다. AdMob Network 보고서만 사용하려면 `config.json`에서 `reportType`을 `network`로 바꿉니다.

## 4. 매일 자동 실행

> 현재 운영은 Cloudflare Worker Cron Trigger가 맡는다. 배포·비밀값·로컬로 되돌리는 방법은 [docs/CLOUDFLARE_WORKER.md](docs/CLOUDFLARE_WORKER.md)를 본다. 아래는 로컬에서 직접 돌릴 때의 방법이다.

AdMob 통계는 반영에 몇 시간이 걸릴 수 있으므로 아침 9시 이후 실행을 권장합니다. `crontab -e`에 다음 형태로 등록하세요. `pnpm`과 저장소 경로는 `command -v pnpm`, `pwd`로 확인한 실제 절대 경로로 바꿔야 합니다.

```cron
10 9 * * * cd /absolute/path/to/admob-revenue-ping && /absolute/path/to/pnpm once >> .data/cron.log 2>&1
```

cron의 시간대는 실행 서버 설정을 따르지만, 조회 대상 날짜는 AdMob 계정 시간대를 기준으로 자동 계산합니다.

## 설정

```json
{
  "publisherId": "pub-1234567890123456",
  "reportType": "mediation",
  "oauthClientFile": ".data/oauth-client.json",
  "oauthTokenFile": ".data/oauth-token.json",
  "stateFile": ".data/state.json",
  "discordWebhookEnv": "DISCORD_WEBHOOK_URL",
  "cumulativeStartDate": "2018-01-01",
  "payoutTarget": 100
}
```

다른 설정 파일은 환경 변수로 지정할 수 있습니다.

```bash
ADMOB_REVENUE_PING_CONFIG=/absolute/path/to/config.json pnpm once
```

## 검증

```bash
pnpm check
```

## 주의사항

- 일일·누적 알림 금액은 `ESTIMATED_EARNINGS`이며 실제 지급 잔액이 아닙니다. 무효 활동 조정 등으로 월말 확정액과 달라질 수 있습니다.
- OAuth 토큰, 클라이언트 JSON, Discord 웹훅을 커밋하지 마세요.
- AdMob API 응답에 앱 행이 없으면 수익과 노출수 0으로 알립니다.

## License

MIT
