/**
 * 책 표지 대표 색상 추출 및 대비 텍스트 색상 계산 모듈
 * 브라우저(Canvas ImageData)와 Node.js 테스트 환경 모두에서 동작합니다.
 */

// 표지 이미지가 없을 때 사용하는 차분한 북커버 팔레트
const FALLBACK_PALETTE = [
  '#2f4858',
  '#8c3b32',
  '#3e6259',
  '#c28b4c',
  '#4a5568',
  '#6b4c7a',
  '#355c7d',
  '#9c5a3c',
  '#556b2f',
  '#7d4e57',
  '#2b6777',
  '#b07d62',
];

/**
 * RGB 채널 값을 6자리 HEX 문자열로 변환합니다.
 * @param {number} r 0~255
 * @param {number} g 0~255
 * @param {number} b 0~255
 * @returns {string} #rrggbb
 */
export function rgbToHex(r, g, b) {
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
  );
}

/**
 * HEX 색상 문자열을 { r, g, b } 객체로 변환합니다.
 * @param {string} hex #rrggbb
 * @returns {{ r: number, g: number, b: number }}
 */
export function hexToRgb(hex) {
  const cleaned = String(hex || '#4a5568').replace('#', '').trim();
  if (cleaned.length === 3) {
    return {
      r: parseInt(cleaned[0] + cleaned[0], 16),
      g: parseInt(cleaned[1] + cleaned[1], 16),
      b: parseInt(cleaned[2] + cleaned[2], 16),
    };
  }
  return {
    r: parseInt(cleaned.slice(0, 2), 16) || 74,
    g: parseInt(cleaned.slice(2, 4), 16) || 85,
    b: parseInt(cleaned.slice(4, 6), 16) || 104,
  };
}

/**
 * RGB 픽셀의 HSV 채도(0~1)와 명도(0~1)를 계산합니다.
 * @param {number} r 0~255
 * @param {number} g 0~255
 * @param {number} b 0~255
 * @returns {{ s: number, v: number }}
 */
function rgbToSv(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  const s = max === 0 ? 0 : delta / max;
  return { s, v: max };
}

/**
 * RGBA 픽셀 배열(Uint8ClampedArray)에서 책 표지의 대표 색상을 추출합니다.
 * 흰색·검정 여백 비중이 과도하게 높을 때도 표지의 포인트 컬러가 잘 살아나도록
 * 채도 가중 버킷 양자화를 적용합니다.
 * @param {Uint8ClampedArray | number[]} rgba RGBA 픽셀 배열
 * @returns {string} 추출된 대표 HEX 색상
 */
export function extractDominantColorFromRgba(rgba) {
  if (!rgba || rgba.length < 4) {
    return FALLBACK_PALETTE[0];
  }

  const colorfulBuckets = new Map();
  const neutralBuckets = new Map();

  // 픽셀 수가 많을 때는 stride를 키워 빠르게 샘플링
  const totalPixels = Math.floor(rgba.length / 4);
  const step = Math.max(1, Math.floor(totalPixels / 2500));

  for (let p = 0; p < totalPixels; p += step) {
    const idx = p * 4;
    const r = rgba[idx];
    const g = rgba[idx + 1];
    const b = rgba[idx + 2];
    const a = rgba[idx + 3];

    if (a < 128) continue;

    // 16단위 양자화로 유사 색상을 하나의 버킷으로 집계
    const qr = Math.min(255, Math.floor(r / 16) * 16 + 8);
    const qg = Math.min(255, Math.floor(g / 16) * 16 + 8);
    const qb = Math.min(255, Math.floor(b / 16) * 16 + 8);
    const key = `${qr},${qg},${qb}`;

    const { s, v } = rgbToSv(r, g, b);
    const isExtremeWhite = v > 0.93 && s < 0.1;
    const isExtremeBlack = v < 0.08;

    // 무채색 폴백 집계
    const neutralEntry = neutralBuckets.get(key) || { score: 0, rSum: 0, gSum: 0, bSum: 0, count: 0 };
    neutralEntry.score += 1;
    neutralEntry.rSum += r;
    neutralEntry.gSum += g;
    neutralEntry.bSum += b;
    neutralEntry.count += 1;
    neutralBuckets.set(key, neutralEntry);

    if (isExtremeWhite || isExtremeBlack) {
      continue;
    }

    // 채도가 있는 색상에 가중치를 부여해 표지의 인상을 대표하는 색상 선정
    const weight = 0.35 + s * 2.4 + (v > 0.18 && v < 0.9 ? 0.5 : 0);
    const entry = colorfulBuckets.get(key) || { score: 0, rSum: 0, gSum: 0, bSum: 0, count: 0 };
    entry.score += weight;
    entry.rSum += r;
    entry.gSum += g;
    entry.bSum += b;
    entry.count += 1;
    colorfulBuckets.set(key, entry);
  }

  const targetMap = colorfulBuckets.size > 0 ? colorfulBuckets : neutralBuckets;
  if (targetMap.size === 0) {
    return FALLBACK_PALETTE[0];
  }

  let winner = null;
  for (const entry of targetMap.values()) {
    if (!winner || entry.score > winner.score) {
      winner = entry;
    }
  }

  return rgbToHex(
    winner.rSum / winner.count,
    winner.gSum / winner.count,
    winner.bSum / winner.count,
  );
}

/**
 * WCAG 상대 휘도를 계산해 배경색 위에서 가장 잘 읽히는 텍스트 색상(먹색 또는 흰색)을 반환합니다.
 * @param {string} bgHex 배경 HEX 색상
 * @returns {string} 텍스트 HEX 색상
 */
export function getContrastTextColor(bgHex) {
  const { r, g, b } = hexToRgb(bgHex);
  const toLinear = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };

  const luminance = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return luminance > 0.42 ? '#1e1b18' : '#f8fafc';
}

/**
 * 표지 이미지가 없을 때 책 제목에 따라 일관된 책등 색상을 생성합니다.
 * @param {string} title 도서 제목
 * @returns {string} HEX 색상
 */
export function getFallbackSpineColor(title) {
  const str = String(title || 'book');
  let hash = 0;
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_PALETTE[hash % FALLBACK_PALETTE.length];
}
