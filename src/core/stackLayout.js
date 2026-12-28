/**
 * 책상 위 책등 쌓기 레이아웃 계산 엔진
 * 각 책의 쪽수(두께)와 판형 크기(가로 길이)를 반영해
 * 아래(책상)부터 위로 차곡차곡 쌓이는 좌표를 계산합니다.
 */

import { getContrastTextColor, getFallbackSpineColor } from './colorExtractor.js';

const DEFAULT_PAGES = 220;
const DEFAULT_HEIGHT_MM = 210;

/**
 * 문자열 기반 결정적(deterministic) 해시 값을 0~1 사이 실수로 반환합니다.
 * 책이 렌더링될 때마다 흔들리지 않고 자연스러운 좌우 오프셋을 유지합니다.
 * @param {string} seed 시드 문자열
 * @returns {number} 0 이상 1 미만 실수
 */
function seededUnit(seed) {
  let hash = 2166136261;
  const text = String(seed || 'book');
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 10000) / 10000;
}

/**
 * 쪽수를 기반으로 책의 물리적 추정 두께(mm)를 계산합니다.
 * 일반적인 국내 단행본 종이 두께(장당 약 0.12mm -> 1쪽당 0.06mm) + 표지 약 3mm 기준
 * @param {number | null | undefined} pages 도서 쪽수
 * @returns {number} 추정 두께(mm)
 */
export function estimateThicknessMm(pages) {
  const validPages = Number.isFinite(pages) && pages > 0 ? pages : 0;
  const raw = validPages * 0.06 + 3;
  return Math.max(8, Math.round(raw * 10) / 10);
}

/**
 * 도서 목록을 책상 위에 위로 쌓았을 때의 좌표·크기·통계를 계산합니다.
 * books[0]이 가장 아래(책상과 맞닿음), books[n-1]이 가장 위에 놓입니다.
 * @param {Array<object>} books 도서 배열
 * @param {object} [options] 레이아웃 옵션
 * @param {number} [options.thicknessScale=1] 두께 배율 (0.6 ~ 1.8)
 * @param {boolean} [options.naturalJitter=true] 자연스러운 좌우 어긋남 적용 여부
 * @param {number} [options.canvasWidth=640] 기준 캔버스 폭(px)
 * @param {number} [options.topPadding=100] 상단 여백(px)
 * @param {number} [options.deskHeight=92] 하단 책상 영역 높이(px)
 * @returns {object} 레이아웃 항목, 캔버스 치수, 통계 정보
 */
export function computeStackLayout(books, options = {}) {
  const {
    thicknessScale = 1,
    naturalJitter = true,
    canvasWidth = 640,
    topPadding = 104,
    deskHeight = 96,
  } = options;

  const list = Array.isArray(books) ? books : [];

  // 1단계: 각 책의 두께(heightPx), 가로 길이(widthPx), 색상, 좌우 오프셋 계산
  const measured = list.map((book, index) => {
    const hasPages = Number.isFinite(book.pages) && book.pages > 0;
    const effectivePages = hasPages ? book.pages : DEFAULT_PAGES;
    const heightMm =
      Number.isFinite(book.heightMm) && book.heightMm >= 100 && book.heightMm <= 420
        ? book.heightMm
        : DEFAULT_HEIGHT_MM;

    // 쪽수에 비례하는 책등 두께(px): 얇은 책도 제목이 읽히도록 최소 26px 보장
    const rawHeightPx = (16 + effectivePages * 0.095) * thicknessScale;
    const heightPx = Math.max(26, Math.min(110, Math.round(rawHeightPx)));

    // 판형 세로 높이(눕혔을 때 책등의 가로 길이)에 비례하는 가로 폭(px)
    const rawWidthPx = heightMm * 1.65;
    const widthPx = Math.max(240, Math.min(440, Math.round(rawWidthPx)));

    // 자연스러운 좌우 어긋남 계산 (직전 책과 반대 방향으로 살짝 어긋나게 보정)
    let offsetX = 0;
    if (naturalJitter) {
      const unit = seededUnit(`${book.id || ''}-${book.title}-${index}`);
      const sign = index % 2 === 0 ? 1 : -1;
      offsetX = Math.round(sign * (4 + unit * 16));
    }

    const spineColor = book.spineColor || getFallbackSpineColor(book.title);
    const textColor = getContrastTextColor(spineColor);
    const thicknessMm = estimateThicknessMm(effectivePages);

    return {
      book,
      index,
      effectivePages,
      hasPages,
      heightMm,
      thicknessMm,
      heightPx,
      widthPx,
      offsetX,
      spineColor,
      textColor,
    };
  });

  // 2단계: 전체 책탑 높이 산정 후 아래(deskY)부터 위로 쌓아 올림
  const totalStackHeightPx = measured.reduce((sum, item) => sum + item.heightPx, 0);
  const minDeskY = 340;
  const deskY = Math.max(minDeskY, topPadding + totalStackHeightPx);
  const canvasHeight = deskY + deskHeight;
  const centerX = Math.round(canvasWidth / 2);

  let currentBottomY = deskY;
  const items = measured.map((item) => {
    const y = currentBottomY - item.heightPx;
    const x = Math.round(centerX - item.widthPx / 2 + item.offsetX);
    currentBottomY = y;

    return {
      ...item,
      x,
      y,
    };
  });

  // 3단계: 독서 통계 계산
  const totalPages = measured.reduce((sum, item) => sum + (item.hasPages ? item.effectivePages : 0), 0);
  const missingPageCount = measured.filter((item) => !item.hasPages).length;
  const totalThicknessMm = measured.reduce((sum, item) => sum + item.thicknessMm, 0);

  return {
    canvasWidth,
    canvasHeight,
    deskY,
    deskHeight,
    items,
    stats: {
      totalBooks: measured.length,
      totalPages,
      missingPageCount,
      estimatedHeightCm: Math.round((totalThicknessMm / 10) * 10) / 10,
    },
  };
}
