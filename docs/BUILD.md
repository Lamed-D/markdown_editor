# 빌드 안내 (Windows · macOS · Linux)

이 문서는 마크다운 편집기를 **Windows 설치 파일(.exe)** 과 **설치 없이 실행하는 포터블 .exe** 로 만드는 방법을 중심으로 설명합니다. macOS(dmg/zip)와 Linux(AppImage/tar.gz) 빌드는 [3-1. macOS · Linux](#3-1-macos--linux)를 보세요.
빌드 도구는 [electron-builder](https://www.electron.build/)를 사용하며, 설정은 프로젝트 루트의 [`electron-builder.yml`](../electron-builder.yml)에 있습니다.

---

## 1. 준비물

| 항목 | 버전 | 확인 명령 |
| :--- | :--- | :--- |
| Windows 10/11 x64 | — | — |
| Node.js | 22 이상 (권장: 최신 LTS) | `node -v` |
| npm | Node.js에 포함 | `npm -v` |
| 인터넷 연결 | **처음 빌드할 때만** 필요 (Electron 바이너리와 NSIS 도구를 내려받음) | — |

> Python, Visual Studio, Java는 **필요하지 않습니다.** 네이티브 모듈을 쓰지 않습니다.

---

## 2. 가장 쉬운 방법: `build-exe.bat`

프로젝트 폴더에서 **`build-exe.bat`을 더블 클릭**하세요. 다음을 순서대로 실행합니다.

1. `node_modules`가 없으면 `npm install`
2. 타입 검사 (`npm run typecheck`)
3. 테스트 (`npm test`)
4. exe 빌드 (`npm run dist`)
5. 완료되면 `dist` 폴더를 탐색기로 엽니다

중간에 실패하면 창에 `[FAIL]` 메시지가 남으니 아래 **문제 해결**을 참고하세요.

---

## 3. 명령으로 빌드하기

```bash
# 1) 의존성 설치 (처음 한 번)
npm install

# 2) 설치 파일 + 포터블 exe + zip 모두 만들기
npm run dist

# 하나만 만들고 싶을 때
npm run dist:installer   # 설치 파일만
npm run dist:portable    # 포터블 exe만
npm run dist:zip         # zip만 (압축을 풀어서 실행)
npm run dist:dir         # 설치하지 않은 앱 폴더만 (가장 빠름, 동작 확인용)
```

`npm run dist`는 내부적으로 `electron-vite build`(소스 → `out/`)를 실행한 뒤 `electron-builder --win nsis portable zip --x64`를 실행합니다.

### 3-1. macOS · Linux

각 운영체제용 빌드는 **그 운영체제에서** 만듭니다(GitHub Actions의 Release 워크플로가 세 운영체제에서 자동으로 빌드합니다).

```bash
npm install
npm run dist:mac     # Mac에서: Intel(x64) · Apple Silicon(arm64)용 dmg + zip
npm run dist:linux   # Linux에서: x64용 AppImage + tar.gz
```

---

## 4. 결과물 (`dist/`)

| 파일 | 설명 |
| :--- | :--- |
| `MarkdownEditor-Setup-<버전>.exe` | **설치 파일.** 설치 경로를 고를 수 있고, 바탕화면과 시작 메뉴에 바로 가기를 만들며, `.md` / `.markdown` 파일을 이 앱과 연결합니다. 제어판의 "앱 및 기능"에서 제거할 수 있습니다. |
| `MarkdownEditor-Portable-<버전>.exe` | **포터블 exe.** 설치 없이 바로 실행됩니다. USB 등에 넣어 다닐 수 있습니다. 파일 연결은 등록하지 않습니다. |
| `MarkdownEditor-<버전>-win-x64.zip` | **zip 압축본.** 원하는 폴더에 압축을 풀고 `MarkdownEditor.exe`를 실행합니다. 설치가 필요 없고, 포터블 exe와 달리 실행할 때마다 임시 폴더에 풀지 않아 시작이 빠릅니다. 파일 연결은 등록하지 않습니다. |
| `MarkdownEditor-<버전>-mac-x64.dmg` / `-mac-arm64.dmg` (+ `.zip`) | **macOS** (Intel / Apple Silicon). `npm run dist:mac`로 Mac에서 만듭니다. `.md` 파일을 이 앱으로 열 수 있게 등록합니다(Finder에서 **정보 가져오기 → 다음으로 열기**로 기본 앱 지정). Apple 개발자 인증서가 없어 임시(ad-hoc) 서명만 한 빌드라, 처음 실행할 때 Finder에서 앱을 **오른쪽 클릭 → 열기**로 엽니다 (또는 **시스템 설정 → 개인정보 보호 및 보안 → 그래도 열기**). 그래도 "손상되었기 때문에 열 수 없습니다"가 나오면 터미널에서 `xattr -cr /Applications/MarkdownEditor.app` 를 한 번 실행한 뒤 다시 엽니다 (인터넷에서 받은 파일 표시를 지우는 명령). |
| `MarkdownEditor-<버전>-linux-x86_64.AppImage` / `-linux-x64.tar.gz` | **Linux**. `npm run dist:linux`로 Linux에서 만듭니다. AppImage는 실행 권한을 주고(`chmod +x`) 바로 실행합니다. |
| `win-unpacked\MarkdownEditor.exe` | 압축하지 않은 앱 폴더. 빌드 결과를 빠르게 확인할 때 씁니다. |
| `*.blockmap`, `builder-debug.yml` 등 | 빌드 부산물. 배포할 필요 없습니다. |

- `dist/`와 exe 파일은 Git에 올리지 않습니다(`.gitignore`). 배포는 GitHub **Releases**로 합니다.
- **자동 릴리스**: `package.json`의 버전과 `CHANGELOG.md`의 `## [x.y.z]` 항목을 맞춘 뒤 태그를 올리면, `.github/workflows/release.yml`이 Windows·macOS·Linux에서 각각 빌드해 Releases에 모두 첨부합니다 (Windows: 설치 파일·포터블 exe·zip, macOS: Intel·Apple Silicon dmg·zip, Linux: AppImage·tar.gz). 태그와 `package.json` 버전이 다르면 실패하고, 릴리스 노트는 CHANGELOG의 해당 버전 항목입니다.
- **CI**: `.github/workflows/ci.yml`이 `main` 푸시와 PR마다 Ubuntu·Windows·macOS 세 곳에서 타입 검사·테스트·빌드를 돌립니다.

  ```bat
  git tag -a v0.1.3 -m "v0.1.3"
  git push origin main v0.1.3
  ```

  이미 있는 태그를 다시 빌드하려면 GitHub의 **Actions → Release → Run workflow**에서 태그 이름을 입력합니다.
- 버전은 `package.json`의 `"version"`에서 가져옵니다. 버전을 올리려면 그 값을 바꾸고 다시 빌드하세요.
- 설정 파일(`conf.user.json`), 최근 파일 목록, 사용자 테마는 **설치 방식과 관계없이** `%APPDATA%\markdown-editor\`에 저장됩니다(macOS: `~/Library/Application Support/markdown-editor/`, Linux: `~/.config/markdown-editor/`). 앱을 제거해도 이 폴더는 지워지지 않습니다.

---

## 5. 빌드에 들어가는 것

```text
app.asar
 ├─ out/main/       Electron 메인 프로세스 (메뉴, 파일 IPC)
 ├─ out/preload/    contextBridge API
 └─ out/renderer/   편집기 UI 번들 (CodeMirror, mermaid 포함)
     └─ vendor/     MathJax 4 + NewCM 폰트 + mhchem 확장 (오프라인 수식 렌더링)
resources/
 ├─ icon.png
 └─ docs-bundle/    CHANGELOG.md, docs/*.md (도움말 메뉴에서 열림)
```

- 렌더러 라이브러리는 Vite가 번들에 포함하므로 `node_modules`는 exe에 들어가지 않습니다. 그래서 `package.json`의 라이브러리가 모두 `devDependencies`에 있습니다.
- MathJax는 `electron.vite.config.ts`의 `mathjaxVendorPlugin`이 `out/renderer/vendor/`로 복사합니다. 이 폴더가 없으면 `\boldsymbol`, `\ce` 같은 수식이 동작하지 않습니다.

---

## 6. 아이콘 바꾸기

앱 아이콘은 `build/icon.ico`(Windows)와 `build/icon.png`(창 아이콘)입니다.

- 기본 아이콘은 `node build/make-icon.mjs`(또는 `npm run icon`)로 다시 만들 수 있습니다.
- 직접 만든 아이콘을 쓰려면 같은 이름으로 덮어쓰세요. `.ico`에는 16·32·48·256px 크기가 들어 있어야 합니다.

---

## 7. 코드 서명 (선택)

서명하지 않은 exe를 처음 실행하면 Windows SmartScreen이 **"Windows의 PC 보호"** 경고를 띄웁니다. 개인용이라면 **추가 정보 → 실행**을 누르면 됩니다.

배포용으로 경고를 없애려면 코드 서명 인증서(OV/EV)가 필요합니다. 인증서가 있다면 빌드 전에 환경 변수를 설정하세요.

```powershell
$env:CSC_LINK = "C:\path\to\certificate.pfx"
$env:CSC_KEY_PASSWORD = "인증서 비밀번호"
npm run dist
```

---

## 8. 문제 해결

| 증상 | 해결 |
| :--- | :--- |
| `npm install` 중 Electron 다운로드 실패 | 네트워크와 프록시를 확인하세요. 회사망이라면 `set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`을 설정한 뒤 다시 시도하세요. |
| electron-builder가 `nsis` 또는 `winCodeSign` 다운로드에 실패 | 처음 빌드할 때 `%LOCALAPPDATA%\electron-builder\Cache`에 도구를 내려받습니다. 이 폴더를 지우고 다시 시도하세요. |
| `Cannot create symbolic link` 오류 | winCodeSign 압축을 풀다가 심볼릭 링크 권한이 없어서 나는 오류입니다. **Windows 설정 → 개발자용 → 개발자 모드**를 켜거나, 관리자 권한 터미널에서 한 번 빌드하세요. |
| 백신이 exe를 삭제하거나 격리함 | 서명하지 않은 새 exe는 오탐될 수 있습니다. `dist` 폴더를 검사 예외에 추가하거나 코드 서명을 사용하세요. |
| 빌드한 앱에서 수식이 코드로만 보임 | `out/renderer/vendor/mathjax`가 있는지 확인하세요. 없으면 `npm install` 후 다시 빌드하세요. |
| 앱이 실행되지 않고 바로 종료됨 | 이미 실행 중인 창이 있으면 새 창을 띄우지 않고 그 창으로 파일을 보냅니다(단일 인스턴스). 작업 표시줄을 확인하세요. |
| `.md` 파일을 더블 클릭해도 열리지 않음 | 포터블 exe는 파일 연결을 등록하지 않습니다. 설치 파일을 쓰거나, `.md` 파일 우클릭 → **연결 프로그램 → 다른 앱 선택**에서 지정하세요. |

---

## 9. 명령줄에서 파일 열기

```powershell
& "$env:LOCALAPPDATA\Programs\MarkdownEditor\MarkdownEditor.exe" "C:\notes\README.md"
```

앱이 이미 실행 중이면 그 창에 새 탭으로 열립니다.
