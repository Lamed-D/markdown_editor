# 기여 가이드 (Contributing Guide)

이 프로젝트에 관심을 갖고 기여해 주셔서 감사합니다!  
버그 제보, 기능 제안, 코드 개선, 문서 보완, 테스트 추가 등 모든 형태의 기여를 환영합니다.

---

## 1. 개발 환경 준비

- **Node.js**: v22 이상 권장
- **npm**: v10 이상

```bash
git clone https://github.com/Lamed-D/markdown_editor.git
cd markdown_editor
npm install
npm run dev
```

---

## 2. 검증 명령어

PR을 올리기 전에 아래 3가지 검증이 모두 통과하는지 확인해 주세요.

```bash
# 1. TypeScript 정적 타입 체크
npm run typecheck

# 2. Vitest 단위/통합 테스트
npm test

# 3. Electron 프로덕션 빌드 확인
npm run build
```

---

## 3. 코드 작성 및 주석 원칙

- **자체 코어 중심**: 에디터 코어(`src/core/editor/`)와 마크다운 엔진(`src/core/markdown/`)은 외부 프레임워크 의존성 없이 유지합니다.
- **JSDoc / TSDoc 주석**: 모든 공개 클래스, 인터페이스, 함수에는 목적과 동작을 설명하는 `/** ... */` 주석을 작성합니다. 복잡한 분기(예: IME 조합 방어, 마커 경계 처리)에는 *왜(why)* 그렇게 동작하는지 인라인 주석을 남깁니다.
- **한글 IME 안전성**: 키 입력·데코레이션·선택 이동 관련 변경 시 반드시 `tests/ime-guard.test.ts`와 `keyCode === 229` / `view.composing` 조건을 확인하세요.
- **테스트 추가**: 새로운 문법, 명령, 버그 수정에는 `tests/` 아래에 재현 테스트를 함께 추가해 주세요.

---

## 4. Pull Request 절차

1. `main` 브랜치에서 작업용 브랜치를 분기합니다 (`feat/...`, `fix/...`, `docs/...`).
2. 변경 사항과 테스트를 작성한 뒤 `npm run typecheck`, `npm test`, `npm run build`를 실행합니다.
3. `.github/PULL_REQUEST_TEMPLATE.md` 양식에 맞춰 변경 내용과 검증 결과를 정리해 PR을 제출합니다.
