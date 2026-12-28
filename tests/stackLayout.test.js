import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  estimateThicknessMm,
  computeStackLayout,
} from '../src/core/stackLayout.js';

describe('책상 위 책탑 레이아웃 엔진 (stackLayout)', () => {
  it('쪽수로부터 책의 물리적 추정 두께(mm)를 계산한다', () => {
    assert.ok(estimateThicknessMm(300) > estimateThicknessMm(150));
    assert.ok(estimateThicknessMm(0) >= 8);
  });

  it('쪽수가 많은 책이 더 두껍고, 판형이 큰 책이 더 가로로 길게 배치된다', () => {
    const books = [
      { id: '1', title: '인간실격', pages: 204, heightMm: 188, spineColor: '#d9d4cc' },
      { id: '2', title: '시대예보: 수고인류의 시간', pages: 320, heightMm: 225, spineColor: '#2c4a7c' },
      { id: '3', title: '변신', pages: 120, heightMm: 198, spineColor: '#b94e3a' },
    ];

    const layout = computeStackLayout(books, {
      thicknessScale: 1,
      naturalJitter: true,
    });

    assert.equal(layout.items.length, 3);
    const [b1, b2, b3] = layout.items;

    // 쪽수 비례 두께 검증
    assert.ok(b2.heightPx > b1.heightPx);
    assert.ok(b1.heightPx > b3.heightPx);

    // 판형 비례 가로 길이 검증
    assert.ok(b2.widthPx > b3.widthPx);
    assert.ok(b3.widthPx > b1.widthPx);

    // 아래에서 위로 틈 없이 정확히 쌓였는지 검증 (index 0이 가장 아래 책상에 맞닿음)
    assert.equal(b1.y + b1.heightPx, layout.deskY);
    assert.equal(b2.y + b2.heightPx, b1.y);
    assert.equal(b3.y + b3.heightPx, b2.y);

    // 통계 검증
    assert.equal(layout.stats.totalBooks, 3);
    assert.equal(layout.stats.totalPages, 644);
    assert.ok(layout.stats.estimatedHeightCm > 3);
  });

  it('반듯하게 정렬 옵션(naturalJitter: false)에서는 좌우 오프셋이 0이 된다', () => {
    const books = [
      { id: '1', title: '책 A', pages: 200, heightMm: 210 },
      { id: '2', title: '책 B', pages: 250, heightMm: 210 },
    ];

    const layout = computeStackLayout(books, { naturalJitter: false });
    assert.equal(layout.items[0].offsetX, 0);
    assert.equal(layout.items[1].offsetX, 0);
  });
});
