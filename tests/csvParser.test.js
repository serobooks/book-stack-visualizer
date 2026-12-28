import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCsvRows,
  parseNotionBooksCsv,
  normalizeBookKey,
  matchCoverToBook,
} from '../src/core/csvParser.js';

describe('노션 CSV 파서 (csvParser)', () => {
  it('UTF-8 BOM과 따옴표 내 쉼표·줄바꿈·이중 따옴표를 정확히 파싱한다', () => {
    const csv =
      '\uFEFF제목,저자,메모\n' +
      '"시대예보: 핵개인, 그리고 수고인류",송길영,"정말 ""좋았던"" 책\n추천!"\n' +
      '인간실격,다자이 오사무,고전';

    const rows = parseCsvRows(csv);
    assert.equal(rows.length, 3);
    assert.deepEqual(rows[0], ['제목', '저자', '메모']);
    assert.equal(rows[1][0], '시대예보: 핵개인, 그리고 수고인류');
    assert.equal(rows[1][2], '정말 "좋았던" 책\n추천!');
    assert.equal(rows[2][0], '인간실격');
  });

  it('노션 테이블의 한글 컬럼명을 자동으로 인식해 도서 객체로 변환한다', () => {
    const csv = [
      '도서명,작가,출판사,쪽수,완독일,ISBN,한줄평',
      '인간실격,다자이 오사무,민음사,204쪽,2026-01-15,9788937461033,먹먹한 여운',
      '변신,프란츠 카프카,민음사,,2026-03-02,,벌레가 된 아침',
    ].join('\n');

    const books = parseNotionBooksCsv(csv);
    assert.equal(books.length, 2);
    assert.equal(books[0].title, '인간실격');
    assert.equal(books[0].author, '다자이 오사무');
    assert.equal(books[0].publisher, '민음사');
    assert.equal(books[0].pages, 204);
    assert.equal(books[0].readDate, '2026-01-15');
    assert.equal(books[0].isbn, '9788937461033');
    assert.equal(books[0].memo, '먹먹한 여운');

    assert.equal(books[1].title, '변신');
    assert.equal(books[1].pages, null);
  });

  it('영문 노션 컬럼명(Name, Author, Pages, Date)도 인식한다', () => {
    const csv = [
      'Name,Author,Pages,Date',
      'The Metamorphosis,Franz Kafka,128,2026-04-10',
    ].join('\n');

    const books = parseNotionBooksCsv(csv);
    assert.equal(books.length, 1);
    assert.equal(books[0].title, 'The Metamorphosis');
    assert.equal(books[0].author, 'Franz Kafka');
    assert.equal(books[0].pages, 128);
    assert.equal(books[0].readDate, '2026-04-10');
  });

  it('빈 행이나 제목이 비어 있는 행은 무시한다', () => {
    const csv = '제목,저자\n\n  ,홍길동\n변신,카프카\n';
    const books = parseNotionBooksCsv(csv);
    assert.equal(books.length, 1);
    assert.equal(books[0].title, '변신');
  });

  it('파일명에서 확장자·공백·특수문자를 제거하고 표지 PNG를 도서에 매칭한다', () => {
    assert.equal(
      normalizeBookKey('시대예보_ 수고인류의 시간.png'),
      '시대예보수고인류의시간',
    );

    const coverFiles = [
      { fileName: '인간실격.png', url: 'blob:1' },
      { fileName: '시대예보_수고인류의시간.png', url: 'blob:2' },
      { fileName: '03_변신_카프카.png', url: 'blob:3' },
    ];

    const matched1 = matchCoverToBook('시대예보: 수고인류의 시간', coverFiles);
    assert.equal(matched1?.fileName, '시대예보_수고인류의시간.png');

    const matched2 = matchCoverToBook('변신', coverFiles);
    assert.equal(matched2?.fileName, '03_변신_카프카.png');

    const matchedNone = matchCoverToBook('존재하지 않는 책', coverFiles);
    assert.equal(matchedNone, null);
  });

  it('일본어(히라가나·가타카나·한자) 제목도 정규화 키를 유지하고 표지 PNG를 매칭한다', () => {
    assert.equal(normalizeBookKey('コンビニ人間.png'), 'コンビニ人間');
    assert.equal(normalizeBookKey('人間失格 (新潮文庫).png'), '人間失格新潮文庫');

    const coverFiles = [
      { fileName: 'コンビニ人間.png', url: 'blob:jp1' },
      { fileName: '01_人間失格_太宰治.png', url: 'blob:jp2' },
    ];

    assert.equal(matchCoverToBook('コンビニ人間', coverFiles)?.fileName, 'コンビニ人間.png');
    assert.equal(matchCoverToBook('人間失格', coverFiles)?.fileName, '01_人間失格_太宰治.png');
  });
});
