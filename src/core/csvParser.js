/**
 * 노션 CSV 파싱 및 표지 PNG 파일 매칭 유틸리티
 * 브라우저와 Node.js 환경 모두에서 동작하는 순수 ESM 모듈입니다.
 */

// 노션 테이블에서 흔히 쓰이는 컬럼명 별칭 목록
const COLUMN_ALIASES = {
  title: ['제목', '책제목', '책 이름', '도서명', '이름', '책', 'title', 'name', 'book', 'booktitle'],
  author: ['저자', '작가', '지은이', '글쓴이', 'author', 'writer'],
  publisher: ['출판사', '발행처', 'publisher'],
  pages: ['쪽수', '페이지', '페이지수', '분량', 'pages', 'page', 'pagecount'],
  readDate: ['완독일', '읽은날짜', '읽은 날', '독서일', '완료일', '날짜', 'date', 'readdate', 'finished'],
  isbn: ['isbn', 'isbn13', 'isbn10'],
  memo: ['메모', '한줄평', '감상', '리뷰', '코멘트', 'memo', 'review', 'note', 'notes'],
  rating: ['별점', '평점', '점수', 'rating', 'score'],
  heightMm: ['판형', '크기', '세로', '높이', 'size', 'heightmm'],
};

/**
 * RFC 4180 규칙을 준수하는 CSV 문자열 파서
 * 따옴표 안의 쉼표, 줄바꿈, 이스케이프 따옴표("") 및 UTF-8 BOM을 안전하게 처리합니다.
 * @param {string} csvText 원본 CSV 문자열
 * @returns {string[][]} 2차원 셀 배열
 */
export function parseCsvRows(csvText) {
  if (!csvText || typeof csvText !== 'string') {
    return [];
  }

  const cleaned = csvText.replace(/^\uFEFF/, '');
  const rows = [];
  let currentRow = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentCell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentCell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentCell.trim());
      currentCell = '';
    } else if (ch === '\r' && next === '\n') {
      currentRow.push(currentCell.trim());
      rows.push(currentRow);
      currentRow = [];
      currentCell = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      currentRow.push(currentCell.trim());
      rows.push(currentRow);
      currentRow = [];
      currentCell = '';
    } else {
      currentCell += ch;
    }
  }

  // 마지막 셀/행 반영
  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    rows.push(currentRow);
  }

  return rows.filter((row) => row.some((cell) => cell.length > 0));
}

/**
 * 헤더 문자열을 비교용 키로 정규화합니다.
 * @param {string} header 헤더 문자열
 * @returns {string} 정규화된 소문자 키
 */
function normalizeHeader(header) {
  return String(header || '')
    .toLowerCase()
    .replace(/[\s_\-()[\]]+/g, '');
}

/**
 * 헤더 행에서 각 필드의 컬럼 인덱스를 자동 탐지합니다.
 * @param {string[]} headers CSV 헤더 배열
 * @returns {Record<string, number>} 필드별 인덱스 맵
 */
function detectColumnMap(headers) {
  const normalizedHeaders = headers.map(normalizeHeader);
  const map = {};

  for (const [field, aliases] of Object.entries(COLUMN_ALIASES)) {
    const normalizedAliases = aliases.map(normalizeHeader);
    let idx = normalizedHeaders.findIndex((h) => normalizedAliases.includes(h));
    if (idx === -1) {
      idx = normalizedHeaders.findIndex((h) =>
        normalizedAliases.some((alias) => alias.length >= 2 && h.includes(alias)),
      );
    }
    if (idx !== -1) {
      map[field] = idx;
    }
  }

  // 제목 컬럼을 못 찾으면 첫 번째 컬럼을 기본 제목으로 사용
  if (map.title === undefined && headers.length > 0) {
    map.title = 0;
  }

  return map;
}

/**
 * 셀 문자열에서 양의 정수 쪽수를 추출합니다.
 * @param {string} value 셀 텍스트
 * @returns {number | null}
 */
function parseSimplePages(value) {
  if (!value) return null;
  const match = String(value).replace(/,/g, '').match(/\d+/);
  if (!match) return null;
  const num = Number.parseInt(match[0], 10);
  return Number.isFinite(num) && num > 0 ? num : null;
}

/**
 * 노션에서 내보낸 CSV 텍스트를 도서 객체 배열로 변환합니다.
 * @param {string} csvText 노션 CSV 내용
 * @returns {Array<object>} 정규화된 도서 목록
 */
export function parseNotionBooksCsv(csvText) {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) {
    return [];
  }

  const headers = rows[0];
  const colMap = detectColumnMap(headers);
  const books = [];

  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    const title = (row[colMap.title] || '').trim();
    if (!title) continue;

    const getField = (field) => {
      const idx = colMap[field];
      return idx !== undefined && row[idx] !== undefined ? row[idx].trim() : '';
    };

    const rawIsbn = getField('isbn').replace(/[^0-9Xx]/g, '');
    const rawHeight = parseSimplePages(getField('heightMm'));

    books.push({
      id: `book-${i}-${normalizeBookKey(title).slice(0, 12) || i}`,
      title,
      author: getField('author'),
      publisher: getField('publisher'),
      pages: parseSimplePages(getField('pages')),
      heightMm: rawHeight && rawHeight >= 100 && rawHeight <= 400 ? rawHeight : null,
      widthMm: null,
      readDate: getField('readDate'),
      isbn: rawIsbn,
      memo: getField('memo'),
      rating: getField('rating'),
      coverUrl: null,
      coverFileName: null,
      spineColor: null,
      lookupSource: null,
    });
  }

  return books;
}

/**
 * 도서 제목 또는 표지 파일명을 비교 가능한 정규화 키로 변환합니다.
 * 확장자, 공백, 구두점을 제거하고 한글·일본어·한자·영문·숫자 등 유니코드 문자와 숫자만 남깁니다.
 * @param {string} text 제목 또는 파일명
 * @returns {string} 정규화된 키
 */
export function normalizeBookKey(text) {
  return String(text || '')
    .replace(/\.(png|jpe?g|webp|gif|bmp)$/i, '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

/**
 * 두 정규화 문자열의 2-gram 유사도(Dice 계수)를 계산합니다.
 * @param {string} a 문자열 A
 * @param {string} b 문자열 B
 * @returns {number} 0 ~ 1 사이 유사도
 */
function diceSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;

  const bigramsA = new Map();
  for (let i = 0; i < a.length - 1; i += 1) {
    const gram = a.slice(i, i + 2);
    bigramsA.set(gram, (bigramsA.get(gram) || 0) + 1);
  }

  let intersection = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const gram = b.slice(i, i + 2);
    const count = bigramsA.get(gram) || 0;
    if (count > 0) {
      intersection += 1;
      bigramsA.set(gram, count - 1);
    }
  }

  return (2 * intersection) / (a.length - 1 + (b.length - 1));
}

/**
 * 책 제목에 가장 잘 일치하는 표지 PNG 파일 항목을 찾습니다.
 * @param {string} bookTitle 책 제목
 * @param {Array<{fileName: string, url?: string}>} coverFiles 업로드된 표지 파일 목록
 * @returns {object | null} 매칭된 표지 파일 객체 또는 null
 */
export function matchCoverToBook(bookTitle, coverFiles) {
  if (!bookTitle || !Array.isArray(coverFiles) || coverFiles.length === 0) {
    return null;
  }

  const titleKey = normalizeBookKey(bookTitle);
  if (!titleKey) return null;

  let bestMatch = null;
  let bestScore = 0;

  for (const file of coverFiles) {
    const fileKey = normalizeBookKey(file.fileName);
    if (!fileKey) continue;

    // 1. 정확 일치
    if (fileKey === titleKey) {
      return file;
    }

    // 2. 포함 관계 확인 (예: "03_변신_카프카.png"에 "변신" 포함)
    let score = 0;
    if (fileKey.includes(titleKey) || titleKey.includes(fileKey)) {
      const shorter = Math.min(fileKey.length, titleKey.length);
      const longer = Math.max(fileKey.length, titleKey.length);
      if (shorter >= 2) {
        score = 0.72 + 0.25 * (shorter / longer);
      }
    } else {
      // 3. 바이그램 유사도
      score = diceSimilarity(titleKey, fileKey);
    }

    if (score > bestScore) {
      bestScore = score;
      bestMatch = file;
    }
  }

  return bestScore >= 0.55 ? bestMatch : null;
}

/**
 * 표지 파일명에서 사람 읽기 좋은 도서 제목을 추출합니다.
 * (CSV 없이 표지 PNG 폴더만 올렸을 때 도서 목록 자동 생성용)
 * @param {string} fileName 파일명
 * @returns {string} 정리된 도서 제목
 */
export function extractTitleFromFileName(fileName) {
  return String(fileName || '')
    .replace(/\.(png|jpe?g|webp|gif|bmp)$/i, '')
    .replace(/^\d+[\s._-]+/, '')
    .replace(/[_]+/g, ' ')
    .trim();
}
