# 아키텍처 개요 (Architecture)

이 프로젝트는 **실시간 렌더링 마크다운 뷰어 · 에디터**(데스크톱 앱)로, 외부 에디터 프레임워크(`prosemirror-*`, `markdown-it`) 의존성을 제거하고 **자체 구현 코어 엔진(`src/core/`)** 위에 **CodeMirror 6**, **MathJax 4**, **Electron**을 결합한 구조입니다.

---

## 1. 계층 구조

```text
src/
├── core/                         # 자체 구현 제로 의존성 코어 엔진
│   ├── editor/                   # 불변 문서 트리·선택·트랜잭션·플러그인·뷰 엔진
│   │   ├── model.ts              # Schema, NodeType, MarkType, Mark, Fragment, DocNode, ResolvedPos
│   │   ├── selection.ts          # StepMap, Mapping, Selection, TextSelection, NodeSelection
│   │   ├── transaction.ts        # 가역 Step(Replace/AddMark/RemoveMark/SetNodeMarkup) & Transaction
│   │   ├── decoration.ts         # Decoration(node, inline, widget) & DecorationSet
│   │   ├── state.ts              # EditorState, Plugin, PluginKey
│   │   ├── commands.ts           # keymap, history(undo/redo), list commands, InputRule 엔진
│   │   ├── tables.ts             # GFM 표 노드·셀 이동(Tab)·행/열·정렬 명령
│   │   └── view.ts               # EditorView (변경된 블록만 다시 그리는 DOM 재조정, NodeView 수명주기, IME 보호)
│   └── markdown/                 # 자체 구현 마크다운 파서 & 직렬화기
│       ├── parser.ts             # CommonMark + GFM + 확장 블록/인라인 파서
│       └── serializer.ts         # DocNode → Markdown 직렬화기 (의미 보존, 표기 정규화)
├── renderer/
│   ├── editor/
│   │   ├── schema.ts             # 문서 노드/마크 스키마 정의
│   │   ├── createEditor.ts       # 에디터 조립, 단축키, 스마트 복사/붙여넣기, 보기 모드
│   │   ├── markdown/             # 코어 파서/직렬화기 연결부
│   │   ├── math/mathjaxEngine.ts # MathJax 4 SVG 렌더러 & 캐시
│   │   ├── nodeviews/            # CodeMirror 6, MathJax 4, Image, TOC, Front Matter, TableToolbar
│   │   └── plugins/              # imeGuardPlugin, markerRevealPlugin, inputRules, searchPlugin
│   ├── styles/                   # 테마 변수, 에디터·마커·콜아웃 CSS (study.css: 학습 노트 문서 스타일, 맨 끝에 import)
│   ├── App.ts                    # 시작 순서만 담당: 요소 조회, 공유 컨텍스트(ctx) 생성, 모듈 조립·설치
│   ├── app/                      # App 기능 모듈 (createX(ctx) 형태, 서로 ctx로 호출)
│   │   ├── context.ts            # AppContext, 탭 타입, 각 모듈 API 인터페이스
│   │   ├── tabs.ts / drafts.ts   # 탭 열기·닫기·저장·자동 저장 / 초안 복구·닫기 확인
│   │   ├── sidebar.ts            # 파일 목록·트리, 폴더 검색, 폴더 감시 (+ sidebarFooter.ts, outline.ts)
│   │   ├── sourceMode.ts         # 소스 모드 전환과 커서 위치 매핑
│   │   ├── findBar.ts / quickOpen.ts / statusBar.ts / toolbar.ts
│   │   ├── settingsModal.ts / view.ts   # 설정 창 / 테마·보기 상태 적용
│   │   ├── menuActions.ts / keyboard.ts # 메뉴 IPC 동작 / 전역 단축키
│   │   ├── exportHtml.ts         # HTML 내보내기·PDF 인쇄용 HTML 조립 (코드 색상, 앵커, 글꼴 내장)
│   │   ├── exportModel.ts        # 문서 노드 → 내보내기 모델(ExportDoc) + 수식·다이어그램 SVG 측정
│   │   ├── codeTokens.ts         # 화면 없이 코드 구문 색상 계산 (밝은 팔레트)
│   │   ├── exportDialog.ts       # 내보내기 옵션 창 (용지·여백·글꼴, 페이지 미리보기)
│   │   ├── exportProgress.ts     # 내보내기 진행 알림 (단계·진행 막대·취소, 저장 후 열기/폴더)
│   │   └── exportRunner.ts       # 파일 → 내보내기 실행, 이전 설정으로 내보내기
│   ├── historyDialog.ts          # 버전 기록 대화상자 (diff 미리보기, 되돌리기)
├── main/
│   ├── index.ts                  # Electron 메인 프로세스 진입점 (IPC 등록, 앱 수명 주기, 단일 인스턴스)
│   ├── bootstrap.ts              # 가장 먼저 로드: mdlocal 스킴, userData 경로, 로그
│   ├── state.ts                  # 모듈 간 공유 상태 (창, 설정 캐시, 최근 파일 등)
│   ├── security.ts               # IPC 신뢰 경계(handleIpc), 쓰기 허용 경로, 확인 대화상자
│   ├── appSettings.ts            # conf.user.json 읽기/저장/적용, UI 언어, 맞춤법 검사
│   ├── windows.ts                # 창 생성, 작업 표시줄 아이콘, 도움말/정보 창, 닫기 보호
│   ├── menu.ts                   # ko/en 메뉴와 사용자 단축키
│   ├── documents.ts              # 문서 읽기, 디스크 상태, 최근 파일/폴더, 열기 대화상자
│   ├── watchers.ts / themes.ts   # 외부 변경 감지 / 사용자 테마
│   ├── pandoc.ts / mdlocal.ts    # Pandoc 가져오기 / mdlocal: 이미지 프로토콜
│   ├── ipc/                      # 영역별 IPC 핸들러 (files, folders, images, export, edit, app, settings)
│   ├── export/                   # docxBuilder(편집 가능한 Word), pdfExport(숨은 창 인쇄), assets·imageInfo(그림 읽기), progress(진행·취소·작업 표시줄)
│   ├── history.ts                # 저장할 때마다 문서 버전 보관 (<userData>/history, 최근 N개)
│   ├── updateCheck.ts            # GitHub 최신 릴리스 확인 (알림만, 자동 설치 없음)
│   ├── pathPolicy.ts             # 경로 규칙 (폴더 안 여부, 파일 이름, 끌어서 이동 대상)
│   ├── fsSafe.ts                 # 원자적 파일 쓰기, 내용 해시
│   └── log.ts                    # <userData>/logs/main.log 기록
├── preload/index.ts              # contextBridge IPC 브리지 (샌드박스에서 실행)
└── shared/
    ├── docStyle.ts               # 문서 스타일(기본/학습 노트) 결정, 말머리 표지·제목 읽기
    ├── helpGuides.ts             # 내장 도움말 가이드 (ko/en, shared/docs/)
    ├── i18n/                     # UI 문자열 (ko/en)
    ├── settings.ts               # 설정 스키마·병합, 주석 허용 JSON 처리
    ├── textEncoding.ts           # 인코딩 감지·디코딩·인코딩(EUC-KR 등 원본 인코딩 유지)
    ├── htmlSanitize.ts           # 문서 내 HTML 정화(DOMPurify), 링크 주소 필터
    ├── fileView.ts               # 파일 목록/트리 정렬, 문서 확장자 집합
    ├── shortcuts.ts              # 단축키 해석·표시
    ├── lineDiff.ts               # 줄 단위 diff (버전 기록 미리보기)
    └── boundedMap.ts             # 크기 제한 LRU 캐시
```

---

## 2. 핵심 설계 메커니즘

### 2.1 실시간 인라인 마커 표시/숨김 (`markerRevealPlugin`)
- 문법 기호(`**`, `*`, `` ` ``, `~~`, `==`, `^`, `~`, `<u>`, `[](url)`, `# `)는 문서 모델(`DocNode`)을 오염시키지 않고 **일시적 `Decoration.widget`(`.pm-md-meta`)** 으로만 렌더링됩니다.
- `EditorView.posAtDOM()`은 `data-md-widget="true"` 속성을 가진 위젯 DOM 노드를 건너뛰므로, 마커가 보이든 숨겨지든 모델 오프셋과 커서 매핑이 항상 일치합니다.

### 2.2 한글 / CJK IME 조합 보호 (`imeGuardPlugin` + `EditorView`)
1. `compositionstart` 시 `view.composing = true` 설정 및 현재 블록 텍스트 기준선(`composingBaseline`) 기록.
2. 조합 중(`composing === true`)에는 `markerRevealPlugin`이 새 `Decoration.widget`을 삽입/제거하지 않고 `DecorationSet.map()`만 수행하며, `EditorView.updateState()`도 DOM 재렌더링을 보류합니다.
3. `keydown`에서 `event.isComposing || event.keyCode === 229` 이벤트를 가로채지 않습니다.
4. `compositionend` 시 브라우저가 DOM을 실제로 변경한 경우에만 **최소 접두/접미 차분(minimal diff)** 으로 변경된 텍스트 구간만 패치하여 주변 서식 마크(`**한글**` 등)를 손상 없이 유지합니다.

### 2.3 Markdown 왕복(의미 보존) 및 스마트 클립보드
- `src/core/markdown/parser.ts`는 YAML 말머리(`---`), `[toc]`, ATX/Setext 제목, GitHub 콜아웃(`> [!NOTE]`), 각주(`[^id]`, `[^id]:`), GFM 표(정렬 + 이스케이프 `\|`), 태스크 목록, 인라인/블록 수식, `<u>`·`^sup^`·`~sub~`·`==highlight==`를 파싱합니다.
- `createEditor.ts`는 `clipboardTextParser` / `clipboardTextSerializer`를 연결해 마크다운 복사·붙여넣기 시 서식을 보존합니다.
