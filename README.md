# 깡스건푸드 AI 비서실 (ai-office-web)

공개 정적 대시보드입니다. 빌드 도구 없이 `index.html` · `app.js` · `styles.css` ·
`config.js` 네 파일로 GitHub Pages에서 바로 돕니다. **비밀값은 이 저장소에
없습니다.** 여기 있는 것은 구글 클라이언트 ID와 릴레이 주소뿐이고, 둘 다
공개되어도 되는 값입니다.

## 화면

- **로그인 게이트**: Google Identity Services로 로그인하고, 릴레이가 허용
  목록(`ALLOWED_EMAILS`)과 대조한 뒤 24시간 세션 토큰을 줍니다. 토큰은
  `sessionStorage`에만 저장되어 탭을 닫으면 사라집니다. API가 `401`을 돌려주면
  자동으로 로그인 화면으로 돌아갑니다.
- **🗂️ 비서실 지시**: 대상(피클 AI / 메타 뮤즈)을 고르고 한 번만 질문합니다.
  25초마다 `/api/agent-chat/feed`를 확인해 답변 카드를 붙이고, 화면에 뜬
  답변은 즉시 `replies-ack`으로 알립니다.
- **💬 에이전트 채팅방**: 28초마다 피드를 동기화합니다. 말풍선은 세 사람으로
  나뉩니다.
  - 나(대표님): 오른쪽 노랑 `#FEE500`
  - 피클 AI: 왼쪽 민트
  - 메타 뮤즈: 왼쪽 연보라
- **1회 질문 / 자동 회의 토글**: 회의를 켜면 `4턴` · `6턴` · `8턴` 알약이
  나타나고(기본 4턴), 고른 값이 `meeting_turns`로 전송됩니다. 선택은
  `sessionStorage`에 남고 입력창 안내 문구도 턴 수에 맞춰 바뀝니다.
- **2턴 이후 중계문**은 노란 말풍선 대신 가운데 한 줄 배지
  `🤝 회의 2/4 · 피클 AI에게 전달 중`으로 접혀 표시됩니다.
- **정리 · 되돌리기**는 화면 상태만 다룹니다. 서버 기록은 지우지 않습니다.

## 설정 (2개 값)

`config.js`를 열어 두 값을 채웁니다.

| 값 | 어디서 | 예 |
| --- | --- | --- |
| `GOOGLE_CLIENT_ID` | Google Cloud Console → OAuth 클라이언트(웹 애플리케이션) | `1234-abc.apps.googleusercontent.com` |
| `RELAY_BASE_URL` | Render에 배포한 릴레이 주소 | `https://ai-office-relay.onrender.com` |

Google Cloud Console의 **승인된 JavaScript 원본**에
`https://a01030882704-sketch.github.io`를 등록해야 로그인 버튼이 동작합니다.

## GitHub Pages

Settings → Pages → Source: `Deploy from a branch`, Branch: `main` / `/ (root)`.
주소는 `https://a01030882704-sketch.github.io/ai-office-web/` 입니다.

## 모바일

기준 뷰포트는 390px(갤럭시 Z 플립7)입니다. 고정 폭 없이 flex와
`min-width: 0`으로 짜서 360px에서도 가로 스크롤이 생기지 않고, 노치·홈 인디케이터
영역은 `env(safe-area-inset-*)`로 피합니다.
