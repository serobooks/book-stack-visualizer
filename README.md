# 내 책상 위 책탑 (Book Stack Visualizer)

올해 읽은 책들을 **노션 CSV**와 **책 표지 PNG 폴더**로 불러와, 각 책의 **쪽수(두께)**와 **판형 크기(가로 길이)**에 비례하는 책등으로 책상 위에 차곡차곡 쌓아 보여주는 웹 앱입니다.

## 주요 기능

- **노션 CSV 자동 파싱**: 노션 테이블에서 내보낸 CSV의 한글·영문 컬럼(`제목`, `도서명`, `저자`, `출판사`, `쪽수`, `완독일`, `ISBN`, `한줄평` 등)을 자동으로 인식합니다.
- **표지 PNG 폴더 매칭 및 대표 색상 추출**: 한글·일본어(히라가나·가타카나·한자)·영문 책 제목과 표지 이미지 파일명을 자동 매칭하고, 브라우저 Canvas로 각 표지의 대표 색상을 추출해 책등에 입힙니다. (CSV 없이 PNG 폴더만 올려도 파일명에서 책 제목을 자동 인식합니다.)
- **다국어 쪽수 및 판형 자동 조회 (모든 언어 API 키 불필요!)**:
  - **국내 도서**: 국립중앙도서관 **국가서지 LOD SPARQL** (`lod.nl.go.kr`, 키 없이 쪽수·판형 `cm` 무료 조회) + 선택적 ISBN 서지정보 OpenAPI 보완
  - **일본 원서**: openBD API (ISBN 기준) → CiNii Books OpenSearch / JSON-LD (제목·저자·ISBN 검색, 쪽수·판형 `cm` 제공) → 일본 국립국회도서관(NDL Search) SRU 폴백
  - **영문/해외 원서**: Open Library Search API → 국립중앙도서관 국가서지 LOD (`GOOGLE_BOOKS_API_KEY` 설정 시 Google Books 선택 폴백)
  - **캐시 및 한도 절약**: 로컬 파일 캐시(`data/book-cache.json`)와 Vercel Edge CDN 캐시(`s-maxage=86400`), 이미 입력된 책 건너뛰기 옵션을 지원합니다.
- **인터랙티브 책상 뷰 및 PNG 내보내기**: 책등에 마우스를 올리면 표지·저자·쪽수·판형·완독일·메모가 뜨며, 클릭해 직접 편집할 수 있습니다. 완성된 책탑은 2배 해상도 PNG 이미지로 저장할 수 있습니다.

> **참고**: 알라딘 OpenAPI 서비스가 2026년 10월 30일 공식 종료되어, 국내 도서는 쪽수와 판형 크기를 공식 무료 API로 제공하는 **국립중앙도서관 ISBN 서지정보 OpenAPI**를 기본 연동하도록 구성했습니다.

## 로컬 실행 방법

외부 패키지 설치 없이 Node.js 20 이상에서 바로 실행됩니다.

```powershell
cd C:\Users\USER\.gemini\antigravity\scratch\book-stack-visualizer
npm start
```

브라우저에서 `http://localhost:3456`을 열면 바로 사용할 수 있습니다.

## Vercel 무료 배포 방법 (API 키 설정 없이 바로 배포 가능!)

국내 도서(국립중앙도서관 국가서지 LOD), 일본 원서(openBD · CiNii Books), 영문 원서(Open Library)가 모두 **API 키 없이** 동작하므로, GitHub 저장소를 Vercel에 연결하기만 하면 바로 공개 웹 앱으로 배포할 수 있습니다.

1. 이 프로젝트를 GitHub 저장소에 푸시합니다. (`data/`와 `public/core/`는 `.gitignore`로 자동 제외됩니다.)
2. [Vercel](https://vercel.com) 대시보드에서 **Add New Project** → 해당 GitHub 저장소를 선택합니다.
3. 빌드 설정은 [vercel.json](vercel.json)에 이미 정의되어 있어 자동으로 적용됩니다.
   - Build Command: `npm run build` (`src/core/*.js`를 `public/core/`로 동기화)
   - Output Directory: `public`
4. *(선택 사항)* LOD에 아직 미수록된 초신간 도서까지 보완하고 싶을 때만 Vercel 프로젝트 **Settings → Environment Variables**에 아래 변수를 추가할 수 있습니다.
   - `NL_API_KEY`: [국립중앙도서관 Open API](https://www.nl.go.kr/NL/contents/N31101030500.do) 인증키 (선택)
   - `GOOGLE_BOOKS_API_KEY`: Google Books 폴백용 개인 키 (선택)
5. 배포 환경에서는 화면의 고급 API 키 입력란이 자동으로 숨겨지며, 외부 방문자의 키 변경 요청(`POST /api/config`)은 `403`으로 안전하게 차단됩니다.

## 테스트 실행

```powershell
npm test
```

## 프로젝트 구조

```text
book-stack-visualizer/
├── package.json
├── vercel.json              # Vercel 정적(public/) + 서버리스(api/) 배포 설정
├── api/                     # Vercel Serverless Functions
│   ├── health.js
│   ├── config.js
│   └── lookup.js
├── scripts/
│   └── sync-core.mjs        # 빌드 시 src/core/*.js -> public/core/ 동기화
├── public/
│   ├── index.html           # 웹 앱 화면
│   ├── styles.css           # 서재/책상 스타일시트
│   ├── app.js               # 프론트엔드 상태·상호작용 컨트롤러
│   └── exporter.js          # 표지 색상 추출 어댑터 & 2x PNG 내보내기
├── src/
│   ├── core/                # 브라우저·Node 공용 순수 도메인 모듈
│   │   ├── csvParser.js
│   │   ├── bookMetaParser.js
│   │   ├── colorExtractor.js
│   │   └── stackLayout.js
│   └── server/
│       ├── lookupService.js # NL / openBD / NDL / Open Library / Google Books
│       └── server.js        # 로컬 개발용 HTTP 서버
├── samples/
│   └── sample-notion-books.csv
└── tests/                   # Node 내장 테스트 스위트 (TDD)
```
