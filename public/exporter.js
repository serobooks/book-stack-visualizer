/**
 * 브라우저 Canvas 기반 표지 색상 추출 및 고해상도(2x) 에디토리얼 PNG 책탑 내보내기 유틸리티
 * - 미색 종이 + 매거진 명조체 + 모던 매트 무광 책등 + 밝은 빈티지 오크 원목 책상
 */

import { extractDominantColorFromRgba } from '/core/colorExtractor.js';

const SERIF_FONT = '"Noto Serif KR", "Shippori Mincho", "Batang", Georgia, serif';
const MONO_FONT = '"IBM Plex Mono", ui-monospace, monospace';

/**
 * 이미지 URL(Blob URL 또는 Data URL)을 로드해 대표 HEX 색상을 추출합니다.
 * @param {string} imageUrl 이미지 URL
 * @returns {Promise<string | null>} 추출된 HEX 색상
 */
export function extractDominantColorFromImageUrl(imageUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const sampleSize = 64;
        const canvas = document.createElement('canvas');
        canvas.width = sampleSize;
        canvas.height = sampleSize;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, sampleSize, sampleSize);
        const { data } = ctx.getImageData(0, 0, sampleSize, sampleSize);
        resolve(extractDominantColorFromRgba(data));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = imageUrl;
  });
}

/**
 * 둥근 사각형 경로를 그립니다.
 */
function drawRoundedRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, height / 2, width / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

/**
 * 지정된 폭 안에 들어가도록 텍스트를 말줄임표(…) 처리합니다.
 */
function fitText(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) {
    return text;
  }
  let trimmed = text;
  while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed}…`;
}

/**
 * 미세한 무광 종이 그레인 패턴을 생성합니다.
 */
function createPaperGrainPattern(ctx, alpha = 0.055) {
  const tile = document.createElement('canvas');
  tile.width = 64;
  tile.height = 64;
  const tctx = tile.getContext('2d');
  let seed = 4219;
  const nextRand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let y = 0; y < 64; y += 2) {
    for (let x = 0; x < 64; x += 2) {
      const v = nextRand();
      if (v > 0.52) {
        tctx.fillStyle = `rgba(30, 22, 14, ${(v - 0.5) * alpha * 2})`;
        tctx.fillRect(x, y, 2, 2);
      } else if (v < 0.25) {
        tctx.fillStyle = `rgba(255, 250, 240, ${(0.25 - v) * alpha * 2.2})`;
        tctx.fillRect(x, y, 2, 2);
      }
    }
  }
  return ctx.createPattern(tile, 'repeat');
}

/**
 * 현재 책탑 레이아웃을 2배 해상도(Retina) 매거진 에디토리얼 PNG로 저장합니다.
 * @param {object} layout computeStackLayout 결과
 * @param {object} options 제목, 스타일 옵션
 */
export function exportBookStackToPng(layout, options = {}) {
  const {
    title = '책으로 탑 쌓기',
    styleMode = 'matte',
  } = options;

  const isClassic = styleMode === 'classic';
  const scale = 2;
  const sidePad = 68;
  const topShift = 44;
  const width = layout.canvasWidth + sidePad * 2;
  const deskY = layout.deskY + topShift;
  const deskH = 112;
  const height = deskY + deskH;

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  // 1. 미색 종이 배경 + 은은한 창가 햇살 + 종이 그레인
  ctx.fillStyle = '#f5f0e6';
  ctx.fillRect(0, 0, width, height);

  const sunWash = ctx.createRadialGradient(width * 0.5, 40, 20, width * 0.5, 60, width * 0.65);
  sunWash.addColorStop(0, 'rgba(255, 252, 245, 0.72)');
  sunWash.addColorStop(1, 'rgba(245, 240, 230, 0)');
  ctx.fillStyle = sunWash;
  ctx.fillRect(0, 0, width, deskY);

  const paperPattern = createPaperGrainPattern(ctx, 0.045);
  if (paperPattern) {
    ctx.fillStyle = paperPattern;
    ctx.fillRect(0, 0, width, deskY);
  }

  // 2. 상단 매거진 헤더 (키커 + 명조체 제목 + 짧은 구분선 + 요약)
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = '#7a7064';
  ctx.font = `500 9.5px ${MONO_FONT}`;
  ctx.fillText('R E A D I N G   A R C H I V E', width / 2, 34);

  ctx.fillStyle = '#1e1a16';
  ctx.font = `600 28px ${SERIF_FONT}`;
  ctx.fillText(title, width / 2, 66);

  ctx.fillStyle = 'rgba(30, 26, 22, 0.34)';
  ctx.fillRect(width / 2 - 18, 90, 36, 1);

  const summary = `${layout.stats.totalBooks}권 · ${layout.stats.totalPages.toLocaleString()}쪽 · 추정 높이 약 ${layout.stats.estimatedHeightCm}cm`;
  ctx.fillStyle = '#7a7064';
  ctx.font = `400 12px ${SERIF_FONT}`;
  ctx.fillText(summary, width / 2, 108);

  // 3. 밝고 따뜻한 빈티지 오크 단일 통원목 책상
  const slabGrad = ctx.createLinearGradient(0, deskY, 0, height);
  slabGrad.addColorStop(0, '#e3cba6');
  slabGrad.addColorStop(0.28, '#d4b58b');
  slabGrad.addColorStop(0.72, '#c09d70');
  slabGrad.addColorStop(1, '#a88356');
  ctx.fillStyle = slabGrad;
  ctx.fillRect(0, deskY, width, deskH);

  // 상단 모서리 미세 음영 및 하이라이트
  ctx.fillStyle = 'rgba(124, 93, 58, 0.36)';
  ctx.fillRect(0, deskY, width, 1.5);
  ctx.fillStyle = 'rgba(247, 233, 210, 0.48)';
  ctx.fillRect(0, deskY + 1.5, width, 1.5);

  // 3-2. 통원목 판 전체에 자연스럽게 이어지는 오크 나뭇결 & 옹이
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, deskY + 1, width, deskH - 1);
  ctx.clip();
  ctx.lineCap = 'round';

  const darkGrains = [
    { y: 12, amp: 2.2, phase: 0.4, lw: 1.1, alpha: 0.22 },
    { y: 24, amp: 2.6, phase: 1.8, lw: 1.3, alpha: 0.21 },
    { y: 37, amp: 3.2, phase: 0.9, lw: 1.5, alpha: 0.22 },
    { y: 50, amp: 3.6, phase: 2.5, lw: 1.2, alpha: 0.23 },
    { y: 63, amp: 3.4, phase: 1.2, lw: 1.6, alpha: 0.21 },
    { y: 76, amp: 3.5, phase: 3.1, lw: 1.3, alpha: 0.22 },
    { y: 89, amp: 3.1, phase: 0.6, lw: 1.5, alpha: 0.2 },
    { y: 102, amp: 2.7, phase: 2.1, lw: 1.2, alpha: 0.17 },
  ];

  for (const g of darkGrains) {
    const baseY = deskY + g.y;
    ctx.beginPath();
    ctx.strokeStyle = `rgba(110, 77, 42, ${g.alpha})`;
    ctx.lineWidth = g.lw;
    ctx.moveTo(-10, baseY);
    for (let x = 0; x <= width + 20; x += 24) {
      const wave =
        Math.sin(x * 0.01 + g.phase) * g.amp +
        Math.cos(x * 0.022 + g.phase * 1.6) * (g.amp * 0.32);
      ctx.lineTo(x, baseY + wave);
    }
    ctx.stroke();
  }

  const lightGrains = [
    { y: 18, amp: 2.0, phase: 1.1, alpha: 0.23 },
    { y: 43, amp: 2.7, phase: 0.7, alpha: 0.21 },
    { y: 69, amp: 2.9, phase: 2.4, alpha: 0.17 },
    { y: 94, amp: 2.5, phase: 3.8, alpha: 0.14 },
  ];
  for (const g of lightGrains) {
    const baseY = deskY + g.y;
    ctx.beginPath();
    ctx.strokeStyle = `rgba(247, 232, 207, ${g.alpha})`;
    ctx.lineWidth = 1;
    ctx.moveTo(-10, baseY);
    for (let x = 0; x <= width + 20; x += 28) {
      ctx.lineTo(x, baseY + Math.sin(x * 0.011 + g.phase) * g.amp);
    }
    ctx.stroke();
  }

  const knots = [
    { cx: width * 0.23, cy: deskY + 64, rx: 48, ry: 7 },
    { cx: width * 0.79, cy: deskY + 48, rx: 40, ry: 5.5 },
  ];
  for (const k of knots) {
    for (const [s, a, lw] of [
      [1, 0.14, 1.3],
      [0.58, 0.17, 1.1],
      [0.24, 0.2, 1.0],
    ]) {
      ctx.beginPath();
      ctx.strokeStyle = `rgba(108, 77, 42, ${a})`;
      ctx.lineWidth = lw;
      ctx.ellipse(k.cx, k.cy, k.rx * s, k.ry * s, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // 창가 자연광 워시
  const deskLight = ctx.createLinearGradient(0, deskY, width, deskY);
  deskLight.addColorStop(0, 'rgba(255, 248, 235, 0.14)');
  deskLight.addColorStop(0.46, 'rgba(255, 249, 238, 0.3)');
  deskLight.addColorStop(1, 'rgba(107, 75, 40, 0.12)');
  ctx.fillStyle = deskLight;
  ctx.fillRect(0, deskY, width, deskH);
  ctx.restore();

  // 3-5. 가장 아래 책이 책상 상판에 드리우는 부드러운 접촉 그림자
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(width / 2, deskY + 4, 215, 11, 0, 0, Math.PI * 2);
  const ovalShadow = ctx.createRadialGradient(width / 2, deskY + 2, 10, width / 2, deskY + 4, 215);
  ovalShadow.addColorStop(0, 'rgba(42, 26, 12, 0.34)');
  ovalShadow.addColorStop(0.65, 'rgba(42, 26, 12, 0.12)');
  ovalShadow.addColorStop(1, 'rgba(42, 26, 12, 0)');
  ctx.fillStyle = ovalShadow;
  ctx.fill();
  ctx.restore();

  // 4. 모던 매트 / 클래식 양장 책등 렌더링
  const spineGrain = createPaperGrainPattern(ctx, isClassic ? 0.095 : 0.075);
  const radius = isClassic ? 4 : 2.5;

  for (const item of layout.items) {
    const x = item.x + sidePad;
    const y = item.y + topShift;
    const w = item.widthPx;
    const h = item.heightPx;

    // 책 사이 접촉 그림자
    ctx.save();
    ctx.shadowColor = isClassic ? 'rgba(30, 20, 10, 0.24)' : 'rgba(34, 24, 14, 0.18)';
    ctx.shadowBlur = isClassic ? 9 : 6;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = isClassic ? 4 : 3;

    drawRoundedRect(ctx, x, y, w, h, radius);
    ctx.fillStyle = item.spineColor;
    ctx.fill();
    ctx.restore();

    // 책등 내부 재질(무광 종이 그레인 + 원통형 곡면 조명 + 제본 홈)
    ctx.save();
    drawRoundedRect(ctx, x, y, w, h, radius);
    ctx.clip();

    if (spineGrain) {
      ctx.fillStyle = spineGrain;
      ctx.fillRect(x, y, w, h);
    }

    // 세로 원통형 곡면 조명
    const vLight = ctx.createLinearGradient(x, y, x, y + h);
    if (isClassic) {
      vLight.addColorStop(0, 'rgba(255, 249, 238, 0.32)');
      vLight.addColorStop(0.18, 'rgba(255, 249, 238, 0.11)');
      vLight.addColorStop(0.45, 'rgba(255, 255, 255, 0)');
      vLight.addColorStop(0.78, 'rgba(16, 10, 4, 0.12)');
      vLight.addColorStop(1, 'rgba(14, 8, 3, 0.3)');
    } else {
      vLight.addColorStop(0, 'rgba(255, 252, 245, 0.22)');
      vLight.addColorStop(0.12, 'rgba(255, 250, 240, 0.07)');
      vLight.addColorStop(0.36, 'rgba(255, 255, 255, 0)');
      vLight.addColorStop(0.74, 'rgba(24, 16, 8, 0.04)');
      vLight.addColorStop(1, 'rgba(22, 14, 6, 0.19)');
    }
    ctx.fillStyle = vLight;
    ctx.fillRect(x, y, w, h);

    // 좌우 가장자리 미세한 음영
    const hLight = ctx.createLinearGradient(x, y, x + w, y);
    hLight.addColorStop(0, 'rgba(20, 14, 8, 0.14)');
    hLight.addColorStop(0.04, 'rgba(255, 255, 255, 0.05)');
    hLight.addColorStop(0.14, 'rgba(255, 255, 255, 0)');
    hLight.addColorStop(0.86, 'rgba(255, 255, 255, 0)');
    hLight.addColorStop(0.96, 'rgba(255, 255, 255, 0.04)');
    hLight.addColorStop(1, 'rgba(20, 14, 8, 0.15)');
    ctx.fillStyle = hLight;
    ctx.fillRect(x, y, w, h);

    // 좌우 제본 접힘 홈(Hinge Groove)
    ctx.fillStyle = 'rgba(18, 12, 6, 0.17)';
    ctx.fillRect(x + 11, y, 1.5, h);
    ctx.fillRect(x + w - 12.5, y, 1.5, h);
    ctx.fillStyle = 'rgba(255, 250, 240, 0.14)';
    ctx.fillRect(x + 12.5, y, 1, h);
    ctx.fillRect(x + w - 13.5, y, 1, h);
    ctx.restore();

    // 책등 외곽 헤어라인
    drawRoundedRect(ctx, x, y, w, h, radius);
    ctx.lineWidth = 1;
    ctx.strokeStyle = isClassic ? 'rgba(22, 14, 8, 0.25)' : 'rgba(28, 20, 12, 0.16)';
    ctx.stroke();

    // 명조체 제목 & 모노스페이스 쪽수
    const fontSize = Math.max(12, Math.min(19, Math.round(h * 0.41)));
    const pageLabel = item.hasPages ? `${item.effectivePages}p` : '';

    ctx.fillStyle = item.textColor;
    ctx.textBaseline = 'middle';

    let pageLabelWidth = 0;
    if (pageLabel) {
      ctx.save();
      ctx.globalAlpha = 0.72;
      ctx.textAlign = 'right';
      ctx.font = `400 10.5px ${MONO_FONT}`;
      pageLabelWidth = ctx.measureText(pageLabel).width + 14;
      ctx.fillText(pageLabel, x + w - 20, y + h / 2);
      ctx.restore();
    }

    ctx.textAlign = 'left';
    ctx.font = `600 ${fontSize}px ${SERIF_FONT}`;
    const maxTitleWidth = w - 42 - pageLabelWidth;
    const fitted = fitText(ctx, item.book.title, Math.max(40, maxTitleWidth));
    ctx.fillText(fitted, x + 22, y + h / 2);
  }

  // 4-2. 원목 책상 우측 하단 나무 각인(불박) 제작자 카피라이트
  const creditText = '© 2026 Kim Sero (@sero_desk)';
  ctx.save();
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `500 11.5px ${MONO_FONT}`;
  // 음각 아래쪽 미세 빛 반사 하이라이트
  ctx.fillStyle = 'rgba(255, 245, 228, 0.45)';
  ctx.fillText(creditText, width - 22, height - 14.2);
  // 또렷하고 차분한 짙은 원목 잉크 톤
  ctx.fillStyle = 'rgba(42, 25, 11, 0.84)';
  ctx.fillText(creditText, width - 22, height - 15);
  ctx.restore();

  // 5. PNG 파일 다운로드 트리거
  const link = document.createElement('a');
  const safeName = title.replace(/[^0-9a-zA-Z가-힣_-]+/g, '_') || 'book-stack';
  link.download = `${safeName}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}
