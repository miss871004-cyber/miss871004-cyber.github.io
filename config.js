/* ────────────────────────────────────────────────────────────
   유령의성 피클 합동 비서실 · 설정 파일
   ────────────────────────────────────────────────────────────
   1) Firebase Realtime Database를 연결하려면 아래
      firebaseDatabaseURL 에 데이터베이스 URL을 넣거나
      (비워 두면 화면의 ‘DB 연결 설정’ 모달에서 입력),
      주소 뒤에 ?db=https://....firebasedatabase.app 로 넘겨도 됩니다.
   2) 저장 경로는 /messages, /agents, /tasks 세 갈래입니다.
   ──────────────────────────────────────────────────────────── */
window.PICKLE_CONFIG = {
  /* 기본 Realtime Database — 비워 두면 체험 모드 */
  firebaseDatabaseURL: "https://haunted-pickle-office-default-rtdb.firebaseio.com",

  /* 실시간 동기화 주기 (ms). REST 폴링이라 1000~2000 사이를 권장 */
  syncIntervalMs: 1500,

  /* 비서실 주인 */
  user: { id: "owner", name: "구명회" },

  /* 구역 — x, y 는 지도 안에서 캐릭터가 서는 중심 위치(%), slots 는 서는 자리들 */
  zones: [
    { id: "library", name: "마법 서재", sub: "작업실", x: 17, y: 85,
      slots: [[7.5, 84], [17, 88.5], [26, 84]],
      activities: ["서고 정리 중", "고서를 뒤적이는 중", "양피지에 기록 중"] },
    { id: "hall", name: "대회의실", sub: "원탁 회의", x: 50, y: 85,
      slots: [[40, 84], [50, 88.5], [60, 84], [50, 80]],
      activities: ["회의 안건 준비 중", "자료를 펼쳐 보는 중", "보고를 기다리는 중"] },
    { id: "lounge", name: "촛불 라운지", sub: "휴게실", x: 83, y: 85,
      slots: [[75.5, 84], [83, 88.5], [90.5, 84]],
      activities: ["촛불을 손보는 중", "따뜻한 차를 우리는 중", "창밖 달을 보는 중"] }
  ],

  /* 기본 피클 — 처음 열었을 때 성에 있는 식구들 */
  defaultAgents: [
    { id: "death",   name: "데스",  glyph: "ㄷ", color: "#f6c945", role: "구명회 님의 개인 비서", zone: "hall",
      status: "오늘의 보고를 정리하는 중" },
    { id: "luna",    name: "루나",  glyph: "ㄹ", color: "#a99bff", role: "기록 담당", zone: "library",
      status: "서고 목록을 정리하는 중" },
    { id: "moru",    name: "모루",  glyph: "ㅁ", color: "#78e0c8", role: "업무 담당", zone: "hall",
      status: "회의 안건을 준비하는 중" },
    { id: "byeol",   name: "별이",  glyph: "ㅂ", color: "#ff9ecd", role: "손님맞이", zone: "lounge",
      status: "촛불을 하나씩 켜는 중" },
    { id: "chorong", name: "초롱",  glyph: "ㅊ", color: "#9ad8ff", role: "조사 담당", zone: "library",
      status: "옛 장부를 대조하는 중" },
    { id: "tokki",   name: "토끼",  glyph: "ㅌ", color: "#ffb37a", role: "심부름 담당", zone: "lounge",
      status: "성 안을 뛰어다니는 중" }
  ],

  /* 보드 기본 업무 */
  defaultTasks: [
    { id: "t1", title: "지난주 회의록 정리", status: "doing", assignee: "luna",   ts: 0 },
    { id: "t2", title: "성의 촛불 재고 확인", status: "todo",  assignee: "byeol",  ts: 0 },
    { id: "t3", title: "새로 온 편지 분류",   status: "todo",  assignee: "death",  ts: 0 },
    { id: "t4", title: "성문 열쇠 점검",       status: "done",  assignee: "moru",   ts: 0 }
  ],

  /* 처음 열었을 때의 인사 */
  welcome: [
    { fromId: "death", text: "비서실에 오신 것을 환영합니다, 주인님. 성의 촛불은 모두 켜 두었습니다." },
    { fromId: "luna",  text: "서재 정리를 마쳤습니다. 필요한 자료가 있으면 @루나 로 불러 주세요." }
  ],

  /* @이름 으로 불렸을 때의 대답 */
  replies: [
    "부르셨습니까, 주인님. 무엇을 도와드릴까요?",
    "네, 여기 있습니다. 바로 확인해 보겠습니다.",
    "말씀하신 건 제가 맡아 두겠습니다.",
    "기록해 두었습니다. 더 지시하실 일이 있으면 불러 주세요.",
    "성 안은 제게 맡기시면 됩니다."
  ]
};
