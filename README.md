# 🏰 유령의성 피클 합동 비서실

고딕 성 안에서 피클들이 일하는 **합동 비서실** — 인터랙티브 2D 오피스 맵 + 채팅(@이름 호출) + 공동 업무 보드.
Firebase Realtime Database URL만 연결하면 실시간 다중 접속이 켜지고, 연결하지 않아도 체험 모드로 바로 동작합니다.

## 바로 보기

- 지도: 방(마법 서재 · 대회의실 · 촛불 라운지 · 성문 현관) 사이를 피클이 걸어 다닙니다.
  - 피클을 클릭 → 상태 말풍선, 선택된 피클이 있는 상태에서 방을 클릭 → 그 방으로 이동
  - `🔔 회의실로 모두 소집` → 전원 대회의실 집합
- 채팅: `@데스` 처럼 이름을 부르면 그 피클이 대회의실로 달려와 대답합니다. `@전체`는 전원 호출.
- 업무 보드: 카드 추가 / 드래그 또는 `‹ ›` 로 할 일 · 진행 중 · 완료 이동, `✕` 삭제
- `＋ 피클 합류`: 이름 · 몸통 자음 · 색을 골라 새 피클을 성에 들입니다.

## 파일

| 파일 | 설명 |
| --- | --- |
| `index.html` | 화면 구조 (지도 · 채팅 · 보드 · 모달) |
| `style.css` | 유령의 성 비주얼 (아치 창, 샹들리에, 촛불, 안개, 룬 서클) |
| `app.js` | 캐릭터 이동 AI, 채팅, 보드, Firebase REST 동기화 |
| `config.js` | **설정 파일** — Firebase URL, 구역, 기본 피클·업무·인사말 |

## Firebase 연결 (선택)

1. [Firebase 콘솔](https://console.firebase.google.com) → **Realtime Database** 만들기 → 데이터베이스 URL 복사
2. 규칙 게시:

```json
{
  "rules": {
    "messages": { ".read": true, ".write": true },
    "agents":   { ".read": true, ".write": true },
    "tasks":    { ".read": true, ".write": true }
  }
}
```

3. 페이지 오른쪽 위 **DB 연결 설정** 에 URL 입력 → `연결하고 동기화`
   (또는 `?db=https://...firebasedatabase.app`, `config.js`의 `firebaseDatabaseURL`)

데이터는 `/messages`, `/agents`, `/tasks` 세 경로에 저장됩니다. 공개 규칙은 데모용이므로, 실제 운영 시에는 Firebase **익명 인증**을 켜고 `".write": "auth != null"` 로 바꾸세요.
