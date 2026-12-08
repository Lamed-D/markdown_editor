/**
 * @fileoverview UI messages (main area). Keys are `<namespace>.<name>`; `en` must have exactly the keys of `ko`.
 */
import type { Messages } from '../index';

export const ko = {
  'app.title': '마크다운 편집기',
  'app.windowTitle': '{name} - 마크다운 편집기',

  'dialog.ok': '확인',
  'update.title': '업데이트 확인',
  'update.available': '새 버전 {version}이(가) 나왔습니다.',
  'update.current': '지금 쓰는 버전은 {version}입니다. 릴리스 페이지에서 새 버전을 내려받을 수 있습니다.',
  'update.openPage': '릴리스 페이지 열기',
  'update.later': '나중에',
  'update.upToDate': '최신 버전({version})을 쓰고 있습니다.',
  'update.failed': '업데이트 정보를 가져오지 못했습니다.',
  'file.moveIntoSelf': '폴더를 자기 자신이나 그 안의 폴더로 옮길 수 없습니다.',
  'dialog.cancel': '취소',

  'about.title': '마크다운 편집기 정보',
  'about.message': '실시간 렌더링 마크다운 뷰어 · 에디터',
  'about.version': '버전 {version} · Electron {electron} · Chromium {chrome}',
  'about.detail':
    '자체 편집 코어 · Markdown 엔진 · CodeMirror 6 · MathJax 4 · Mermaid · Electron 기반\n\n' +
    '실시간 마커 표시/숨김, 한글 IME 안전 처리, 다이어그램(Mermaid/Sequence/Flowchart),\n' +
    'HTML/임베드 블록, 고급 표 조작, Pandoc 가져오기/내보내기, 빠른 열기(Ctrl+P),\n' +
    '최근 파일, 외부 변경 감지, 인코딩 지정 열기, 자동 저장, 사용자 테마 폴더,\n' +
    'GUI 환경설정(conf.user.json), 맞춤법 검사 및 기본 테마 5종을 지원합니다.',

  'theme.default': '기본 (GitHub)',
  'theme.newsprint': '세피아 (Newsprint)',
  'theme.night': '다크 (Night)',
  'theme.pixyll': '픽실 (Pixyll)',
  'theme.whitey': '화이티 (Whitey)',
  'theme.mint': '민트 (Mint)',
  'theme.lavender': '라벤더 (Lavender)',
  'theme.blossom': '블로섬 (Blossom)',
  'theme.sky': '스카이 (Sky)',
  'theme.dusk': '더스크 (Dusk)',
  'theme.userTheme': '{name} (사용자 테마)',
  'theme.readme':
    '이 폴더에 .css 파일을 넣으면 [테마] 메뉴에 사용자 테마로 표시됩니다.\n' +
    '테마 CSS는 기본 테마 위에 덧붙여 적용됩니다. 편집 영역 루트는 #write 입니다.\n' +
    '예) #write { max-width: 860px; font-family: "Noto Serif KR", serif; }\n' +
    '    :root { --bg-color: #fdf6e3; --text-color: #333; }\n' +
    '파일을 추가한 뒤 [테마 → 테마 목록 새로고침]을 누르세요.',

  'encoding.euckr': '한국어 (EUC-KR / CP949)',
  'encoding.shiftJis': '일본어 (Shift_JIS)',
  'encoding.gb18030': '중국어 간체 (GB18030)',
  'encoding.big5': '중국어 번체 (Big5)',
  'encoding.windows1252': '서유럽 (Windows-1252)',

  'filter.markdown': '마크다운 문서',
  'filter.allFiles': '모든 파일',
  'filter.importable': '가져오기 지원 문서',
  'filter.images': '이미지 파일',
  'filter.png': 'PNG 이미지',
  'filter.svg': 'SVG 벡터 이미지',
  'filter.html': 'HTML 문서',
  'filter.pdf': 'PDF 문서',

  'exportFormat.docx': 'Word 문서',
  'exportFormat.epub': 'EPUB 전자책',
  'exportFormat.latex': 'LaTeX 문서',
  'exportFormat.rtf': 'RTF 문서',
  'exportFormat.odt': 'OpenOffice 문서',
  'exportFormat.mediawiki': 'MediaWiki 문서',

  'file.untitled': '제목 없음',
  'file.defaultName': '문서',
  'file.newDocument': '새 문서',
  'file.copyName': '{stem} 복사본{ext}',
  'file.copyNameN': '{stem} 복사본 {n}{ext}',
  'file.cannotOpenTitle': '파일을 열 수 없음',
  'file.cannotOpen': '파일을 열 수 없습니다: {path}',
  'file.notFound': '{path} 파일을 찾을 수 없습니다.',
  'file.moveToTitle': '다음 위치로 이동',
  'file.saveAsTitle': '다른 이름으로 저장',
  'file.invalidFileName': '파일 이름에 사용할 수 없는 문자가 있습니다.',
  'file.invalidFolderName': '폴더 이름에 사용할 수 없는 문자가 있습니다.',
  'file.invalidName': '이름에 사용할 수 없는 문자가 있습니다.',
  'file.fileExists': '이미 같은 이름의 파일이 있습니다: {name}',
  'file.nameExists': '이미 같은 이름이 있습니다: {name}',
  'file.targetNotFound': '대상을 찾을 수 없습니다.',
  'file.confirmWriteTitle': '저장 위치 확인',
  'file.confirmWrite': '이 위치에 저장할까요?\n{path}',
  'file.confirmWriteDetail': '이 창에서 직접 열거나 고른 적이 없는 파일입니다. 의도한 위치가 맞을 때만 저장하세요.',
  'file.confirmWriteSave': '저장',
  'file.confirmChangeTitle': '위치 확인',
  'file.confirmChange': '이 위치에서 작업을 계속할까요?\n{path}',
  'file.confirmChangeDetail': '이 창에서 연 폴더나 파일 밖의 위치입니다. 의도한 위치가 맞을 때만 계속하세요.',
  'file.confirmChangeContinue': '계속',
  'file.changeCancelled': '작업을 취소했습니다.',
  'export.failedTitle': '내보내기 실패',
  'export.failed': '파일을 내보내지 못했습니다: {path}',
  'settings.confirmCommandTitle': '실행 명령 변경 확인',
  'settings.confirmCommand': '앱이 실행할 외부 프로그램 설정이 바뀝니다. 허용할까요?',
  'settings.confirmCommandAllow': '허용',
  'settings.corruptTitle': '설정 파일을 읽을 수 없음',
  'settings.corrupt': '설정 파일(conf.user.json)에 오류가 있어 기본 설정으로 시작했습니다.',
  'settings.corruptDetail': '원래 파일은 다음 위치에 백업했습니다:\n{path}',
  'file.conflictTitle': '파일이 바뀌었습니다',
  'file.conflict': '"{name}" 파일이 다른 프로그램에서 변경되었습니다. 덮어쓸까요?',
  'file.conflictDetail':
    '덮어쓰면 다른 프로그램에서 바꾼 내용이 사라집니다. 취소한 뒤 파일을 다시 불러오거나 다른 이름으로 저장할 수 있습니다.',
  'file.conflictOverwrite': '덮어쓰기',
  'file.saveFailedTitle': '저장 실패',
  'file.saveFailed': '파일을 저장하지 못했습니다: {path}',

  'help.changelogTitle': '변경 내역',
  'help.buildTitle': 'exe 빌드 안내',

  'pandoc.requiredTitle': 'Pandoc 필요',
  'pandoc.importRequired': '{ext} 가져오기를 위해 Pandoc(>= 2.0)이 필요합니다.',
  'pandoc.exportFailedTitle': 'Pandoc 내보내기 실패',
  'pandoc.exportRequired': '{format} 내보내기를 위해 Pandoc(>= 2.0)이 필요합니다.',
  'pandoc.installHint': 'Pandoc을 설치하거나 환경설정 → 내보내기에서 Pandoc 경로를 지정해 주세요.\n\n오류: {error}',
  'pandoc.unsupportedFormat': '지원하지 않는 내보내기 형식: {format}',

  'image.uploaderNotSet': '환경설정 → 이미지에서 업로더 명령(예: picgo upload)을 먼저 설정하세요.',
  'image.invalidData': '유효하지 않은 이미지 데이터입니다.',
  'image.nothingToUpload': '업로드할 이미지가 없습니다.',
  'image.noUrlInOutput': '업로더 출력에서 URL을 찾지 못했습니다: {output}',
  'image.uploadFailed': '이미지 업로드 실패: {error}',
  'image.webCannotMove': '웹 이미지는 이동할 수 없습니다.',
  'image.notFound': '이미지 파일을 찾을 수 없습니다: {path}',
  'image.moveTitle': '이미지 이동 / 이름 바꾸기',
  'image.saveAsTitle': '다른 이름으로 이미지 저장',
  'image.unreadableData': '이미지 데이터를 읽을 수 없습니다.',
  'image.downloadFailed': '다운로드 실패: HTTP {status}',
  'image.renderFailed': '이미지를 만들 수 없습니다.',

  'unsaved.title': '저장되지 않은 변경 사항',
  'unsaved.messageOne': '"{name}"의 변경 내용을 저장하시겠습니까?',
  'unsaved.messageMany': '저장하지 않은 문서가 {count}개 있습니다. 저장하시겠습니까?',
  'unsaved.detail': '저장하지 않으면 변경 내용이 사라집니다.',
  'unsaved.save': '저장',
  'unsaved.dontSave': '저장 안 함',

  'trash.title': '삭제',
  'trash.confirm': '정말로 "{name}"을(를) 삭제하시겠습니까?',
  'trash.detail': '휴지통에서 복구할 수 있습니다.',
  'trash.delete': '삭제'
} as const;

export const en: Messages<typeof ko> = {
  'app.title': 'Markdown Editor',
  'app.windowTitle': '{name} - Markdown Editor',

  'dialog.ok': 'OK',
  'update.title': 'Check for Updates',
  'update.available': 'Version {version} is available.',
  'update.current': 'You are using version {version}. The new version can be downloaded from the release page.',
  'update.openPage': 'Open Release Page',
  'update.later': 'Later',
  'update.upToDate': 'You are using the latest version ({version}).',
  'update.failed': 'Could not get update information.',
  'file.moveIntoSelf': 'A folder cannot be moved into itself or one of its own folders.',
  'dialog.cancel': 'Cancel',

  'about.title': 'About Markdown Editor',
  'about.message': 'Live-rendering Markdown viewer · editor',
  'about.version': 'Version {version} · Electron {electron} · Chromium {chrome}',
  'about.detail':
    'Built on its own editing core · Markdown engine · CodeMirror 6 · MathJax 4 · Mermaid · Electron\n\n' +
    'Supports live marker show/hide, IME-safe input, diagrams (Mermaid/Sequence/Flowchart),\n' +
    'HTML/embed blocks, advanced table editing, Pandoc import/export, Quick Open (Ctrl+P),\n' +
    'recent files, external change detection, reopen with encoding, auto save, user theme folder,\n' +
    'GUI preferences (conf.user.json), spell checking and 5 built-in themes.',

  'theme.default': 'Default (GitHub)',
  'theme.newsprint': 'Sepia (Newsprint)',
  'theme.night': 'Dark (Night)',
  'theme.pixyll': 'Pixyll',
  'theme.whitey': 'Whitey',
  'theme.mint': 'Mint',
  'theme.lavender': 'Lavender',
  'theme.blossom': 'Blossom',
  'theme.sky': 'Sky',
  'theme.dusk': 'Dusk',
  'theme.userTheme': '{name} (user theme)',
  'theme.readme':
    'Put .css files in this folder and they appear as user themes in the [Themes] menu.\n' +
    'Theme CSS is applied on top of the built-in theme. The editing area root is #write.\n' +
    'e.g. #write { max-width: 860px; font-family: "Georgia", serif; }\n' +
    '     :root { --bg-color: #fdf6e3; --text-color: #333; }\n' +
    'After adding a file, choose [Themes → Refresh Theme List].',

  'encoding.euckr': 'Korean (EUC-KR / CP949)',
  'encoding.shiftJis': 'Japanese (Shift_JIS)',
  'encoding.gb18030': 'Chinese Simplified (GB18030)',
  'encoding.big5': 'Chinese Traditional (Big5)',
  'encoding.windows1252': 'Western European (Windows-1252)',

  'filter.markdown': 'Markdown Documents',
  'filter.allFiles': 'All Files',
  'filter.importable': 'Importable Documents',
  'filter.images': 'Image Files',
  'filter.png': 'PNG Image',
  'filter.svg': 'SVG Vector Image',
  'filter.html': 'HTML Document',
  'filter.pdf': 'PDF Document',

  'exportFormat.docx': 'Word Document',
  'exportFormat.epub': 'EPUB e-book',
  'exportFormat.latex': 'LaTeX Document',
  'exportFormat.rtf': 'RTF Document',
  'exportFormat.odt': 'OpenOffice Document',
  'exportFormat.mediawiki': 'MediaWiki Document',

  'file.untitled': 'Untitled',
  'file.defaultName': 'document',
  'file.newDocument': 'New Document',
  'file.copyName': '{stem} copy{ext}',
  'file.copyNameN': '{stem} copy {n}{ext}',
  'file.cannotOpenTitle': 'Cannot Open File',
  'file.cannotOpen': 'Cannot open file: {path}',
  'file.notFound': 'Cannot find {path}.',
  'file.moveToTitle': 'Move To',
  'file.saveAsTitle': 'Save As',
  'file.invalidFileName': 'The file name contains characters that are not allowed.',
  'file.invalidFolderName': 'The folder name contains characters that are not allowed.',
  'file.invalidName': 'The name contains characters that are not allowed.',
  'file.fileExists': 'A file with the same name already exists: {name}',
  'file.nameExists': 'An item with the same name already exists: {name}',
  'file.targetNotFound': 'The item could not be found.',
  'file.confirmWriteTitle': 'Confirm Save Location',
  'file.confirmWrite': 'Save to this location?\n{path}',
  'file.confirmWriteDetail':
    'This window has not opened or chosen this file before. Save only if this is the location you intended.',
  'file.confirmWriteSave': 'Save',
  'file.confirmChangeTitle': 'Confirm Location',
  'file.confirmChange': 'Continue at this location?\n{path}',
  'file.confirmChangeDetail':
    'This location is outside the folders and files opened in this window. Continue only if it is the location you intended.',
  'file.confirmChangeContinue': 'Continue',
  'file.changeCancelled': 'The operation was cancelled.',
  'export.failedTitle': 'Export Failed',
  'export.failed': 'Could not export the file: {path}',
  'settings.confirmCommandTitle': 'Confirm Command Change',
  'settings.confirmCommand': 'A setting that names an external program the app will run is about to change. Allow it?',
  'settings.confirmCommandAllow': 'Allow',
  'settings.corruptTitle': 'Cannot Read Settings File',
  'settings.corrupt': 'The settings file (conf.user.json) has an error, so the app started with default settings.',
  'settings.corruptDetail': 'The original file was backed up to:\n{path}',
  'file.conflictTitle': 'File Changed',
  'file.conflict': '"{name}" was changed by another program. Overwrite it?',
  'file.conflictDetail':
    'Overwriting discards the changes made by the other program. You can cancel, then reload the file or save under another name.',
  'file.conflictOverwrite': 'Overwrite',
  'file.saveFailedTitle': 'Save Failed',
  'file.saveFailed': 'Could not save the file: {path}',

  'help.changelogTitle': 'Change Log',
  'help.buildTitle': 'Building the EXE',

  'pandoc.requiredTitle': 'Pandoc Required',
  'pandoc.importRequired': 'Importing {ext} requires Pandoc (>= 2.0).',
  'pandoc.exportFailedTitle': 'Pandoc Export Failed',
  'pandoc.exportRequired': 'Exporting to {format} requires Pandoc (>= 2.0).',
  'pandoc.installHint': 'Install Pandoc or set its path in Preferences → Export.\n\nError: {error}',
  'pandoc.unsupportedFormat': 'Unsupported export format: {format}',

  'image.uploaderNotSet': 'Set an uploader command (e.g. picgo upload) in Preferences → Image first.',
  'image.invalidData': 'The image data is invalid.',
  'image.nothingToUpload': 'There is no image to upload.',
  'image.noUrlInOutput': 'Could not find a URL in the uploader output: {output}',
  'image.uploadFailed': 'Image upload failed: {error}',
  'image.webCannotMove': 'Web images cannot be moved.',
  'image.notFound': 'Image file not found: {path}',
  'image.moveTitle': 'Move / Rename Image',
  'image.saveAsTitle': 'Save Image As',
  'image.unreadableData': 'Cannot read the image data.',
  'image.downloadFailed': 'Download failed: HTTP {status}',
  'image.renderFailed': 'Could not create the image.',

  'unsaved.title': 'Unsaved Changes',
  'unsaved.messageOne': 'Do you want to save the changes to "{name}"?',
  'unsaved.messageMany': 'You have {count} unsaved documents. Do you want to save them?',
  'unsaved.detail': 'Your changes will be lost if you don’t save them.',
  'unsaved.save': 'Save',
  'unsaved.dontSave': 'Don’t Save',

  'trash.title': 'Delete',
  'trash.confirm': 'Are you sure you want to delete "{name}"?',
  'trash.detail': 'You can restore it from the Recycle Bin.',
  'trash.delete': 'Delete'
};
