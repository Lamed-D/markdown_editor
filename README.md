# Markdown Editor

**실시간 렌더링 마크다운 뷰어 · 에디터** (Windows · macOS · Linux 데스크톱 앱)입니다.  
에디터 코어(`src/core/editor/`)와 마크다운 파서·직렬화기(`src/core/markdown/`)를 외부 에디터 프레임워크(`prosemirror-*`, `markdown-it`) 없이 **직접 구현**하고, **CodeMirror 6**, **MathJax 4**, **Electron**과 결합해 고도화했습니다.

---

## 주요 기능

- **자체 구현 편집 코어 & 마크다운 엔진 (`src/core/`)**
  - 불변 문서 트리(`DocNode`), 선택(`TextSelection`/`NodeSelection`), 가역 트랜잭션(`Transaction`/`Step`), 실행 취소/다시 실행(`History`), `DecorationSet`, `InputRule`, 표 엔진(`tables.ts`)을 직접 구현했습니다.
  - CommonMark + GFM + 확장 문법을 지원하는 제로 의존성 파서 및 직렬화기를 내장했습니다. **저장할 때 원문을 보존합니다**: 고치지 않은 블록은 열 때의 글자 그대로(`*` 글머리표, 참조 링크, 빈 줄, 단일 줄바꿈 포함) 저장되고, 편집한 블록만 표준 표기로 다시 씁니다.
  - 마크다운 스마트 복사/붙여넣기(`clipboardTextParser` / `clipboardTextSerializer`)와 Setext 제목(`===`, `---`)을 지원합니다.
- **실시간 인라인 마커 표시/숨김 (`markerRevealPlugin`)**
  - 커서가 서식 밖에 있을 때는 `**`, `*`, `<u>`, `` ` ``, `~~`, `==`, `^`, `~`, `[텍스트](URL)`, `# ` 같은 마크다운 기호를 숨겨 깔끔한 문서 화면을 유지합니다.
  - 커서가 서식 내부나 경계에 들어가면 해당 문법 기호를 즉시 표시해 원문 문법을 바로 확인·수정할 수 있습니다.
  - 제목 줄 맨 앞 `Backspace`로 본문 강등, `Shift+Backspace`로 커서 위치 인라인 서식 해제, `Ctrl+\`로 선택 서식 일괄 지우기를 지원합니다.
- **한글 / CJK IME 조합 안전 처리 (`imeGuardPlugin` + `EditorView`)**
  - `compositionstart` ~ `compositionend` 구간 및 `keyCode === 229` 이벤트를 추적해 조합 중 데코레이션 DOM 변경과 키 가로채기를 차단하며, 조합 완료 후 최소 차분(minimal diff) 패치로 인라인 서식을 보존합니다.
- **풍부한 마크다운 & 확장 블록 지원**
  - **기본·GFM**: ATX/Setext 제목(`h1`~`h6`), 인용구, 목록/작업 목록(클릭 토글), 수평선, 표(정렬 + 플로팅 행/열 도구 모음), 링크/자동 URL/내부 제목 앵커 점프
  - **확장 문법**: YAML 말머리(`---`), 실시간 목차(`[toc]`), 각주(`[^id]`, `[^id]:`), GitHub 스타일 알림 블록(`> [!NOTE]`~`[!CAUTION]`), 밑줄(`<u>`), 위/아래 첨자(`^sup^`/`~sub~`), 이모지 단축 입력(`:smile:` 등)
  - **코드 & 수식 & 이미지**: CodeMirror 6 코드 블록(줄 번호, ```` ```python {2,4-6} showLineNumbers=10 ```` 줄 강조·시작 번호 옵션), MathJax 4 인라인/블록 SVG 수식 및 플로팅 프리뷰, 이미지 파일 찾아보기·드래그&드롭 삽입
- **사이드바 · 다중 탭 · 찾기/바꾸기 · 보기 모드**
  - **사이드바 (`Ctrl+Shift+L`)**: 폴더/파일 트리 탐색, 실시간 문서 개요(Outline), 폴더 전체/현재 문서 검색, 새 파일/새 폴더/이름 바꾸기/복제/휴지통으로 삭제, **끌어서 다른 폴더로 이동**, 외부 변경 자동 반영
  - **다중 탭 (`Ctrl+T` / `Ctrl+W`) & 초안 복구**: 여러 문서 탭 전환 및 미저장 임시 저장 초안 복구 배너
  - **버전 기록 (`파일 → 버전 기록`)**: 저장할 때마다 이전 버전을 보관(문서마다 최근 20개, 설정에서 변경)하고, 현재 내용과의 차이를 보며 되돌릴 수 있습니다. 되돌리기도 실행 취소가 됩니다.
  - **찾기 및 바꾸기 (`Ctrl+F` / `Ctrl+H`)**: 대소문자, 단어 단위, 정규식 검색 및 일괄 치환
  - **보기 모드 & 테마**: 소스 코드 모드(`Ctrl+/`), 포커스 모드(`F8`), 타자기 모드(`F9`), 읽기 전용 모드, 항상 위에, 전체 화면(`F11`), 상태 표시줄/도구 모음 표시, 기본 테마 5종(`기본`, `세피아`, `다크`, `픽실`, `화이티`) + **사용자 테마 폴더**(`테마 → 테마 폴더 열기`)
  - **내보내기 & 인쇄**: **Pandoc 없이 Word에서 편집 가능한 .docx**(Word 제목 스타일·번호 매기기·표·각주·목차·체크박스, 코드 색상 유지), PDF(A3~A5·B4/B5·Letter 등 용지와 사용자 지정 크기, 가로/세로, 여백, 배율, 머리글·바닥글 쪽 번호, 어두운 테마에서도 밝은 문서), 코드 색상과 목차·각주 링크를 살린 독립 HTML(로컬 이미지·글꼴 내장), Pandoc(EPUB/LaTeX/RTF/ODT/MediaWiki), 형식별 옵션 창과 이전 설정으로 내보내기, 진행 표시줄(단계·취소, 끝나면 열기/폴더에서 보기), 인쇄(`Ctrl+Shift+P`)
- **풍부한 메뉴 구성**
  - **파일**: 최근 파일 열기/목록 지우기, 닫은 파일 다시 열기(`Ctrl+Shift+T`), 모두 저장, 자동 저장, 디스크에서 다시 불러오기, 인코딩 지정하여 다시 열기(UTF-8/UTF-16/EUC-KR/Shift_JIS/GB18030/Big5…), 파일 위치 열기, 복제/이름 바꾸기/이동/속성
  - **편집**: 마크다운·HTML 코드·일반 텍스트로 복사, 일반 텍스트로 붙여넣기(`Ctrl+Shift+V`), 단어/문장/스타일 범위/블록 선택·삭제, 맨 위/선택 영역/맨 아래로 이동, 줄 끝(CRLF/LF), 다음/이전 찾기(`F3`/`Shift+F3`), 이모지 패널
  - **문단·서식**: 작업 상태 전환/완료/미완료, 목록 들여쓰기/내어쓰기, 위/아래에 문단 삽입, 각주 삽입, 표 복사, 주석(`<!-- -->`)
  - **복사·코드·수식 도구**: MS Word로 복사(서식 유지), 테마 스타일 없이 복사, 코드 자동 들여쓰기(선택 영역/전체), MathML로 복사, TeX로 복사
  - **공백 및 줄바꿈**: Unix(LF)/Windows(CRLF) 줄 끝, 저장 시 마지막 줄바꿈, 문단 첫 줄 들여쓰기, 단일 줄바꿈 유지(기본값), `<br/>` 표시
  - **맞춤법 검사**: 사전 언어 선택(예: `ko, en-US`; Windows/Linux, macOS는 OS 검사기 사용)
  - **링크 참조**: URL로 링크 삽입(`Ctrl+Alt+K`), 웹 이미지 삽입(`Ctrl+Alt+I`)
  - **보기**: 개요 팝오버(`Ctrl+Alt+O`)
  - **안전장치**: 저장하지 않은 문서가 있으면 창 닫기/종료 전에 저장 여부를 묻고, 다른 프로그램이 파일을 바꾸면 자동으로 다시 불러오거나(편집 중이 아닐 때) 알림 배너를 표시합니다.
- **오프라인 수식 & 다이어그램**
  - MathJax 4 전체(확장 + NewCM 폰트 + mhchem)를 앱에 포함해 인터넷 없이도 `\boldsymbol`, `\mathbb`, `\cancel`, `\ce{H2O}`, `aligned` 등이 렌더링됩니다. 수식 자동 번호는 문서 순서대로 매겨집니다.
  - mermaid(flowchart, sequence, class, pie, gantt …), 시퀀스·플로우차트 다이어그램을 지원하며 테마를 바꾸면 다이어그램 색도 함께 바뀝니다.
- **한국어 / 영어 UI 및 내장 도움말 가이드**
  - 상단 메뉴(`파일`, `편집`, `문단`, `서식`, `보기`, `테마`, `도움말`)와 도구 모음 전체가 한국어와 영어로 제공됩니다(설정에서 전환, 기본값은 OS 언어).
  - `도움말 → 업데이트 확인`으로 GitHub의 최신 릴리스를 확인합니다(알림과 릴리스 페이지 링크만, 자동 설치 없음). 하루 한 번 자동 확인은 설정에서 켤 수 있습니다(기본 꺼짐).
  - `도움말` 메뉴 또는 툴바 드롭다운에서 **빠른 시작 가이드**(`F1`), **마크다운 문법 안내**, **단축키 안내**, **표·수식·코드 블록 가이드**, **코드 블록 가이드**를 별도 창으로 바로 열 수 있습니다.

---

## 시작하기

### 요구 사항

- Node.js 22 이상 권장
- npm

### 설치 및 실행

Windows에서는 프로젝트 루트의 [start.bat](./start.bat)을 더블 클릭하거나 터미널에서 실행해 바로 앱을 켤 수 있으며, [verify.bat](./verify.bat)으로 타입 체크·테스트·빌드를 한 번에 검증할 수 있습니다.

```bash
# 1. 의존성 설치
npm install

# 2. Electron 개발 모드 실행 (또는 start.bat 실행)
npm run dev
```

### 검증 및 빌드

```bash
# TypeScript 타입 체크
npm run typecheck

# Vitest 단위/통합 테스트 실행 (커버리지: npm run test:coverage → coverage/)
npm test

# ESLint 검사, Prettier 형식 검사 (자동 정리: npm run format)
npm run lint
npm run format:check

# 프로덕션 빌드 (out/)
npm run build
```

### Windows exe 만들기

**`build-exe.bat`을 더블 클릭**하면 의존성 설치 → 타입 검사 → 테스트 → exe 빌드까지 한 번에 진행하고 `dist` 폴더를 열어 줍니다.

```bash
npm run dist            # 설치 파일 + 포터블 exe + zip
npm run dist:installer  # 설치 파일만  → dist/MarkdownEditor-Setup-<버전>.exe
npm run dist:portable   # 포터블만     → dist/MarkdownEditor-Portable-<버전>.exe
npm run dist:zip        # zip만 (압축 풀고 실행) → dist/MarkdownEditor-<버전>-win-x64.zip
npm run dist:dir        # 설치하지 않은 폴더만 (빠른 확인용) → dist/win-unpacked/
```

- 설치 파일은 바탕화면/시작 메뉴 바로 가기를 만들고 `.md` / `.markdown` 파일을 이 앱과 연결합니다.
- 이미 실행 중일 때 다른 `.md` 파일을 열면 같은 창에 새 탭으로 열립니다.
- 처음 빌드할 때만 인터넷이 필요합니다(Electron·NSIS 도구 다운로드).
- 자세한 내용, 코드 서명, 문제 해결은 **[docs/BUILD.md](./docs/BUILD.md)** 를 참고하세요.

---

## 주요 단축키

| 기능 | 단축키 (Windows / Linux) |
| :--- | :--- |
| 새 창 / 새 탭 / 탭 닫기 / 창 닫기 | `Ctrl+N` / `Ctrl+T` / `Ctrl+W` / `Ctrl+Shift+W` |
| 열기 / 폴더 열기 / 빠른 열기 / 닫은 파일 다시 열기 | `Ctrl+O` / `Ctrl+Shift+O` / `Ctrl+P` / `Ctrl+Shift+T` |
| 저장 / 다른 이름으로 저장 / 인쇄 / 환경설정 | `Ctrl+S` / `Ctrl+Shift+S` / `Ctrl+Shift+P` / `Ctrl+,` |
| 마크다운으로 복사 / 일반 텍스트로 붙여넣기 | `Ctrl+Shift+C` / `Ctrl+Shift+V` |
| 스타일 범위 / 단어 / 줄·문장 선택, 단어 삭제 | `Ctrl+E` / `Ctrl+D` / `Ctrl+L`, `Ctrl+Shift+D` |
| 선택 영역으로 이동 | `Ctrl+J` |
| 찾기 / 다음·이전 찾기 / 바꾸기 | `Ctrl+F` / `F3`, `Shift+F3` / `Ctrl+H` |
| 사이드바 / 개요 / 문서 목록 / 파일 트리 / 검색 | `Ctrl+Shift+L` / `Ctrl+Shift+1` / `Ctrl+Shift+2` / `Ctrl+Shift+3` / `Ctrl+Shift+F` |
| 소스 코드 모드 / 포커스 / 타자기 / 전체 화면 | `Ctrl+/` / `F8` / `F9` / `F11` |
| 열린 문서 간 전환 | `Ctrl+Tab` / `Ctrl+Shift+Tab` |
| 본문 / 제목 1~6 / 수준 증감 | `Ctrl+0` / `Ctrl+1`~`6` / `Ctrl+=`, `Ctrl+-` |
| 표 삽입 / 코드 펜스 / 수식 블록 / 인용 | `Ctrl+Alt+T` / `Ctrl+Shift+K` / `Ctrl+Shift+M` / `Ctrl+Shift+Q` |
| 순서 있는 / 없는 / 작업 목록, 들여쓰기 / 내어쓰기 | `Ctrl+Shift+[` / `Ctrl+Shift+]` / `Ctrl+Shift+X`, `Ctrl+]` / `Ctrl+[` |
| 굵게 / 기울임 / 밑줄 / 코드 / 인라인 수식 | `Ctrl+B` / `Ctrl+I` / `Ctrl+U` / `` Ctrl+Shift+` `` / `Ctrl+Shift+E` |
| 취소선 / 강조 / 링크 / 이미지 / 서식 지우기 | `Alt+Shift+5` / `Ctrl+Shift+H` / `Ctrl+K` / `Ctrl+Shift+I` / `Ctrl+\` |

### 단축키 바꾸기

**도움말 → 단축키 설정...**(또는 `환경설정 → 단축키`)에서 메뉴의 모든 명령(약 170개)의 단축키를 바꿀 수 있습니다.

- 단축키 칸을 클릭하고 원하는 키 조합을 누르면 지정됩니다. `Esc` 취소, `Backspace` 단축키 없애기, `↺` 기본값으로.
- 메뉴 이름이나 키로 검색하고, "변경한 항목만" 볼 수 있습니다. 같은 키가 두 곳에 지정되면 빨간색으로 경고합니다.
- 한글 입력 상태에서도 키 위치 기준으로 인식합니다(예: 한글 자판에서 `Ctrl+ㅠ` → `Ctrl+B`).
- 기본 단축키를 다른 명령으로 옮기면 예전 키는 더 이상 동작하지 않습니다.
- 설정은 `%APPDATA%\markdown-editor\conf.user.json`의 `keyBinding`에 `{"메뉴 라벨": "Ctrl+Shift+B"}` 형식으로 저장되며 직접 편집할 수도 있습니다(`""`은 단축키 없음).

---

## 프로젝트 구조

```text
markdown_editor/
├── src/
│   ├── core/                        # 자체 구현 편집 코어 & Markdown 파서/직렬화기
│   │   ├── editor/                  # model, selection, transaction, decoration, state, commands, tables, view
│   │   └── markdown/                # parser, serializer
│   ├── main/                        # Electron 메인 프로세스: 수명 주기(index.ts), 메뉴, 창, ipc/ 영역별 핸들러
│   ├── preload/index.ts             # contextBridge IPC API
│   ├── shared/                      # 도움말 가이드, 설정 스키마, 인코딩 감지(textEncoding.ts)
│   └── renderer/
│       ├── index.html               # 사이드바·다중 탭·찾기 패널·상태바 레이아웃
│       ├── App.ts                   # 앱 조립 (시작 순서)
│       ├── app/                     # 탭·사이드바·찾기·소스 모드·설정·초안 복구 등 기능 모듈
│       ├── styles/                  # 테마 변수, 에디터·마커·콜아웃·팝오버 CSS
│       └── editor/
│           ├── schema.ts            # 문서 스키마 (기본 + 확장 블록/마크)
│           ├── createEditor.ts      # 에디터 조립, 단축키, 스마트 복사/붙여넣기, 보기 모드
│           ├── markdown/            # 자체 파서·직렬화기 진입점
│           ├── math/                # MathJax 4 SVG 렌더링 엔진
│           ├── nodeviews/           # CodeMirror 6, 표, 이미지, 수식, 목차, YAML 말머리
│           └── plugins/             # IME 가드, 마커 표시/숨김, 찾기/바꾸기, 입력 규칙
├── build/                           # 앱 아이콘(icon.ico/png)과 아이콘 생성 스크립트
├── docs/
│   └── BUILD.md                     # Windows exe 빌드 안내
├── tests/                           # Vitest 자동화 테스트 스위트
├── electron-builder.yml             # exe(NSIS 설치 파일 + 포터블) 패키징 설정
├── build-exe.bat                    # 더블 클릭으로 exe 빌드
├── ARCHITECTURE.md                  # 내부 엔진 설계 문서
├── CONTRIBUTING.md                  # 오픈소스 기여 가이드
├── CHANGELOG.md                     # 버전별 변경 이력
├── LICENSE
└── THIRD_PARTY_NOTICES.md
```

---

## 오픈소스 기여 & 라이선스

- 기여 방법과 코드 작성 원칙은 [CONTRIBUTING.md](./CONTRIBUTING.md)와 [ARCHITECTURE.md](./ARCHITECTURE.md)를 참고해 주세요.
- 이 프로젝트의 소스 코드는 [MIT License](./LICENSE)에 따라 배포됩니다.
- 사용된 외부 오픈소스 패키지(CodeMirror 6, MathJax 4, Electron 등)의 라이선스 고지 사항은 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)를 참고하세요.
- 본 프로젝트는 독자적으로 구현된 오픈소스 프로젝트이며, 타사 제품의 바이너리나 독점 리소스를 포함하지 않습니다.
