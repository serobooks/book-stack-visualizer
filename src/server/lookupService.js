/**
 * 다국어 도서 메타데이터(쪽수·판형) 조회 및 캐시 서비스
 * - 로컬 캐시 (파일 캐시 + 메모리 캐시; 서버리스 읽기 전용 FS 환경에서도 안전 동작)
 * - 국내 도서: 국립중앙도서관 ISBN 서지정보 OpenAPI (알라딘 OpenAPI 2026.10.30 종료 대안)
 * - 일본 원서: openBD API (무료·키 불필요) -> 일본 국립국회도서관 NDL Search OpenSearch API (무료·키 불필요)
 * - 영문/글로벌 무료 폴백: Open Library Search API (무료·키 불필요) -> Google Books API
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { normalizeBookKey } from '../core/csvParser.js';
import {
  detectBookLocale,
  selectBestNlDoc,
  parseNlLodSparqlResponse,
  parseOpenBdResponse,
  selectBestCiniiItems,
  parseCiniiDetailResponse,
  parseNdlOpenSearchXml,
  parseOpenLibraryResponse,
  parseGoogleBooksResponse,
} from '../core/bookMetaParser.js';

const NL_SEOJI_ENDPOINT = 'https://www.nl.go.kr/seoji/SearchApi.do';
const NL_LOD_SPARQL_ENDPOINT = 'https://lod.nl.go.kr/sparql';
const OPENBD_ENDPOINT = 'https://api.openbd.jp/v1/get';
const CINII_BOOKS_ENDPOINT = 'https://ci.nii.ac.jp/books/opensearch/search';
const NDL_SRU_ENDPOINT = 'https://ndlsearch.ndl.go.jp/api/sru';
const OPEN_LIBRARY_ENDPOINT = 'https://openlibrary.org/search.json';
const GOOGLE_BOOKS_ENDPOINT = 'https://www.googleapis.com/books/v1/volumes';

const DEFAULT_USER_AGENT =
  'BookStackVisualizer/1.1 (+https://github.com/book-stack-visualizer)';

export class BookLookupService {
  /**
   * @param {object} options
   * @param {string | null} [options.cacheFile] 캐시 JSON 파일 경로 (null이면 메모리 캐시만 사용)
   * @param {typeof fetch} [options.fetchImpl] 테스트 주입용 fetch 구현체
   * @param {number} [options.retryDelayMs] 429/503 일시 오류 시 재시도 대기 시간(ms)
   */
  constructor({ cacheFile = null, fetchImpl = globalThis.fetch, retryDelayMs = 900 } = {}) {
    this.cacheFile = cacheFile;
    this.fetchImpl = fetchImpl;
    this.retryDelayMs = retryDelayMs;
    this.cache = null;
  }

  /**
   * 429/503 일시적 속도 제한 시 1회 백오프 재시도하는 fetch 헬퍼
   */
  async fetchWithRetry(url, init) {
    const res = await this.fetchImpl(url, init);
    if ((res.status === 429 || res.status === 503) && this.retryDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs));
      return this.fetchImpl(url, init);
    }
    return res;
  }

  /**
   * 캐시 키 생성 (ISBN 우선, 없으면 제목+저자 정규화 키)
   * @param {{ title?: string, author?: string, isbn?: string }} query
   * @returns {string}
   */
  buildCacheKey(query) {
    const cleanIsbn = String(query.isbn || '').replace(/[^0-9Xx]/g, '');
    if (cleanIsbn.length >= 10) {
      return `isbn:${cleanIsbn}`;
    }
    return `book:${normalizeBookKey(query.title || '')}:${normalizeBookKey(query.author || '')}`;
  }

  /**
   * 디스크에서 로컬 캐시를 로드합니다. (서버리스/읽기 전용 환경에서는 메모리 캐시로 초기화)
   */
  async loadCache() {
    if (this.cache !== null) return this.cache;
    if (!this.cacheFile) {
      this.cache = {};
      return this.cache;
    }
    try {
      const raw = await fs.readFile(this.cacheFile, 'utf8');
      this.cache = JSON.parse(raw);
    } catch {
      this.cache = {};
    }
    return this.cache;
  }

  /**
   * 현재 캐시를 디스크에 안전하게 저장합니다. (쓰기 불가 환경에서는 예외 없이 메모리 캐시 유지)
   */
  async saveCache() {
    if (this.cache === null || !this.cacheFile) return;
    try {
      await fs.mkdir(path.dirname(this.cacheFile), { recursive: true });
      await fs.writeFile(this.cacheFile, JSON.stringify(this.cache, null, 2), 'utf8');
    } catch {
      // 읽기 전용 파일시스템(Vercel 서버리스 등)에서는 메모리 캐시만 유지
    }
  }

  /**
   * 국립중앙도서관 ISBN 서지정보 OpenAPI를 호출합니다.
   * @param {{ title?: string, author?: string, isbn?: string }} query
   * @param {string} certKey 국립중앙도서관 인증키
   * @param {Set<string>} warnings 진단 경고 수집용 Set
   * @returns {Promise<object | null>}
   */
  async queryNationalLibrary(query, certKey, warnings) {
    const attempts = [];
    const cleanIsbn = String(query.isbn || '').replace(/[^0-9Xx]/g, '');

    if (cleanIsbn.length >= 10) {
      attempts.push({ isbn: cleanIsbn });
    }
    if (query.title && query.author) {
      attempts.push({ title: query.title, author: query.author });
    }
    if (query.title) {
      attempts.push({ title: query.title });
      const mainTitle = String(query.title).split(/[:：|\-—]+/)[0].trim();
      if (mainTitle && mainTitle !== String(query.title).trim()) {
        if (query.author) {
          attempts.push({ title: mainTitle, author: query.author });
        }
        attempts.push({ title: mainTitle });
      }
    }

    for (const paramsObj of attempts) {
      const params = new URLSearchParams({
        cert_key: certKey,
        result_style: 'json',
        page_no: '1',
        page_size: '10',
        ...paramsObj,
      });

      const url = `${NL_SEOJI_ENDPOINT}?${params.toString()}`;
      try {
        const res = await this.fetchImpl(url, {
          headers: { Accept: 'application/json' },
        });
        if (res.status === 401 || res.status === 403) {
          warnings.add('nl-auth-error');
          return null;
        }
        if (res.status === 429) {
          warnings.add('nl-rate-limit');
          return null;
        }
        if (!res.ok) continue;

        const data = await res.json();
        if (data?.errorCode || data?.resultCode === 'ERROR') {
          warnings.add('nl-auth-error');
          return null;
        }
        const best = selectBestNlDoc(data?.docs, query);
        if (best && (best.pages || best.heightMm)) {
          return best;
        }
      } catch {
        // 다음 검색 조합으로 폴백
      }
    }

    return null;
  }

  /**
   * 국립중앙도서관 국가서지 LOD SPARQL 엔드포인트로 국내 도서의 쪽수·판형을 무료 조회합니다. (API 키 불필요)
   * @param {{ title?: string, author?: string, publisher?: string, isbn?: string }} query
   * @returns {Promise<object | null>}
   */
  async queryNationalLibraryLod(query) {
    const escapeSparql = (str) =>
      String(str || '')
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/[\r\n]+/g, ' ')
        .trim();

    const cleanIsbn = String(query.isbn || '').replace(/[^0-9Xx]/g, '');
    const rawTitle = String(query.title || '').trim();
    const sparqlQueries = [];

    const prefixes = `
PREFIX dc: <http://purl.org/dc/elements/1.1/>
PREFIX dcterms: <http://purl.org/dc/terms/>
PREFIX bibo: <http://purl.org/ontology/bibo/>
PREFIX bf: <http://id.loc.gov/ontologies/bibframe/>
PREFIX nlon: <http://lod.nl.go.kr/ontology/>
`;

    // 1순위: ISBN 정확 일치 조회
    if (cleanIsbn.length >= 10) {
      const safeIsbn = escapeSparql(cleanIsbn);
      sparqlQueries.push(`${prefixes}
SELECT ?s ?title ?creator ?publisher ?extent ?isbn ?issued ?sub
WHERE {
  ?s bibo:isbn "${safeIsbn}" .
  BIND("${safeIsbn}" AS ?isbn)
  OPTIONAL { ?s dcterms:title ?title . }
  OPTIONAL { ?s dc:creator ?creator . }
  OPTIONAL { ?s dc:publisher ?publisher . }
  OPTIONAL { ?s bf:extent ?extent . }
  OPTIONAL { ?s dcterms:issued ?issued . }
  OPTIONAL { ?s nlon:remainderOfTitle ?sub . }
}
LIMIT 30`);
    }

    // 2순위: 제목 정확 일치 (전체 제목 -> 부제 제거 본제목 -> 공백 제거 변형)
    if (rawTitle) {
      const titleCandidates = [];
      const addCandidate = (t) => {
        const trimmed = t.trim();
        if (trimmed && !titleCandidates.includes(trimmed)) {
          titleCandidates.push(trimmed);
        }
      };

      addCandidate(rawTitle);
      const mainPart = rawTitle.split(/[:：|\-—]+/)[0];
      if (mainPart && mainPart.trim() !== rawTitle) {
        addCandidate(mainPart);
      }
      const noSpace = mainPart.replace(/\s+/g, '');
      if (noSpace && noSpace !== mainPart.trim() && noSpace.length >= 2) {
        addCandidate(noSpace);
      }

      for (const candidateTitle of titleCandidates) {
        const safeTitle = escapeSparql(candidateTitle);
        sparqlQueries.push(`${prefixes}
SELECT ?s ?title ?creator ?publisher ?extent ?isbn ?issued ?sub
WHERE {
  ?s a nlon:Book ;
     dcterms:title "${safeTitle}" ;
     bibo:isbn ?isbn .
  BIND("${safeTitle}" AS ?title)
  OPTIONAL { ?s dc:creator ?creator . }
  OPTIONAL { ?s dc:publisher ?publisher . }
  OPTIONAL { ?s bf:extent ?extent . }
  OPTIONAL { ?s dcterms:issued ?issued . }
  OPTIONAL { ?s nlon:remainderOfTitle ?sub . }
}
LIMIT 60`);
      }
    }

    for (const sparql of sparqlQueries) {
      const url = `${NL_LOD_SPARQL_ENDPOINT}?query=${encodeURIComponent(sparql)}&output=json`;
      try {
        const res = await this.fetchWithRetry(url, {
          headers: {
            Accept: 'application/sparql-results+json, application/json',
            'User-Agent': DEFAULT_USER_AGENT,
          },
        });
        if (!res.ok) continue;

        const payload = await res.json();
        const best = parseNlLodSparqlResponse(payload, query);
        if (best && (best.pages || best.heightMm)) {
          return best;
        }
      } catch {
        // 다음 쿼리 조합으로 폴백
      }
    }

    return null;
  }

  /**
   * 일본 openBD API를 호출해 ISBN 기준 쪽수·판형을 조회합니다. (API 키 불필요)
   * @param {{ title?: string, author?: string, isbn?: string }} query
   * @returns {Promise<object | null>}
   */
  async queryOpenBd(query) {
    const cleanIsbn = String(query.isbn || '').replace(/[^0-9Xx]/g, '');
    if (cleanIsbn.length < 10) {
      return null;
    }

    const url = `${OPENBD_ENDPOINT}?isbn=${encodeURIComponent(cleanIsbn)}`;
    try {
      const res = await this.fetchImpl(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': DEFAULT_USER_AGENT,
        },
      });
      if (!res.ok) return null;
      const payload = await res.json();
      return parseOpenBdResponse(payload, query);
    } catch {
      return null;
    }
  }

  /**
   * 일본 국립정보학연구소 CiNii Books OpenSearch & JSON-LD API를 호출합니다. (API 키 불필요)
   * 일본 원서의 제목·저자·ISBN 검색을 지원하며 쪽수(dcterms:extent)와 판형(cinii:size)을 제공합니다.
   * @param {{ title?: string, author?: string, isbn?: string }} query
   * @returns {Promise<object | null>}
   */
  async queryCiniiBooks(query) {
    const cleanIsbn = String(query.isbn || '').replace(/[^0-9Xx]/g, '');
    const attempts = [];

    if (cleanIsbn.length >= 10) {
      attempts.push({ isbn: cleanIsbn });
    }
    if (query.title && query.author) {
      attempts.push({ title: query.title, author: query.author });
    }
    if (query.title) {
      attempts.push({ title: query.title });
      const mainTitle = String(query.title).split(/[:：|\-—]+/)[0].trim();
      if (mainTitle && mainTitle !== String(query.title).trim()) {
        if (query.author) {
          attempts.push({ title: mainTitle, author: query.author });
        }
        attempts.push({ title: mainTitle });
      }
    }

    let sizeOnlyFallback = null;

    for (const paramsObj of attempts) {
      const params = new URLSearchParams({
        format: 'json',
        count: '8',
        ...paramsObj,
      });
      const url = `${CINII_BOOKS_ENDPOINT}?${params.toString()}`;
      try {
        const res = await this.fetchWithRetry(url, {
          headers: {
            Accept: 'application/json',
            'User-Agent': DEFAULT_USER_AGENT,
          },
        });
        if (!res.ok) continue;

        const searchPayload = await res.json();
        const candidates = selectBestCiniiItems(searchPayload, query).slice(0, 3);

        for (const candidate of candidates) {
          try {
            const detailRes = await this.fetchWithRetry(candidate.detailUrl, {
              headers: {
                Accept: 'application/json',
                'User-Agent': DEFAULT_USER_AGENT,
              },
            });
            if (!detailRes.ok) continue;
            const detailPayload = await detailRes.json();
            const parsed = parseCiniiDetailResponse(detailPayload, candidate, query);
            if (parsed && parsed.pages) {
              return parsed;
            }
            if (parsed && parsed.heightMm && !sizeOnlyFallback) {
              sizeOnlyFallback = parsed;
            }
          } catch {
            // 다음 후보 상세 조회 시도
          }
        }
      } catch {
        // 다음 검색 조합 시도
      }
    }

    return sizeOnlyFallback;
  }

  /**
   * 일본 국립국회도서관(NDL Search) SRU API(dcndl 스키마)를 호출합니다. (API 키 불필요)
   * @param {{ title?: string, author?: string, isbn?: string }} query
   * @param {Set<string>} warnings
   * @returns {Promise<object | null>}
   */
  async queryNdlSearch(query, warnings) {
    const cqlQueries = [];
    const cleanIsbn = String(query.isbn || '').replace(/[^0-9Xx]/g, '');
    const escapeCql = (s) => String(s || '').replace(/"/g, '').trim();
    const safeTitle = escapeCql(query.title);
    const safeAuthor = escapeCql(query.author);

    if (cleanIsbn.length >= 10) {
      cqlQueries.push(`isbn="${cleanIsbn}"`);
    }
    if (safeTitle && safeAuthor) {
      cqlQueries.push(`title="${safeTitle}" AND creator="${safeAuthor}" AND mediatype="books"`);
    }
    if (safeTitle) {
      cqlQueries.push(`title="${safeTitle}" AND mediatype="books"`);
    }

    for (const cql of cqlQueries) {
      const params = new URLSearchParams({
        operation: 'searchRetrieve',
        version: '1.2',
        recordSchema: 'dcndl',
        recordPacking: 'xml',
        onlyBib: 'true',
        maximumRecords: '10',
        query: cql,
      });
      const url = `${NDL_SRU_ENDPOINT}?${params.toString()}`;
      try {
        const res = await this.fetchWithRetry(url, {
          headers: {
            Accept: 'application/xml, text/xml',
            'User-Agent': DEFAULT_USER_AGENT,
          },
        });
        if (res.status === 503 || res.status === 429) {
          warnings.add('ndl-unavailable');
          return null;
        }
        if (!res.ok) continue;

        const xmlText = await res.text();
        if (xmlText.includes('<code>429</code>')) {
          warnings.add('ndl-unavailable');
          return null;
        }
        const best = parseNdlOpenSearchXml(xmlText, query);
        if (best && (best.pages || best.heightMm)) {
          return best;
        }
      } catch {
        // 다음 검색 조합으로 폴백
      }
    }

    return null;
  }

  /**
   * Open Library Search API를 호출해 무료 폴백으로 쪽수를 조회합니다. (API 키 불필요)
   * @param {{ title?: string, author?: string, isbn?: string }} query
   * @returns {Promise<object | null>}
   */
  async queryOpenLibrary(query) {
    const cleanIsbn = String(query.isbn || '').replace(/[^0-9Xx]/g, '');
    const attempts = [];

    if (cleanIsbn.length >= 10) {
      attempts.push({ isbn: cleanIsbn });
    }
    if (query.title && query.author) {
      attempts.push({ title: query.title, author: query.author });
    }
    if (query.title) {
      attempts.push({ title: query.title });
      const mainTitle = String(query.title).split(/[:：|\-—]+/)[0].trim();
      if (mainTitle && mainTitle !== String(query.title).trim()) {
        if (query.author) {
          attempts.push({ title: mainTitle, author: query.author });
        }
        attempts.push({ title: mainTitle });
      }
    }

    for (const paramsObj of attempts) {
      const params = new URLSearchParams({
        limit: '5',
        fields: 'title,author_name,publisher,isbn,number_of_pages_median,first_publish_year',
        ...paramsObj,
      });
      const url = `${OPEN_LIBRARY_ENDPOINT}?${params.toString()}`;
      try {
        const res = await this.fetchImpl(url, {
          headers: {
            Accept: 'application/json',
            'User-Agent': DEFAULT_USER_AGENT,
          },
        });
        if (!res.ok) continue;

        const payload = await res.json();
        const best = parseOpenLibraryResponse(payload, query);
        if (best && best.pages) {
          return best;
        }
      } catch {
        // 다음 쿼리 시도
      }
    }

    return null;
  }

  /**
   * Google Books API를 호출해 쪽수 및 크기를 조회합니다.
   * @param {{ title?: string, author?: string, isbn?: string }} query
   * @param {Set<string>} warnings
   * @param {string} [googleApiKey]
   * @returns {Promise<object | null>}
   */
  async queryGoogleBooks(query, warnings, googleApiKey = '') {
    const cleanIsbn = String(query.isbn || '').replace(/[^0-9Xx]/g, '');
    const searchQueries = [];

    if (cleanIsbn.length >= 10) {
      searchQueries.push(`isbn:${cleanIsbn}`);
    }
    if (query.title && query.author) {
      searchQueries.push(`intitle:${query.title}+inauthor:${query.author}`);
    }
    if (query.title) {
      searchQueries.push(query.title);
    }

    for (const q of searchQueries) {
      const params = new URLSearchParams({
        q,
        maxResults: '5',
        printType: 'books',
      });
      if (googleApiKey && googleApiKey.trim()) {
        params.set('key', googleApiKey.trim());
      }
      const url = `${GOOGLE_BOOKS_ENDPOINT}?${params.toString()}`;
      try {
        const res = await this.fetchImpl(url, {
          headers: { Accept: 'application/json' },
        });
        if (res.status === 429) {
          warnings.add('google-rate-limit');
          return null;
        }
        if (!res.ok) continue;

        const payload = await res.json();
        const best = parseGoogleBooksResponse(payload, query);
        if (best && best.pages) {
          return best;
        }
      } catch {
        // 다음 쿼리 시도
      }
    }

    return null;
  }

  /**
   * 단건 도서의 쪽수와 판형 크기를 로케일별 최적 제공자 순서로 조회합니다.
   * @param {{ title?: string, author?: string, isbn?: string }} query
   * @param {{ nlApiKey?: string, googleApiKey?: string, forceRefresh?: boolean }} [options]
   * @returns {Promise<object>}
   */
  async lookupBook(query, options = {}) {
    const cache = await this.loadCache();
    const cacheKey = this.buildCacheKey(query);

    if (!options.forceRefresh && cache[cacheKey]) {
      return { ...cache[cacheKey], cached: true, warnings: [] };
    }

    const locale = detectBookLocale(query);
    const nlKey = (options.nlApiKey || '').trim();
    const googleKey = (options.googleApiKey || '').trim();
    const warnings = new Set();

    // 로케일에 따른 조회 제공자 파이프라인 결정
    // - 국내 도서: 국립중앙도서관 국가서지 LOD(nl-lod) 무료 조회 (+ 선택적 nl-seoji)
    // - 일본 원서: openBD -> CiNii Books -> NDL SRU
    // - 영문 원서: Open Library -> 국가서지 LOD
    // - Google Books는 키 없이 호출 시 항상 429 한도 초과가 발생하므로 GOOGLE_BOOKS_API_KEY가 있을 때만 사용
    const pipeline = [];
    if (locale === 'ja' || locale === 'cjk') {
      pipeline.push('openbd', 'cinii-books', 'ndl-search');
      if (nlKey) pipeline.push('nl-seoji');
      pipeline.push('nl-lod', 'open-library');
    } else if (locale === 'ko') {
      if (nlKey) pipeline.push('nl-seoji');
      pipeline.push('nl-lod', 'open-library');
    } else {
      pipeline.push('open-library');
      if (nlKey) pipeline.push('nl-seoji');
      pipeline.push('nl-lod');
    }
    if (googleKey) {
      pipeline.push('google-books');
    }

    let result = null;
    for (const provider of pipeline) {
      if (provider === 'nl-seoji') {
        result = await this.queryNationalLibrary(query, nlKey, warnings);
      } else if (provider === 'nl-lod') {
        result = await this.queryNationalLibraryLod(query);
      } else if (provider === 'openbd') {
        result = await this.queryOpenBd(query);
      } else if (provider === 'cinii-books') {
        result = await this.queryCiniiBooks(query);
      } else if (provider === 'ndl-search') {
        result = await this.queryNdlSearch(query, warnings);
      } else if (provider === 'open-library') {
        result = await this.queryOpenLibrary(query);
      } else if (provider === 'google-books') {
        result = await this.queryGoogleBooks(query, warnings, googleKey);
      }

      if (result) break;
    }

    if (result) {
      cache[cacheKey] = result;
      await this.saveCache();
      return { ...result, cached: false, warnings: [...warnings] };
    }

    if (locale === 'ko' && !nlKey) {
      warnings.add('nl-key-missing');
    }

    return {
      title: query.title || '',
      author: query.author || '',
      publisher: '',
      isbn: query.isbn || '',
      pages: null,
      heightMm: null,
      widthMm: null,
      source: 'not-found',
      locale,
      cached: false,
      warnings: [...warnings],
    };
  }
}
