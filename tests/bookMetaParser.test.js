import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parsePageCount,
  parseBookSize,
  detectBookLocale,
  selectBestNlDoc,
  parseNlLodSparqlResponse,
  parseOpenBdResponse,
  selectBestCiniiItems,
  parseCiniiDetailResponse,
  parseNdlOpenSearchXml,
  parseOpenLibraryResponse,
  parseGoogleBooksResponse,
} from '../src/core/bookMetaParser.js';

describe('도서 서지정보 파서 (bookMetaParser)', () => {
  it('다양한 형식의 쪽수 문자열에서 본문 페이지 수를 추출한다', () => {
    assert.equal(parsePageCount('352 p.'), 352);
    assert.equal(parsePageCount('xii, 248쪽'), 248);
    assert.equal(parsePageCount('16, 412 p. : 삽화'), 412);
    assert.equal(parsePageCount('192'), 192);
    assert.equal(parsePageCount(''), null);
    assert.equal(parsePageCount(null), null);
  });

  it('국립중앙도서관 BOOK_SIZE 문자열에서 세로(높이)·가로(폭) mm를 추출한다', () => {
    assert.deepEqual(parseBookSize('225 mm'), { heightMm: 225, widthMm: 153 });
    assert.deepEqual(parseBookSize('128*188mm'), { heightMm: 188, widthMm: 128 });
    assert.deepEqual(parseBookSize('152 × 225 mm'), { heightMm: 225, widthMm: 152 });
    assert.deepEqual(parseBookSize('21cm'), { heightMm: 210, widthMm: 143 });
    assert.equal(parseBookSize(''), null);
  });

  it('여러 검색 결과 중 제목·저자 일치도와 쪽수 유무를 종합해 최적 도서를 선택한다', () => {
    const docs = [
      {
        TITLE: '인간실격 (요약본)',
        AUTHOR: '편집부',
        PUBLISHER: '테스트출판',
        PAGE: '',
        BOOK_SIZE: '',
        EA_ISBN: '9780000000001',
      },
      {
        TITLE: '인간 실격',
        AUTHOR: '다자이 오사무 지음 ; 김춘미 옮김',
        PUBLISHER: '민음사',
        PAGE: '204 p.',
        BOOK_SIZE: '198 mm',
        EA_ISBN: '9788937461033',
      },
    ];

    const best = selectBestNlDoc(docs, { title: '인간실격', author: '다자이 오사무' });
    assert.ok(best);
    assert.equal(best.pages, 204);
    assert.equal(best.heightMm, 198);
    assert.equal(best.isbn, '9788937461033');
    assert.equal(best.source, 'nl-seoji');
  });

  it('Google Books API 응답에서 쪽수와 판형 정보를 파싱한다', () => {
    const payload = {
      items: [
        {
          volumeInfo: {
            title: '변신',
            authors: ['프란츠 카프카'],
            publisher: '민음사',
            pageCount: 144,
            dimensions: { height: '19.50 cm', width: '12.50 cm' },
            industryIdentifiers: [{ type: 'ISBN_13', identifier: '9788937460043' }],
          },
        },
      ],
    };

    const result = parseGoogleBooksResponse(payload, { title: '변신', author: '카프카' });
    assert.ok(result);
    assert.equal(result.pages, 144);
    assert.equal(result.heightMm, 195);
    assert.equal(result.widthMm, 125);
    assert.equal(result.source, 'google-books');
  });

  it('ISBN 및 제목 문자로 도서 로케일(ko, ja, cjk, global)을 정확히 판별한다', () => {
    assert.equal(detectBookLocale({ isbn: '978-4-16-791130-0', title: '편의점 인간' }), 'ja');
    assert.equal(detectBookLocale({ isbn: '978-89-374-6103-3', title: 'No Longer Human' }), 'ko');
    assert.equal(detectBookLocale({ title: 'コンビニ人間', author: '村田沙耶香' }), 'ja');
    assert.equal(detectBookLocale({ title: '인간실격', author: '다자이 오사무' }), 'ko');
    assert.equal(detectBookLocale({ title: '人間失格', author: '太宰治' }), 'cjk');
    assert.equal(detectBookLocale({ title: 'Cosmos', author: 'Carl Sagan' }), 'global');
  });

  it('openBD JSON 응답에서 ONIX 쪽수(Extent)와 판형 크기(Measure)를 추출한다', () => {
    const payload = [
      {
        onix: {
          DescriptiveDetail: {
            Extent: [
              { ExtentType: '11', ExtentValue: '164', ExtentUnit: '03' },
            ],
            Measure: [
              { MeasureType: '01', Measurement: '152', MeasureUnitCode: 'mm' },
              { MeasureType: '02', Measurement: '106', MeasureUnitCode: 'mm' },
            ],
          },
        },
        summary: {
          isbn: '9784167911300',
          title: 'コンビニ人間',
          author: '村田沙耶香／著',
          publisher: '文藝春秋',
          pubdate: '201809',
          cover: 'https://cover.openbd.jp/9784167911300.jpg',
        },
      },
    ];

    const result = parseOpenBdResponse(payload, { isbn: '9784167911300' });
    assert.ok(result);
    assert.equal(result.title, 'コンビニ人間');
    assert.equal(result.pages, 164);
    assert.equal(result.heightMm, 152);
    assert.equal(result.widthMm, 106);
    assert.equal(result.source, 'openbd');
  });

  it('일본 국립국회도서관(NDL Search) OpenSearch XML에서 쪽수와 판형을 추출한다', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
      <channel>
        <item>
          <title>コンビニ人間</title>
          <dc:title>コンビニ人間</dc:title>
          <dc:creator>村田沙耶香 著</dc:creator>
          <dc:publisher>文藝春秋</dc:publisher>
          <dc:identifier xsi:type="dcndl:ISBN">978-4-16-390618-8</dc:identifier>
          <dc:extent>151p ; 19cm</dc:extent>
        </item>
        <item>
          <title>コンビニ人間 (요약)</title>
          <dc:title>コンビニ人間 (요약)</dc:title>
          <dc:creator>編集部</dc:creator>
        </item>
      </channel>
    </rss>`;

    const result = parseNdlOpenSearchXml(xml, { title: 'コンビニ人間', author: '村田沙耶香' });
    assert.ok(result);
    assert.equal(result.title, 'コンビニ人間');
    assert.equal(result.pages, 151);
    assert.equal(result.heightMm, 190);
    assert.equal(result.isbn, '9784163906188');
    assert.equal(result.source, 'ndl-search');

    // NDL SRU (dcndl) XML 응답도 동일하게 파싱한다
    const sruXml = `<?xml version="1.0" encoding="UTF-8"?>
    <searchRetrieveResponse xmlns="http://www.loc.gov/zing/srw/">
      <records>
        <record>
          <recordData>
            <rdf:RDF xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcndl="http://ndl.go.jp/dcndl/terms/">
              <dcndl:BibResource>
                <dcterms:title>コンビニ人間</dcterms:title>
                <dc:creator>村田沙耶香 著</dc:creator>
                <dcterms:publisher><foaf:Agent><foaf:name>文藝春秋</foaf:name></foaf:Agent></dcterms:publisher>
                <dcterms:extent>164p ; 15cm</dcterms:extent>
                <dcterms:identifier xsi:type="dcndl:ISBN">978-4-16-791130-0</dcterms:identifier>
              </dcndl:BibResource>
            </rdf:RDF>
          </recordData>
        </record>
      </records>
    </searchRetrieveResponse>`;

    const sruResult = parseNdlOpenSearchXml(sruXml, { title: 'コンビニ人間', author: '村田沙耶香' });
    assert.ok(sruResult);
    assert.equal(sruResult.pages, 164);
    assert.equal(sruResult.heightMm, 150);
    assert.equal(sruResult.isbn, '9784167911300');
    assert.equal(sruResult.source, 'ndl-search');
  });

  it('Open Library 검색 응답에서 중앙 쪽수(number_of_pages_median)와 도서 정보를 추출한다', () => {
    const payload = {
      docs: [
        {
          title: 'Cosmos',
          author_name: ['Carl Sagan'],
          publisher: ['Random House'],
          isbn: ['9780345539434'],
          number_of_pages_median: 396,
        },
      ],
    };

    const result = parseOpenLibraryResponse(payload, { title: 'Cosmos', author: 'Carl Sagan' });
    assert.ok(result);
    assert.equal(result.pages, 396);
    assert.equal(result.author, 'Carl Sagan');
    assert.equal(result.isbn, '9780345539434');
    assert.equal(result.source, 'open-library');

    // 제목 일부만 겹치고 저자가 전혀 다른 책은 오매칭하지 않는다
    const wrongPayload = {
      docs: [
        {
          title: '모순 수업',
          author_name: ['최 인호'],
          number_of_pages_median: 355,
        },
      ],
    };
    const wrongResult = parseOpenLibraryResponse(wrongPayload, {
      title: '모순',
      author: '양귀자',
    });
    assert.equal(wrongResult, null);
  });

  it('CiNii Books 검색 결과에서 일본 원서(제목 일치·일본 ISBN·소장 도서관 수)를 우선 선택하고 상세 JSON에서 쪽수·판형을 추출한다', () => {
    const searchPayload = {
      '@graph': [
        {
          items: [
            {
              title: '成濑要征服世界',
              'dc:creator': '宫岛未奈',
              'rdfs:seeAlso': { '@id': 'https://ci.nii.ac.jp/ncid/CN0001.json' },
              'dcterms:hasPart': [{ '@id': 'urn:isbn:9787532700001' }],
              'cinii:ownerCount': '3',
            },
            {
              title: '成瀬は天下を取りにいく',
              'dc:creator': '宮島未奈著',
              'dc:publisher': ['新潮社'],
              'rdfs:seeAlso': { '@id': 'https://ci.nii.ac.jp/ncid/BD01234567.json' },
              'dcterms:hasPart': [{ '@id': 'urn:isbn:9784103549512' }],
              'cinii:ownerCount': '420',
            },
          ],
        },
      ],
    };

    const ranked = selectBestCiniiItems(searchPayload, {
      title: '成瀬は天下を取りにいく',
      author: '宮島未奈',
    });
    assert.ok(ranked.length >= 1);
    assert.equal(ranked[0].detailUrl, 'https://ci.nii.ac.jp/ncid/BD01234567.json');
    assert.equal(ranked[0].isbn, '9784103549512');

    const detailPayload = {
      '@graph': [
        {
          'dc:title': [{ '@value': '成瀬は天下を取りにいく' }],
          'dc:creator': '宮島未奈著',
          'dc:publisher': [{ '@value': '新潮社' }],
          'dcterms:extent': '219p',
          'cinii:size': '19cm',
          'dc:date': '2023',
        },
      ],
    };

    const parsed = parseCiniiDetailResponse(detailPayload, ranked[0], {
      title: '成瀬は天下を取りにいく',
      author: '宮島未奈',
    });
    assert.ok(parsed);
    assert.equal(parsed.pages, 219);
    assert.equal(parsed.heightMm, 190);
    assert.equal(parsed.isbn, '9784103549512');
    assert.equal(parsed.publisher, '新潮社');
    assert.equal(parsed.source, 'cinii-books');
  });

  it('국립중앙도서관 국가서지 LOD SPARQL 응답을 도서별로 그룹핑해 부제·저자 일치 최선의 쪽수와 판형을 추출한다', () => {
    const payload = {
      results: {
        bindings: [
          {
            s: { value: 'http://lod.nl.go.kr/resource/KMO202300001' },
            title: { value: '시대예보' },
            sub: { value: '핵개인의 시대' },
            creator: { value: '송길영' },
            publisher: { value: '교보문고' },
            isbn: { value: '9791170610359' },
            issued: { value: '2023' },
            extent: { value: '338 p' },
          },
          {
            s: { value: 'http://lod.nl.go.kr/resource/KMO202300001' },
            title: { value: '시대예보' },
            sub: { value: '핵개인의 시대' },
            creator: { value: '송길영' },
            publisher: { value: '교보문고' },
            isbn: { value: '9791170610359' },
            issued: { value: '2023' },
            extent: { value: '19 cm' },
          },
          {
            s: { value: 'http://lod.nl.go.kr/resource/KMO202600002' },
            title: { value: '시대예보' },
            sub: { value: '수고인류의 시간' },
            creator: { value: '송길영' },
            publisher: { value: '교보문고' },
            isbn: { value: '9791170614166' },
            issued: { value: '2026' },
            extent: { value: '319 p' },
          },
          {
            s: { value: 'http://lod.nl.go.kr/resource/KMO202600002' },
            title: { value: '시대예보' },
            sub: { value: '수고인류의 시간' },
            creator: { value: '송길영' },
            publisher: { value: '교보문고' },
            isbn: { value: '9791170614166' },
            issued: { value: '2026' },
            extent: { value: '19 cm' },
          },
        ],
      },
    };

    const result = parseNlLodSparqlResponse(payload, {
      title: '시대예보: 수고인류의 시간',
      author: '송길영',
      publisher: '교보문고',
    });

    assert.ok(result);
    assert.equal(result.pages, 319);
    assert.equal(result.heightMm, 190);
    assert.equal(result.isbn, '9791170614166');
    assert.equal(result.source, 'nl-lod');
  });
});
