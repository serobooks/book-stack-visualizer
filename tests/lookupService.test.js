import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { BookLookupService } from '../src/server/lookupService.js';

describe('도서 메타데이터 조회 서비스 (lookupService)', () => {
  let tempDir;
  let cacheFile;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'book-stack-test-'));
    cacheFile = path.join(tempDir, 'book-cache.json');
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('국립중앙도서관 API 키가 있으면 공식 서지정보 API에서 쪽수와 판형을 조회하고 캐시한다', async () => {
    let fetchCount = 0;
    const mockFetch = async (url) => {
      fetchCount += 1;
      assert.ok(url.includes('www.nl.go.kr/seoji/SearchApi.do'));
      assert.ok(url.includes('cert_key=TEST_KEY'));
      return {
        ok: true,
        async json() {
          return {
            TOTAL_COUNT: '1',
            docs: [
              {
                TITLE: '인간실격',
                AUTHOR: '다자이 오사무 지음',
                PUBLISHER: '민음사',
                EA_ISBN: '9788937461033',
                PAGE: '204 p.',
                BOOK_SIZE: '198 mm',
              },
            ],
          };
        },
      };
    };

    const service = new BookLookupService({
      cacheFile,
      fetchImpl: mockFetch,
    });

    const first = await service.lookupBook(
      { title: '인간실격', author: '다자이 오사무' },
      { nlApiKey: 'TEST_KEY' },
    );
    assert.equal(first.pages, 204);
    assert.equal(first.heightMm, 198);
    assert.equal(first.source, 'nl-seoji');
    assert.equal(fetchCount, 1);

    // 두 번째 조회는 캐시 히트되어 외부 fetch를 호출하지 않는다
    const second = await service.lookupBook(
      { title: '인간실격', author: '다자이 오사무' },
      { nlApiKey: 'TEST_KEY' },
    );
    assert.equal(second.pages, 204);
    assert.equal(second.cached, true);
    assert.equal(fetchCount, 1);
  });

  it('국립중앙도서관 API 키가 없어도 국가서지 LOD SPARQL로 국내 도서의 쪽수와 판형을 무료 조회한다', async () => {
    const mockFetch = async (url) => {
      assert.ok(url.includes('lod.nl.go.kr/sparql'));
      return {
        ok: true,
        async json() {
          return {
            results: {
              bindings: [
                {
                  s: { value: 'http://lod.nl.go.kr/resource/KMO202136434' },
                  title: { value: '모순' },
                  creator: { value: '양귀자' },
                  publisher: { value: '쓰다' },
                  isbn: { value: '9788998441104' },
                  issued: { value: '2021' },
                  extent: { value: '307 p' },
                },
                {
                  s: { value: 'http://lod.nl.go.kr/resource/KMO202136434' },
                  title: { value: '모순' },
                  creator: { value: '양귀자' },
                  publisher: { value: '쓰다' },
                  isbn: { value: '9788998441104' },
                  issued: { value: '2021' },
                  extent: { value: '19 cm' },
                },
              ],
            },
          };
        },
      };
    };

    const service = new BookLookupService({
      cacheFile,
      fetchImpl: mockFetch,
    });

    const result = await service.lookupBook({ title: '모순', author: '양귀자' }, {});
    assert.equal(result.pages, 307);
    assert.equal(result.heightMm, 190);
    assert.equal(result.isbn, '9788998441104');
    assert.equal(result.source, 'nl-lod');
    assert.deepEqual(result.warnings, []);
  });

  it('Google API 키가 없으면 영어·국내 도서 미조회 시에도 Google Books를 호출하지 않아 429 경고가 뜨지 않는다', async () => {
    const calledUrls = [];
    const mockFetch = async (url) => {
      calledUrls.push(url);
      if (url.includes('lod.nl.go.kr/sparql')) {
        return {
          ok: true,
          async json() {
            return { results: { bindings: [] } };
          },
        };
      }
      if (url.includes('openlibrary.org')) {
        return {
          ok: true,
          async json() {
            return { docs: [] };
          },
        };
      }
      throw new Error(`키 없이 Google Books가 호출되면 안 됩니다: ${url}`);
    };

    const service = new BookLookupService({
      cacheFile,
      fetchImpl: mockFetch,
      retryDelayMs: 0,
    });

    const enResult = await service.lookupBook({ title: 'Unknown English Book', author: 'Nobody' }, {});
    assert.equal(enResult.source, 'not-found');
    assert.equal(enResult.warnings.includes('google-rate-limit'), false);
    assert.equal(calledUrls.some((u) => u.includes('googleapis.com')), false);
  });

  it('GOOGLE_BOOKS_API_KEY를 명시적으로 제공한 경우에만 Google Books 폴백을 호출한다', async () => {
    const mockFetch = async (url) => {
      if (url.includes('lod.nl.go.kr/sparql')) {
        return {
          ok: true,
          async json() {
            return { results: { bindings: [] } };
          },
        };
      }
      if (url.includes('openlibrary.org')) {
        return {
          ok: true,
          async json() {
            return { docs: [] };
          },
        };
      }
      assert.ok(url.includes('www.googleapis.com/books/v1/volumes'));
      assert.ok(url.includes('key=MY_GOOGLE_KEY'));
      return {
        ok: true,
        async json() {
          return {
            items: [
              {
                volumeInfo: {
                  title: '변신',
                  authors: ['프란츠 카프카'],
                  publisher: '민음사',
                  pageCount: 144,
                },
              },
            ],
          };
        },
      };
    };

    const service = new BookLookupService({
      cacheFile,
      fetchImpl: mockFetch,
    });

    const result = await service.lookupBook(
      { title: '변신', author: '카프카' },
      { googleApiKey: 'MY_GOOGLE_KEY' },
    );
    assert.equal(result.pages, 144);
    assert.equal(result.source, 'google-books');
  });

  it('일본 원서는 API 키 없이 CiNii Books로 쪽수와 판형을 우선 조회하고 실패 시 NDL로 폴백한다', async () => {
    const calledUrls = [];
    const mockFetch = async (url, init) => {
      calledUrls.push(url);
      if (url.includes('api.openbd.jp')) {
        return {
          ok: true,
          async json() {
            return [null];
          },
        };
      }
      if (url.includes('ci.nii.ac.jp/books/opensearch/search')) {
        return {
          ok: true,
          async json() {
            return {
              '@graph': [
                {
                  items: [
                    {
                      title: 'コンビニ人間',
                      'dc:creator': '村田沙耶香著',
                      'dc:publisher': ['文藝春秋'],
                      'rdfs:seeAlso': { '@id': 'https://ci.nii.ac.jp/ncid/BB21700034.json' },
                      'dcterms:hasPart': [{ '@id': 'urn:isbn:9784163906188' }],
                      'cinii:ownerCount': '662',
                    },
                  ],
                },
              ],
            };
          },
        };
      }
      if (url.includes('ci.nii.ac.jp/ncid/BB21700034.json')) {
        return {
          ok: true,
          async json() {
            return {
              '@graph': [
                {
                  'dc:title': [{ '@value': 'コンビニ人間' }],
                  'dc:creator': '村田沙耶香著',
                  'dc:publisher': [{ '@value': '文藝春秋' }],
                  'dcterms:extent': '151p',
                  'cinii:size': '20cm',
                },
              ],
            };
          },
        };
      }
      if (url.includes('ndlsearch.ndl.go.jp/api/sru') || url.includes('ndlsearch.ndl.go.jp/api/opensearch')) {
        assert.ok(init?.headers?.['User-Agent'], 'NDL 요청에는 User-Agent 헤더가 포함되어야 한다');
        return {
          ok: true,
          async text() {
            return `<searchRetrieveResponse><records><record><recordData>
              <dcndl:BibResource>
                <dcterms:title>コンビニ人間</dcterms:title>
                <dc:creator>村田沙耶香</dc:creator>
                <dc:publisher>文藝春秋</dc:publisher>
                <dcterms:identifier xsi:type="dcndl:ISBN">978-4-16-791130-0</dcterms:identifier>
                <dcterms:extent>164p ; 15cm</dcterms:extent>
              </dcndl:BibResource>
            </recordData></record></records></searchRetrieveResponse>`;
          },
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const service = new BookLookupService({
      cacheFile,
      fetchImpl: mockFetch,
    });

    const result = await service.lookupBook({
      title: 'コンビニ人間',
      author: '村田沙耶香',
      isbn: '9784167911300',
    });

    assert.equal(result.pages, 151);
    assert.equal(result.heightMm, 200);
    assert.equal(result.source, 'cinii-books');
    assert.ok(calledUrls.some((u) => u.includes('api.openbd.jp')));
    assert.ok(calledUrls.some((u) => u.includes('ci.nii.ac.jp/books/opensearch/search')));
  });

  it('Google Books 키 사용 시 429 한도 초과가 반환되면 상세 실패 사유(warnings)를 반환한다', async () => {
    const mockFetch = async (url) => {
      if (url.includes('lod.nl.go.kr/sparql')) {
        return {
          ok: true,
          async json() {
            return { results: { bindings: [] } };
          },
        };
      }
      if (url.includes('openlibrary.org')) {
        return {
          ok: true,
          async json() {
            return { docs: [] };
          },
        };
      }
      return {
        ok: false,
        status: 429,
        async json() {
          return { error: { code: 429, message: 'Quota exceeded' } };
        },
      };
    };

    const service = new BookLookupService({
      cacheFile,
      fetchImpl: mockFetch,
      retryDelayMs: 0,
    });

    const result = await service.lookupBook(
      { title: '존재하지않는희귀책', author: '미상' },
      { googleApiKey: 'EXHAUSTED_KEY' },
    );
    assert.equal(result.source, 'not-found');
    assert.equal(result.pages, null);
    assert.ok(Array.isArray(result.warnings));
    assert.ok(result.warnings.includes('nl-key-missing'));
    assert.ok(result.warnings.includes('google-rate-limit'));
  });

  it('읽기 전용 파일시스템 등 캐시 파일 저장이 불가능해도 메모리 캐시로 정상 동작한다', async () => {
    const service = new BookLookupService({
      cacheFile: null,
      fetchImpl: async () => ({
        ok: true,
        async json() {
          return {
            docs: [
              {
                title: 'Cosmos',
                author_name: ['Carl Sagan'],
                number_of_pages_median: 396,
              },
            ],
          };
        },
      }),
    });

    const first = await service.lookupBook({ title: 'Cosmos', author: 'Carl Sagan' });
    const second = await service.lookupBook({ title: 'Cosmos', author: 'Carl Sagan' });
    assert.equal(first.pages, 396);
    assert.equal(first.source, 'open-library');
    assert.equal(second.cached, true);
  });
});
