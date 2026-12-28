/**
 * 다국어 도서 서지정보 파서 (국립중앙도서관 / openBD / 일본 국립국회도서관 NDL / Open Library / Google Books)
 * 쪽수(pages)와 판형 크기(heightMm, widthMm)를 안정적으로 추출·정규화합니다.
 */

import { normalizeBookKey } from './csvParser.js';

// 일본 ONIX ProductFormDetail 코드 -> 표준 판형 세로 높이(mm) 매핑
const JP_PRODUCT_FORM_HEIGHT_MM = {
  B108: 148, // 문고판 (A6)
  B110: 173, // 신서판 (新書)
  B111: 188, // 사륙판 (四六判)
  B112: 182, // B6판
  B119: 210, // A5판 (국판)
  B120: 257, // B5판
  B121: 297, // A4판
};

/**
 * ISBN 접두사와 제목·저자 문자 구성을 분석해 도서 로케일을 판별합니다.
 * - 'ja': 일본 ISBN(978-4 / 4-) 또는 히라가나·가타카나 포함
 * - 'ko': 한국 ISBN(978-89 / 979-11 / 89-) 또는 한글 포함
 * - 'cjk': 한글·가나 없이 한자만 포함 (일본 원서 또는 한자권 원서)
 * - 'global': 영문 및 기타 해외 도서
 * @param {{ title?: string, author?: string, isbn?: string }} query
 * @returns {'ja' | 'ko' | 'cjk' | 'global'}
 */
export function detectBookLocale(query = {}) {
  const cleanIsbn = String(query.isbn || '').replace(/[^0-9Xx]/g, '');

  if (
    cleanIsbn.startsWith('9784') ||
    cleanIsbn.startsWith('9794') ||
    (cleanIsbn.length === 10 && cleanIsbn.startsWith('4'))
  ) {
    return 'ja';
  }

  if (
    cleanIsbn.startsWith('97889') ||
    cleanIsbn.startsWith('97911') ||
    (cleanIsbn.length === 10 && cleanIsbn.startsWith('89'))
  ) {
    return 'ko';
  }

  const combined = `${query.title || ''} ${query.author || ''}`;

  // 히라가나 또는 가타카나가 하나라도 있으면 일본어 도서로 판별
  if (/[\u3040-\u309F\u30A0-\u30FF\uFF66-\uFF9F]/.test(combined)) {
    return 'ja';
  }

  // 한글이 포함되어 있으면 국내 도서로 판별
  if (/[\uAC00-\uD7A3\u3131-\u318E]/.test(combined)) {
    return 'ko';
  }

  // 한자만 포함된 경우(예: 人間失格 / 太宰治)
  if (/[\u4E00-\u9FFF]/.test(combined)) {
    return 'cjk';
  }

  return 'global';
}

/**
 * 다양한 서지정보 쪽수 문자열에서 본문 페이지 수를 추출합니다.
 * 예: "352 p.", "xii, 248쪽", "16, 412 p. : 삽화", "151p ; 19cm", "192"
 * @param {string | number | null | undefined} rawPage 원본 쪽수 값
 * @returns {number | null} 추출된 쪽수 또는 null
 */
export function parsePageCount(rawPage) {
  if (typeof rawPage === 'number' && Number.isFinite(rawPage) && rawPage > 0) {
    return Math.round(rawPage);
  }
  if (!rawPage || typeof rawPage !== 'string') {
    return null;
  }

  const cleaned = rawPage.replace(/,/g, ' ');

  // "248쪽", "352 p.", "151p", "412ページ"처럼 단위 바로 앞 숫자를 최우선 추출
  const unitMatches = [...cleaned.matchAll(/(\d{1,4})\s*(?:p\.?|쪽|페이지|ページ)/gi)];
  if (unitMatches.length > 0) {
    const nums = unitMatches
      .map((m) => Number.parseInt(m[1], 10))
      .filter((n) => n >= 10 && n <= 4000);
    if (nums.length > 0) {
      return Math.max(...nums);
    }
  }

  // 크기 표현(예: "19cm", "210mm") 및 권수 표현(예: "12冊", "3권", "4책")을 제거한 뒤 남은 숫자 추출
  const withoutSize = cleaned
    .replace(/\d+(?:\.\d+)?\s*(?:cm|mm)\b/gi, ' ')
    .replace(/\d+\s*(?:冊|巻|권|책)/g, ' ');
  const allNumbers = [...withoutSize.matchAll(/\d+/g)]
    .map((m) => Number.parseInt(m[0], 10))
    .filter((n) => n >= 10 && n <= 4000);

  if (allNumbers.length === 0) {
    return null;
  }

  return Math.max(...allNumbers);
}

/**
 * 판형 크기 문자열(예: "225 mm", "128*188mm", "152 × 225 mm", "21cm", "151p ; 19cm")에서
 * 세로 높이(heightMm)와 가로 폭(widthMm)을 추출합니다.
 * @param {string | null | undefined} rawSize 원본 크기 문자열
 * @returns {{ heightMm: number, widthMm: number } | null}
 */
export function parseBookSize(rawSize) {
  if (!rawSize || typeof rawSize !== 'string') {
    return null;
  }

  const text = rawSize.trim().toLowerCase();
  if (!text) return null;

  // 가로 x 세로 (예: 128*188mm, 152×225 mm, 14.8x21cm) 패턴 우선 확인
  const pairMatch = text.match(/(\d+(?:\.\d+)?)\s*[*×x]\s*(\d+(?:\.\d+)?)\s*(cm|mm)?/);
  if (pairMatch) {
    const unit = pairMatch[3] || (/cm\b/.test(text) && !/mm\b/.test(text) ? 'cm' : 'mm');
    const mult = unit === 'cm' ? 10 : 1;
    const a = Math.round(Number.parseFloat(pairMatch[1]) * mult);
    const b = Math.round(Number.parseFloat(pairMatch[2]) * mult);
    if (a >= 60 && b >= 60) {
      return {
        heightMm: Math.max(a, b),
        widthMm: Math.min(a, b),
      };
    }
  }

  // 명시적 단위가 붙은 크기(예: "151p ; 19cm", "225 mm") 우선 추출
  const explicitUnitMatch = text.match(/(\d+(?:\.\d+)?)\s*(cm|mm)\b/);
  if (explicitUnitMatch) {
    const val = Number.parseFloat(explicitUnitMatch[1]);
    const mult = explicitUnitMatch[2] === 'cm' ? 10 : 1;
    const heightMm = Math.round(val * mult);
    if (heightMm >= 100 && heightMm <= 420) {
      return {
        heightMm,
        widthMm: Math.round(heightMm * 0.68),
      };
    }
  }

  // 쪽수 문자열(예: "151p")만 있고 크기 단위가 없는 경우는 크기로 오인하지 않음
  if (/(?:p\.?|쪽|페이지|ページ)/i.test(text)) {
    return null;
  }

  // 단위 없는 순수 단일 숫자 (보통 책의 세로 높이: 예 "225" 또는 "21")
  const singleMatch = text.match(/(\d+(?:\.\d+)?)/);
  if (singleMatch) {
    const rawVal = Number.parseFloat(singleMatch[1]);
    const scale = rawVal >= 10 && rawVal <= 45 ? 10 : 1;
    const heightMm = Math.round(rawVal * scale);
    if (heightMm >= 100 && heightMm <= 420) {
      return {
        heightMm,
        widthMm: Math.round(heightMm * 0.68),
      };
    }
  }

  return null;
}

/**
 * XML 특수 문자 엔티티를 일반 문자열로 디코딩합니다.
 * @param {string} str
 * @returns {string}
 */
function decodeXmlEntities(str) {
  if (!str) return '';
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
}

/**
 * XML 조각에서 특정 태그의 모든 텍스트 값을 추출합니다.
 * @param {string} xmlBlock
 * @param {string} tagName
 * @returns {string[]}
 */
function extractXmlTagValues(xmlBlock, tagName) {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'gi');
  const values = [];
  let match;
  while ((match = regex.exec(xmlBlock)) !== null) {
    const val = decodeXmlEntities(match[1]);
    if (val) values.push(val);
  }
  return values;
}

/**
 * 국립중앙도서관 검색 결과(docs) 중 입력 도서와 가장 일치하고 메타데이터가 풍부한 항목을 선택합니다.
 * @param {Array<object>} docs 국립중앙도서관 API docs 배열
 * @param {{ title?: string, author?: string, isbn?: string }} query 조회 대상 도서 정보
 * @returns {object | null} 정규화된 메타데이터 객체
 */
export function selectBestNlDoc(docs, query = {}) {
  if (!Array.isArray(docs) || docs.length === 0) {
    return null;
  }

  const targetTitle = normalizeBookKey(query.title || '');
  const targetAuthor = normalizeBookKey(query.author || '');
  const targetIsbn = String(query.isbn || '').replace(/[^0-9Xx]/g, '');

  let best = null;
  let bestScore = -1;

  for (const doc of docs) {
    const docTitle = normalizeBookKey(doc.TITLE || '');
    const docAuthor = normalizeBookKey(doc.AUTHOR || '');
    const docIsbn = String(doc.EA_ISBN || '').replace(/[^0-9Xx]/g, '');
    const pages = parsePageCount(doc.PAGE);
    const size = parseBookSize(doc.BOOK_SIZE);

    let score = 0;

    // ISBN 정확 일치 시 최우선 가산점
    if (targetIsbn && docIsbn && docIsbn === targetIsbn) {
      score += 100;
    }

    // 제목 일치도 점수
    if (targetTitle && docTitle) {
      if (docTitle === targetTitle) {
        score += 50;
      } else if (docTitle.includes(targetTitle) || targetTitle.includes(docTitle)) {
        score += 30;
      }
    }

    // 저자 일치도 점수
    if (targetAuthor && docAuthor) {
      if (docAuthor.includes(targetAuthor) || targetAuthor.includes(docAuthor)) {
        score += 25;
      }
    }

    // 쪽수·판형 데이터 유무 가산점
    if (pages) score += 20;
    if (size) score += 10;

    if (score > bestScore) {
      bestScore = score;
      best = {
        title: doc.TITLE || query.title || '',
        author: doc.AUTHOR || query.author || '',
        publisher: doc.PUBLISHER || '',
        isbn: docIsbn || targetIsbn,
        pages,
        heightMm: size ? size.heightMm : null,
        widthMm: size ? size.widthMm : null,
        publishDate: doc.PUBLISH_PREDATE || '',
        source: 'nl-seoji',
      };
    }
  }

  return best;
}

/**
 * 국립중앙도서관 국가서지 LOD SPARQL 응답(bindings)을 도서 리소스 URI별로 그룹핑한 뒤
 * 입력 도서(ISBN·제목·부제·저자·출판사)와 가장 일치하는 항목의 쪽수와 판형을 추출합니다.
 * @param {object} payload SPARQL JSON 응답 객체
 * @param {{ title?: string, author?: string, publisher?: string, isbn?: string }} [query]
 * @returns {object | null}
 */
export function parseNlLodSparqlResponse(payload, query = {}) {
  const bindings = payload?.results?.bindings;
  if (!Array.isArray(bindings) || bindings.length === 0) {
    return null;
  }

  // 동일 도서 URI(?s)의 여러 bf:extent / dc:creator 행을 하나로 병합
  const grouped = new Map();
  for (const row of bindings) {
    const uri = row?.s?.value;
    if (!uri) continue;

    if (!grouped.has(uri)) {
      grouped.set(uri, {
        title: row.title?.value || '',
        sub: row.sub?.value || '',
        publisher: row.publisher?.value || '',
        rawIsbn: row.isbn?.value || '',
        issued: row.issued?.value || '',
        creators: new Set(),
        extents: new Set(),
      });
    }

    const entry = grouped.get(uri);
    if (!entry.title && row.title?.value) entry.title = row.title.value;
    if (!entry.sub && row.sub?.value) entry.sub = row.sub.value;
    if (!entry.publisher && row.publisher?.value) entry.publisher = row.publisher.value;
    if (!entry.rawIsbn && row.isbn?.value) entry.rawIsbn = row.isbn.value;
    if (!entry.issued && row.issued?.value) entry.issued = row.issued.value;
    if (row.creator?.value) entry.creators.add(row.creator.value);
    if (row.extent?.value) entry.extents.add(row.extent.value);
  }

  const rawTitle = String(query.title || '').trim();
  const [mainPart, ...subParts] = rawTitle.split(/[:：|\-—]+/);
  const targetFullTitle = normalizeBookKey(rawTitle);
  const targetMainTitle = normalizeBookKey(mainPart);
  const targetSubTitle = normalizeBookKey(subParts.join(' '));
  const targetAuthor = normalizeBookKey(query.author || '');
  const targetPublisher = normalizeBookKey(query.publisher || '');
  const targetIsbn = String(query.isbn || '').replace(/[^0-9Xx]/g, '');
  const wantsLargePrint = rawTitle.includes('큰글자');

  let best = null;
  let bestScore = -1;

  for (const entry of grouped.values()) {
    const extentJoined = [...entry.extents].join(' ; ');
    const pages = parsePageCount(extentJoined);
    const size = parseBookSize(extentJoined);
    if (!pages && !size) continue;

    const cleanIsbn = String(entry.rawIsbn || '')
      .replace(/\(.*?\)/g, '')
      .replace(/[^0-9Xx]/g, '');
    const docTitle = normalizeBookKey(entry.title);
    const docSub = normalizeBookKey(entry.sub);
    const docFullTitle = normalizeBookKey(`${entry.title} ${entry.sub}`);
    const docAuthor = normalizeBookKey([...entry.creators].join(' '));
    const docPublisher = normalizeBookKey(entry.publisher);

    let score = 0;

    if (targetIsbn && cleanIsbn && cleanIsbn === targetIsbn) {
      score += 120;
    }

    if (targetFullTitle && docFullTitle === targetFullTitle) {
      score += 75;
    } else if (targetMainTitle && docTitle === targetMainTitle) {
      score += 50;
    } else if (
      targetMainTitle &&
      docTitle &&
      (docTitle.includes(targetMainTitle) || targetMainTitle.includes(docTitle))
    ) {
      score += 25;
    }

    // 부제가 있는 제목(예: "시대예보: 수고인류의 시간")의 부제 일치 가산점
    if (targetSubTitle && docSub) {
      if (docSub === targetSubTitle) score += 80;
      else if (docSub.includes(targetSubTitle) || targetSubTitle.includes(docSub)) score += 50;
    }

    // 저자 및 출판사 일치 가산점
    if (targetAuthor && docAuthor) {
      if (docAuthor.includes(targetAuthor) || targetAuthor.includes(docAuthor)) {
        score += 45;
      }
    }
    if (targetPublisher && docPublisher) {
      if (docPublisher.includes(targetPublisher) || targetPublisher.includes(docPublisher)) {
        score += 35;
      }
    }

    if (pages) score += 20;
    if (size) score += 10;

    // 큰글자책/세트본은 명시 요청이 없으면 일반 단행본보다 낮은 우선순위 부여
    if (!wantsLargePrint && entry.sub && entry.sub.includes('큰글자')) {
      score -= 20;
    }
    if (entry.rawIsbn && entry.rawIsbn.includes('세트')) {
      score -= 10;
    }

    // 최근 발행 연도 미세 가산점 (최신 개정판/단행본 우대)
    const yearMatch = String(entry.issued || '').match(/\d{4}/);
    if (yearMatch) {
      const year = Number.parseInt(yearMatch[0], 10);
      if (year >= 1980 && year <= 2035) {
        score += (year - 1980) * 0.08;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      const fullDisplayTitle =
        entry.sub && targetSubTitle ? `${entry.title}: ${entry.sub}` : entry.title || rawTitle;
      best = {
        title: fullDisplayTitle,
        author: [...entry.creators].join(', ') || query.author || '',
        publisher: entry.publisher || query.publisher || '',
        isbn: cleanIsbn || targetIsbn,
        pages,
        heightMm: size ? size.heightMm : null,
        widthMm: size ? size.widthMm : null,
        publishDate: entry.issued || '',
        source: 'nl-lod',
      };
    }
  }

  return best;
}

/**
 * 일본 openBD API 응답 배열에서 쪽수(ONIX Extent)와 판형 크기(ONIX Measure/ProductFormDetail)를 파싱합니다.
 * @param {Array<object | null>} payload openBD 응답 JSON 배열
 * @param {{ title?: string, author?: string, isbn?: string }} [query]
 * @returns {object | null}
 */
export function parseOpenBdResponse(payload, query = {}) {
  if (!Array.isArray(payload) || payload.length === 0) {
    return null;
  }

  const entry = payload.find((item) => item && (item.onix || item.summary));
  if (!entry) {
    return null;
  }

  const summary = entry.summary || {};
  const desc = entry.onix?.DescriptiveDetail || {};

  // 1. 쪽수 추출 (ONIX ExtentType '11' 또는 ExtentUnit '03')
  let pages = null;
  if (Array.isArray(desc.Extent)) {
    const pageExtent =
      desc.Extent.find((e) => String(e.ExtentType) === '11') ||
      desc.Extent.find((e) => String(e.ExtentUnit) === '03') ||
      desc.Extent[0];
    if (pageExtent?.ExtentValue) {
      pages = parsePageCount(String(pageExtent.ExtentValue));
    }
  }

  // 2. 실측 판형 크기 추출 (ONIX Measure: 01=세로 높이, 02=가로 폭)
  let heightMm = null;
  let widthMm = null;

  if (Array.isArray(desc.Measure)) {
    const parseMeasureMm = (m) => {
      if (!m || !m.Measurement) return null;
      const num = Number.parseFloat(String(m.Measurement));
      if (!Number.isFinite(num) || num <= 0) return null;
      const unit = String(m.MeasureUnitCode || 'mm').toLowerCase();
      return Math.round(unit === 'cm' ? num * 10 : num);
    };

    const hEntry = desc.Measure.find((m) => String(m.MeasureType) === '01');
    const wEntry = desc.Measure.find((m) => String(m.MeasureType) === '02');
    const hVal = parseMeasureMm(hEntry);
    const wVal = parseMeasureMm(wEntry);
    if (hVal && hVal >= 100 && hVal <= 420) heightMm = hVal;
    if (wVal && wVal >= 60 && wVal <= 350) widthMm = wVal;
  }

  // 실측 치수가 없으면 일본 표준 판형 코드(ProductFormDetail) 폴백
  if (!heightMm && desc.ProductFormDetail) {
    const mapped = JP_PRODUCT_FORM_HEIGHT_MM[String(desc.ProductFormDetail)];
    if (mapped) {
      heightMm = mapped;
      widthMm = Math.round(mapped * 0.68);
    }
  }

  if (!pages && !heightMm) {
    return null;
  }

  const cleanIsbn = String(summary.isbn || query.isbn || '').replace(/[^0-9Xx]/g, '');

  return {
    title: summary.title || query.title || '',
    author: summary.author || query.author || '',
    publisher: summary.publisher || '',
    isbn: cleanIsbn,
    pages,
    heightMm,
    widthMm: widthMm || (heightMm ? Math.round(heightMm * 0.68) : null),
    publishDate: summary.pubdate || '',
    coverUrl: summary.cover || '',
    source: 'openbd',
  };
}

/**
 * CiNii Books OpenSearch JSON 결과에서 입력 도서와 가장 잘 일치하는 후보 목록을 점수순으로 반환합니다.
 * @param {object} searchPayload CiNii OpenSearch JSON-LD 응답
 * @param {{ title?: string, author?: string, isbn?: string }} [query]
 * @returns {Array<{ title: string, author: string, publisher: string, isbn: string, detailUrl: string, score: number }>}
 */
export function selectBestCiniiItems(searchPayload, query = {}) {
  const items = searchPayload?.['@graph']?.[0]?.items;
  if (!Array.isArray(items) || items.length === 0) {
    return [];
  }

  const targetTitle = normalizeBookKey(query.title || '');
  const targetAuthor = normalizeBookKey(query.author || '');
  const targetIsbn = String(query.isbn || '').replace(/[^0-9Xx]/g, '');

  const scored = [];

  for (const item of items) {
    const rawTitle = typeof item.title === 'string' ? item.title : '';
    const rawAuthor = typeof item['dc:creator'] === 'string' ? item['dc:creator'] : '';
    const rawPublisher = Array.isArray(item['dc:publisher'])
      ? String(item['dc:publisher'][0] || '')
      : String(item['dc:publisher'] || '');

    const hasParts = Array.isArray(item['dcterms:hasPart']) ? item['dcterms:hasPart'] : [];
    const isbnUrn = hasParts
      .map((p) => String(p?.['@id'] || ''))
      .find((id) => /^urn:isbn:/i.test(id));
    const docIsbn = isbnUrn ? isbnUrn.replace(/^urn:isbn:/i, '').replace(/[^0-9Xx]/g, '') : '';

    const detailUrl =
      item?.['rdfs:seeAlso']?.['@id'] ||
      (typeof item['@id'] === 'string' && item['@id'].includes('/ncid/')
        ? `${item['@id']}.json`
        : '');
    if (!detailUrl) continue;

    const docTitle = normalizeBookKey(rawTitle);
    const docAuthor = normalizeBookKey(rawAuthor);

    let score = 0;
    const isbnMatched = Boolean(targetIsbn && docIsbn && docIsbn === targetIsbn);
    const exactTitle = Boolean(targetTitle && docTitle && docTitle === targetTitle);
    const partialTitle = Boolean(
      targetTitle &&
        docTitle &&
        !exactTitle &&
        (docTitle.includes(targetTitle) || targetTitle.includes(docTitle)),
    );
    const authorMatched = Boolean(
      targetAuthor &&
        docAuthor &&
        (docAuthor.includes(targetAuthor) || targetAuthor.includes(docAuthor)),
    );

    if (isbnMatched) score += 120;
    if (exactTitle) score += 60;
    else if (partialTitle) score += 30;
    if (authorMatched) score += 25;

    // 일본어 원서 ISBN(978-4 / 4-) 우대 (해외 번역본보다 일본 원서 우선)
    if (docIsbn.startsWith('9784') || (docIsbn.length === 10 && docIsbn.startsWith('4'))) {
      score += 20;
    }

    // 소장 도서관 수(ownerCount) 보너스
    const ownerCount = Number.parseInt(String(item['cinii:ownerCount'] || '0'), 10);
    if (Number.isFinite(ownerCount) && ownerCount > 0) {
      score += Math.min(20, Math.log10(ownerCount + 1) * 7);
    }

    // 제목/저자/ISBN 어느 쪽도 전혀 무관한 결과는 제외
    if (score < 20 && targetTitle && !exactTitle && !partialTitle && !authorMatched && !isbnMatched) {
      continue;
    }

    scored.push({
      title: rawTitle,
      author: rawAuthor,
      publisher: rawPublisher,
      isbn: docIsbn,
      detailUrl,
      score,
    });
  }

  return scored.sort((a, b) => b.score - a.score);
}

/**
 * CiNii Books 개별 도서 상세 JSON-LD(/ncid/{id}.json)에서 쪽수(dcterms:extent)와 판형(cinii:size)을 추출합니다.
 * @param {object} detailPayload CiNii 상세 JSON-LD 객체
 * @param {object} [fallbackItem] 검색 결과 후보 객체
 * @param {{ title?: string, author?: string, isbn?: string }} [query]
 * @returns {object | null}
 */
export function parseCiniiDetailResponse(detailPayload, fallbackItem = {}, query = {}) {
  const entity = detailPayload?.['@graph']?.[0];
  if (!entity || typeof entity !== 'object') {
    return null;
  }

  const extentRaw = Array.isArray(entity['dcterms:extent'])
    ? entity['dcterms:extent'].join(' ')
    : String(entity['dcterms:extent'] || '');
  const sizeRaw = Array.isArray(entity['cinii:size'])
    ? entity['cinii:size'].join(' ')
    : String(entity['cinii:size'] || '');

  // "2冊" 등 권수 표기만 있는 경우는 쪽수로 오인하지 않도록 주의
  const pages = parsePageCount(extentRaw);
  const size = parseBookSize(sizeRaw) || parseBookSize(extentRaw);

  if (!pages && !size) {
    return null;
  }

  // 제목 추출 (후리가나 ja-hrkt 제외 우선)
  let title = fallbackItem.title || query.title || '';
  if (Array.isArray(entity['dc:title'])) {
    const primary =
      entity['dc:title'].find((t) => t && !t['@language']) || entity['dc:title'][0];
    if (primary?.['@value']) title = primary['@value'];
  } else if (typeof entity['dc:title'] === 'string') {
    title = entity['dc:title'];
  }

  // 출판사 추출
  let publisher = fallbackItem.publisher || '';
  if (Array.isArray(entity['dc:publisher'])) {
    const firstPub = entity['dc:publisher'][0];
    publisher =
      typeof firstPub === 'string'
        ? firstPub
        : firstPub?.['@value'] || publisher;
  } else if (typeof entity['dc:publisher'] === 'string') {
    publisher = entity['dc:publisher'];
  }

  const author =
    typeof entity['dc:creator'] === 'string'
      ? entity['dc:creator']
      : fallbackItem.author || query.author || '';

  return {
    title,
    author,
    publisher,
    isbn: fallbackItem.isbn || String(query.isbn || '').replace(/[^0-9Xx]/g, ''),
    pages,
    heightMm: size ? size.heightMm : null,
    widthMm: size ? size.widthMm : null,
    publishDate: String(entity['dc:date'] || ''),
    source: 'cinii-books',
  };
}

/**
 * 일본 국립국회도서관(NDL Search) SRU(dcndl) 및 OpenSearch RSS/XML 응답에서 최적 도서 메타데이터를 추출합니다.
 * @param {string} xmlText NDL SRU 또는 OpenSearch XML 문자열
 * @param {{ title?: string, author?: string, isbn?: string }} [query]
 * @returns {object | null}
 */
export function parseNdlOpenSearchXml(xmlText, query = {}) {
  if (!xmlText || typeof xmlText !== 'string') {
    return null;
  }

  // SRU(<record>) 또는 OpenSearch(<item>) 블록 모두 지원
  let itemBlocks = [...xmlText.matchAll(/<record\b[^>]*>([\s\S]*?)<\/record>/gi)].map((m) => m[1]);
  if (itemBlocks.length === 0) {
    itemBlocks = [...xmlText.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].map((m) => m[1]);
  }
  if (itemBlocks.length === 0) {
    return null;
  }

  const targetTitle = normalizeBookKey(query.title || '');
  const targetAuthor = normalizeBookKey(query.author || '');
  const targetIsbn = String(query.isbn || '').replace(/[^0-9Xx]/g, '');

  let best = null;
  let bestScore = -1;

  for (const block of itemBlocks) {
    const rawTitle =
      extractXmlTagValues(block, 'dcterms:title')[0] ||
      extractXmlTagValues(block, 'dc:title')[0] ||
      extractXmlTagValues(block, 'title')[0] ||
      '';
    const rawAuthor =
      extractXmlTagValues(block, 'dc:creator')[0] ||
      extractXmlTagValues(block, 'author')[0] ||
      '';
    const publisherBlock =
      extractXmlTagValues(block, 'dc:publisher')[0] ||
      extractXmlTagValues(block, 'dcterms:publisher')[0] ||
      '';
    const rawPublisher =
      extractXmlTagValues(publisherBlock, 'foaf:name')[0] ||
      publisherBlock.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

    // ISBN 식별자 추출 (dcterms:identifier 또는 dc:identifier)
    const isbnMatch = block.match(
      /<(?:dcterms|dc):identifier[^>]*ISBN[^>]*>([\s\S]*?)<\/(?:dcterms|dc):identifier>/i,
    );
    const docIsbn = isbnMatch
      ? decodeXmlEntities(isbnMatch[1]).replace(/[^0-9Xx]/g, '')
      : '';

    // dcterms:extent / dc:extent 태그들에서 쪽수 및 판형(cm) 파싱
    const extents = [
      ...extractXmlTagValues(block, 'dcterms:extent'),
      ...extractXmlTagValues(block, 'dc:extent'),
    ];
    const extentJoined = extents.join(' ; ');
    let pages = parsePageCount(extentJoined);
    let size = parseBookSize(extentJoined);

    // 일부 레코드는 description 내 텍스트에 extent가 포함될 수 있음
    if (!pages || !size) {
      const desc = extractXmlTagValues(block, 'description')[0] || '';
      if (!pages) pages = parsePageCount(desc);
      if (!size) size = parseBookSize(desc);
    }

    const docTitle = normalizeBookKey(rawTitle);
    const docAuthor = normalizeBookKey(rawAuthor);

    let score = 0;
    if (targetIsbn && docIsbn && docIsbn === targetIsbn) {
      score += 100;
    }
    if (targetTitle && docTitle) {
      if (docTitle === targetTitle) {
        score += 50;
      } else if (docTitle.includes(targetTitle) || targetTitle.includes(docTitle)) {
        score += 30;
      }
    }
    if (targetAuthor && docAuthor) {
      if (docAuthor.includes(targetAuthor) || targetAuthor.includes(docAuthor)) {
        score += 25;
      }
    }
    if (pages) score += 20;
    if (size) score += 10;

    if (score > bestScore && (pages || size)) {
      bestScore = score;
      best = {
        title: rawTitle || query.title || '',
        author: rawAuthor || query.author || '',
        publisher: rawPublisher,
        isbn: docIsbn || targetIsbn,
        pages,
        heightMm: size ? size.heightMm : null,
        widthMm: size ? size.widthMm : null,
        publishDate:
          extractXmlTagValues(block, 'dcterms:issued')[0] ||
          extractXmlTagValues(block, 'dc:date')[0] ||
          '',
        source: 'ndl-search',
      };
    }
  }

  return best;
}

/**
 * Open Library Search API 응답에서 최적 도서 메타데이터(중앙 쪽수 등)를 추출합니다.
 * @param {object} payload Open Library search.json 응답 객체
 * @param {{ title?: string, author?: string, isbn?: string }} [query]
 * @returns {object | null}
 */
export function parseOpenLibraryResponse(payload, query = {}) {
  const docs = payload?.docs;
  if (!Array.isArray(docs) || docs.length === 0) {
    return null;
  }

  const targetTitle = normalizeBookKey(query.title || '');
  const targetAuthor = normalizeBookKey(query.author || '');
  const targetIsbn = String(query.isbn || '').replace(/[^0-9Xx]/g, '');

  let best = null;
  let bestScore = -1;

  for (const doc of docs) {
    const docTitle = normalizeBookKey(doc.title || '');
    const docAuthors = normalizeBookKey((doc.author_name || []).join(' '));
    const docIsbns = Array.isArray(doc.isbn)
      ? doc.isbn.map((x) => String(x).replace(/[^0-9Xx]/g, ''))
      : [];
    const pages = parsePageCount(doc.number_of_pages_median);

    if (!pages) continue;

    const isbnMatched = Boolean(targetIsbn && docIsbns.includes(targetIsbn));
    const exactTitle = Boolean(targetTitle && docTitle && docTitle === targetTitle);
    const partialTitle = Boolean(
      targetTitle &&
        docTitle &&
        !exactTitle &&
        (docTitle.includes(targetTitle) || targetTitle.includes(docTitle)),
    );
    const authorMatched = Boolean(
      targetAuthor &&
        docAuthors &&
        (docAuthors.includes(targetAuthor) || targetAuthor.includes(docAuthors)),
    );

    // ISBN·정확제목·저자 중 어느 것도 맞지 않고 부분 제목만 우연히 겹치는 오매칭 배제
    if (!isbnMatched && !exactTitle && !authorMatched) {
      if (targetAuthor && docAuthors) {
        continue;
      }
      if (!partialTitle) {
        continue;
      }
      const shorter = Math.min(targetTitle.length, docTitle.length);
      const longer = Math.max(targetTitle.length, docTitle.length);
      if (shorter / longer < 0.7) {
        continue;
      }
    }

    let score = 20; // 쪽수 보유 기본 점수
    if (isbnMatched) score += 100;
    if (exactTitle) score += 50;
    else if (partialTitle) score += 30;
    if (authorMatched) score += 25;

    if (score > bestScore) {
      bestScore = score;
      const isbn13 = docIsbns.find((x) => x.length === 13);
      best = {
        title: doc.title || query.title || '',
        author: Array.isArray(doc.author_name) ? doc.author_name.join(', ') : '',
        publisher: Array.isArray(doc.publisher) ? doc.publisher[0] || '' : '',
        isbn: isbn13 || docIsbns[0] || targetIsbn,
        pages,
        heightMm: null,
        widthMm: null,
        publishDate: doc.first_publish_year ? String(doc.first_publish_year) : '',
        source: 'open-library',
      };
    }
  }

  return best;
}

/**
 * Google Books API 응답에서 가장 적합한 도서 메타데이터를 추출합니다.
 * @param {object} payload Google Books volumes 응답 JSON
 * @param {{ title?: string, author?: string }} query 조회 대상 도서 정보
 * @returns {object | null}
 */
export function parseGoogleBooksResponse(payload, query = {}) {
  const items = payload?.items;
  if (!Array.isArray(items) || items.length === 0) {
    return null;
  }

  const targetTitle = normalizeBookKey(query.title || '');
  const targetAuthor = normalizeBookKey(query.author || '');

  let best = null;
  let bestScore = -1;

  for (const item of items) {
    const info = item?.volumeInfo;
    if (!info) continue;

    const infoTitle = normalizeBookKey(info.title || '');
    const infoAuthors = normalizeBookKey((info.authors || []).join(' '));
    const pages = parsePageCount(info.pageCount);
    const heightSize = parseBookSize(info.dimensions?.height);
    const widthSize = parseBookSize(info.dimensions?.width);

    let score = 0;
    if (targetTitle && infoTitle) {
      if (infoTitle === targetTitle) score += 50;
      else if (infoTitle.includes(targetTitle) || targetTitle.includes(infoTitle)) score += 30;
    }
    if (targetAuthor && infoAuthors && infoAuthors.includes(targetAuthor)) {
      score += 25;
    }
    if (pages) score += 20;
    if (heightSize) score += 10;

    if (score > bestScore) {
      bestScore = score;
      const isbn13 = (info.industryIdentifiers || []).find((x) => x.type === 'ISBN_13')?.identifier;
      const isbn10 = (info.industryIdentifiers || []).find((x) => x.type === 'ISBN_10')?.identifier;

      best = {
        title: info.title || query.title || '',
        author: (info.authors || []).join(', '),
        publisher: info.publisher || '',
        isbn: isbn13 || isbn10 || '',
        pages,
        heightMm: heightSize ? heightSize.heightMm : null,
        widthMm: widthSize ? widthSize.heightMm : heightSize ? heightSize.widthMm : null,
        publishDate: info.publishedDate || '',
        source: 'google-books',
      };
    }
  }

  return best;
}
