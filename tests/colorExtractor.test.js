import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractDominantColorFromRgba,
  getContrastTextColor,
  getFallbackSpineColor,
} from '../src/core/colorExtractor.js';

describe('표지 대표 색상 추출기 (colorExtractor)', () => {
  it('흰 여백이 많더라도 채도가 높은 핵심 표지 색상을 대표 색으로 추출한다', () => {
    // 70% 흰색 배경 + 30% 선명한 코발트 블루(30, 90, 210)
    const pixelCount = 100;
    const rgba = new Uint8ClampedArray(pixelCount * 4);
    for (let i = 0; i < pixelCount; i += 1) {
      const offset = i * 4;
      if (i < 70) {
        rgba[offset] = 250;
        rgba[offset + 1] = 250;
        rgba[offset + 2] = 250;
        rgba[offset + 3] = 255;
      } else {
        rgba[offset] = 30;
        rgba[offset + 1] = 90;
        rgba[offset + 2] = 210;
        rgba[offset + 3] = 255;
      }
    }

    const hex = extractDominantColorFromRgba(rgba);
    assert.match(hex, /^#[0-9a-f]{6}$/i);
    // 파란색 계열(B > R, B > G)인지 검증
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    assert.ok(b > r + 80 && b > g + 40, `추출 색상(${hex})이 파란색 계열이어야 합니다`);
  });

  it('완전 무채색(크림/화이트) 표지일 때도 안정적으로 색상을 반환한다', () => {
    const rgba = new Uint8ClampedArray(40 * 4);
    for (let i = 0; i < 40; i += 1) {
      rgba[i * 4] = 235;
      rgba[i * 4 + 1] = 232;
      rgba[i * 4 + 2] = 224;
      rgba[i * 4 + 3] = 255;
    }

    const hex = extractDominantColorFromRgba(rgba);
    assert.match(hex, /^#[0-9a-f]{6}$/i);
  });

  it('배경 명도에 따라 가독성 높은 대비 글자색(흰색 또는 진한 먹색)을 선택한다', () => {
    assert.equal(getContrastTextColor('#1b2a49'), '#f8fafc');
    assert.equal(getContrastTextColor('#f4e8c1'), '#1e1b18');
  });

  it('동일한 제목에 대해 항상 동일한 폴백 책등 색상을 반환한다', () => {
    const c1 = getFallbackSpineColor('인간실격');
    const c2 = getFallbackSpineColor('인간실격');
    assert.equal(c1, c2);
    assert.match(c1, /^#[0-9a-f]{6}$/i);
  });
});
