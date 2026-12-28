/**
 * 내 책상 위 책탑 프론트엔드 메인 컨트롤러
 * - 노션 CSV 파싱 + 표지 PNG 폴더 자동 매칭 + 대표 색상 추출
 * - 국립중앙도서관 ISBN 서지정보 OpenAPI / Google Books 일괄 조회
 * - 인터랙티브 책상 위 책탑 렌더링, 호버 툴팁, 상세 편집, PNG 저장
 */

import {
  parseNotionBooksCsv,
  matchCoverToBook,
  extractTitleFromFileName,
} from '/core/csvParser.js';
import { getFallbackSpineColor } from '/core/colorExtractor.js';
import { computeStackLayout } from '/core/stackLayout.js';
import {
  extractDominantColorFromImageUrl,
  exportBookStackToPng,
} from '/exporter.js';

const STORAGE_KEY = 'book_stack_visualizer_state_v1';

const DEFAULT_STACK_TITLE = '책으로 탑 쌓기';

// 애플리케이션 전역 상태
const state = {
  books: [],
  coverFiles: [], // { fileName, url, dominantColor }
  title: DEFAULT_STACK_TITLE,
  sortBy: 'original',
  styleMode: 'matte',
  thicknessScale: 1.0,
  naturalJitter: true,
  editingBookId: null,
  lastLayout: null,
};

// DOM 요소 캐시
const el = {
  dropZone: document.getElementById('drop-zone'),
  inputCsv: document.getElementById('input-csv'),
  inputCoverFolder: document.getElementById('input-cover-folder'),
  inputCoverFiles: document.getElementById('input-cover-files'),
  uploadStatus: document.getElementById('upload-status'),
  btnLoadDemo: document.getElementById('btn-load-demo'),
  btnResetAll: document.getElementById('btn-reset-all'),
  btnEmptyDemo: document.getElementById('btn-empty-demo'),
  checkSkipFilled: document.getElementById('check-skip-filled'),
  btnLookupAll: document.getElementById('btn-lookup-all'),
  lookupProgressWrap: document.getElementById('lookup-progress-wrap'),
  lookupProgressFill: document.getElementById('lookup-progress-fill'),
  lookupProgressText: document.getElementById('lookup-progress-text'),
  lookupWarningText: document.getElementById('lookup-warning-text'),
  inputStackTitle: document.getElementById('input-stack-title'),
  selectSort: document.getElementById('select-sort'),
  selectStyle: document.getElementById('select-style'),
  rangeThickness: document.getElementById('range-thickness'),
  rangeThicknessVal: document.getElementById('range-thickness-val'),
  checkJitter: document.getElementById('check-jitter'),
  bookCountInline: document.getElementById('book-count-inline'),
  bookList: document.getElementById('book-list'),
  btnAddBook: document.getElementById('btn-add-book'),
  btnClearBooks: document.getElementById('btn-clear-books'),
  statBooks: document.getElementById('stat-books'),
  statPages: document.getElementById('stat-pages'),
  statHeight: document.getElementById('stat-height'),
  btnExportPng: document.getElementById('btn-export-png'),
  stageTitle: document.getElementById('stage-title'),
  stageSubtitle: document.getElementById('stage-subtitle'),
  emptyState: document.getElementById('empty-state'),
  stackCanvasWrap: document.getElementById('stack-canvas-wrap'),
  bookStackLayer: document.getElementById('book-stack-layer'),
  hoverCard: document.getElementById('hover-card'),
  hoverCoverWrap: document.getElementById('hover-cover-wrap'),
  hoverCoverImg: document.getElementById('hover-cover-img'),
  hoverTitle: document.getElementById('hover-title'),
  hoverAuthor: document.getElementById('hover-author'),
  hoverPages: document.getElementById('hover-pages'),
  hoverSize: document.getElementById('hover-size'),
  hoverDate: document.getElementById('hover-date'),
  hoverMemo: document.getElementById('hover-memo'),
  editModal: document.getElementById('edit-modal'),
  editForm: document.getElementById('edit-form'),
  editModalHeading: document.getElementById('edit-modal-heading'),
  btnCloseModal: document.getElementById('btn-close-modal'),
  editCoverPreview: document.getElementById('edit-cover-preview'),
  editCoverInput: document.getElementById('edit-cover-input'),
  editColor: document.getElementById('edit-color'),
  btnReextractColor: document.getElementById('btn-reextract-color'),
  editTitle: document.getElementById('edit-title'),
  editAuthor: document.getElementById('edit-author'),
  editPublisher: document.getElementById('edit-publisher'),
  editPages: document.getElementById('edit-pages'),
  editHeight: document.getElementById('edit-height'),
  editDate: document.getElementById('edit-date'),
  editIsbn: document.getElementById('edit-isbn'),
  editMemo: document.getElementById('edit-memo'),
  btnSingleLookup: document.getElementById('btn-single-lookup'),
  btnDeleteBook: document.getElementById('btn-delete-book'),
};

/**
 * 데모용 가상 책 표지 PNG(Data URL)를 캔버스로 생성합니다.
 */
function createDemoCoverDataUrl(title, author, bgHex, accentHex) {
  const canvas = document.createElement('canvas');
  canvas.width = 180;
  canvas.height = 260;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 180, 260);

  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 180, 180, 80);

  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = '700 20px "Pretendard", "Malgun Gothic", sans-serif';
  ctx.fillText(title.slice(0, 8), 18, 66);
  if (title.length > 8) {
    ctx.fillText(title.slice(8, 16), 18, 94);
  }

  ctx.fillStyle = 'rgba(255,255,255,0.78)';
  ctx.font = '500 13px "Pretendard", "Malgun Gothic", sans-serif';
  ctx.fillText(author, 18, 224);

  return canvas.toDataURL('image/png');
}

/**
 * 스케치 예시 도서를 포함한 데모 책탑 데이터를 불러옵니다.
 */
async function loadDemoBooks() {
  const rawDemo = [
    {
      title: '인간실격',
      author: '다자이 오사무',
      publisher: '민음사',
      pages: 204,
      heightMm: 198,
      readDate: '2026-01-18',
      memo: '인간과 사회의 경계에서 흔들리는 독백이 오래 남는다.',
      demoBg: '#2e3a46',
      demoAccent: '#485b6e',
    },
    {
      title: '시대예보: 수고인류의 시간',
      author: '송길영',
      publisher: '교보문고',
      pages: 328,
      heightMm: 222,
      readDate: '2026-02-25',
      memo: 'AI 시대에도 사라지지 않는 인간의 수고와 진심에 대한 기록.',
      demoBg: '#1d4e6b',
      demoAccent: '#e09f3e',
    },
    {
      title: '변신',
      author: '프란츠 카프카',
      publisher: '민음사',
      pages: 144,
      heightMm: 198,
      readDate: '2026-04-06',
      memo: '어느 날 아침 벌레가 되어버린 그레고르 잠자의 서늘한 우화.',
      demoBg: '#9e3b2e',
      demoAccent: '#6b251c',
    },
    {
      title: '모순',
      author: '양귀자',
      publisher: '쓰다',
      pages: 308,
      heightMm: 188,
      readDate: '2026-05-19',
      memo: '인생은 탐구하면서 살아가는 것이 아니라 살아가면서 탐구하는 것.',
      demoBg: '#d7a86e',
      demoAccent: '#b07b42',
    },
    {
      title: '코스모스',
      author: '칼 세이건',
      publisher: '사이언스북스',
      pages: 719,
      heightMm: 225,
      readDate: '2026-07-11',
      memo: '창백한 푸른 점 위에서 올려다본 우주의 장대한 서사.',
      demoBg: '#1c2541',
      demoAccent: '#3a506b',
    },
    {
      title: '작별하지 않는다',
      author: '한강',
      publisher: '문학동네',
      pages: 332,
      heightMm: 205,
      readDate: '2026-09-03',
      memo: '눈발처럼 차갑고도 뜨거운 기억의 연대.',
      demoBg: '#6d7f8d',
      demoAccent: '#495a67',
    },
    {
      title: '물고기는 존재하지 않는다',
      author: '룰루 밀러',
      publisher: '곰출판',
      pages: 300,
      heightMm: 210,
      readDate: '2026-10-22',
      memo: '질서에 집착한 과학자의 삶을 통해 마주하는 혼돈의 위로.',
      demoBg: '#2a6f6b',
      demoAccent: '#e76f51',
    },
  ];

  state.books = [];
  for (let i = 0; i < rawDemo.length; i += 1) {
    const item = rawDemo[i];
    const coverUrl = createDemoCoverDataUrl(
      item.title,
      item.author,
      item.demoBg,
      item.demoAccent,
    );
    const extracted = await extractDominantColorFromImageUrl(coverUrl);

    state.books.push({
      id: `demo-${i + 1}`,
      title: item.title,
      author: item.author,
      publisher: item.publisher,
      pages: item.pages,
      heightMm: item.heightMm,
      widthMm: Math.round(item.heightMm * 0.68),
      readDate: item.readDate,
      isbn: '',
      memo: item.memo,
      coverUrl,
      coverFileName: `${item.title}.png`,
      spineColor: extracted || item.demoBg,
      lookupSource: 'demo',
    });
  }

  setStatus('예시 책 7권을 불러왔습니다. 책등에 마우스를 올리거나 클릭해 보세요!');
  persistState();
  renderAll();
}

/**
 * 로컬 저장소(localStorage)에 현재 도서 목록과 설정을 저장합니다.
 * (Blob URL은 새로고침 후 만료되므로 제외하고 Data URL/메타데이터만 보관)
 */
function persistState() {
  try {
    const serializable = {
      title: state.title,
      sortBy: state.sortBy,
      styleMode: state.styleMode,
      thicknessScale: state.thicknessScale,
      naturalJitter: state.naturalJitter,
      books: state.books.map((b) => ({
        ...b,
        coverUrl: b.coverUrl && b.coverUrl.startsWith('blob:') ? null : b.coverUrl,
      })),
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(serializable));
  } catch {
    // 저장 용량 초과 시 무시
  }
}

/**
 * 전체 도서 목록, 표지, 스타일 설정 및 로컬 저장소를 초기 상태로 되돌립니다.
 */
function resetAllState() {
  if (state.books.length > 0 && !window.confirm('불러온 책 목록과 설정을 모두 초기화하시겠습니까?')) {
    return;
  }

  for (const cover of state.coverFiles) {
    if (cover.url && cover.url.startsWith('blob:')) {
      URL.revokeObjectURL(cover.url);
    }
  }

  state.books = [];
  state.coverFiles = [];
  state.title = DEFAULT_STACK_TITLE;
  state.sortBy = 'original';
  state.styleMode = 'matte';
  state.thicknessScale = 1.0;
  state.naturalJitter = true;
  state.editingBookId = null;
  state.lastLayout = null;

  el.inputStackTitle.value = state.title;
  el.selectSort.value = state.sortBy;
  el.selectStyle.value = state.styleMode;
  el.rangeThickness.value = String(state.thicknessScale);
  el.rangeThicknessVal.textContent = `${state.thicknessScale.toFixed(1)}×`;
  el.checkJitter.checked = state.naturalJitter;
  if (el.checkSkipFilled) el.checkSkipFilled.checked = true;

  el.lookupProgressWrap.classList.add('hidden');
  el.lookupProgressFill.style.width = '0%';
  el.lookupProgressText.textContent = '준비 중...';
  el.lookupWarningText.classList.add('hidden');
  el.lookupWarningText.textContent = '';

  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 무시
  }

  hideHoverCard();
  setStatus('초기화되었습니다.');
  renderAll();
}

/**
 * 저장된 상태를 복원합니다.
 */
function restoreState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (Array.isArray(saved.books)) state.books = saved.books;
    if (typeof saved.title === 'string') {
      state.title = saved.title === '2026년에 읽은 책들' ? DEFAULT_STACK_TITLE : saved.title;
    }
    if (typeof saved.sortBy === 'string') state.sortBy = saved.sortBy;
    if (typeof saved.styleMode === 'string') {
      state.styleMode = saved.styleMode === 'classic' ? 'classic' : 'matte';
    }
    if (typeof saved.thicknessScale === 'number') state.thicknessScale = saved.thicknessScale;
    if (typeof saved.naturalJitter === 'boolean') state.naturalJitter = saved.naturalJitter;

    el.inputStackTitle.value = state.title;
    el.selectSort.value = state.sortBy;
    el.selectStyle.value = state.styleMode;
    el.rangeThickness.value = String(state.thicknessScale);
    el.rangeThicknessVal.textContent = `${state.thicknessScale.toFixed(1)}×`;
    el.checkJitter.checked = state.naturalJitter;
  } catch {
    // 손상된 로컬 스토리지 무시
  }
}

/**
 * 상태 안내 메시지 표시
 */
function setStatus(message) {
  el.uploadStatus.textContent = message;
}

/**
 * 현재 정렬 기준에 따라 표시할 도서 배열을 반환합니다.
 */
function getOrderedBooks() {
  const list = [...state.books];
  switch (state.sortBy) {
    case 'date-asc':
      return list.sort((a, b) => (a.readDate || '9999').localeCompare(b.readDate || '9999'));
    case 'date-desc':
      return list.sort((a, b) => (b.readDate || '').localeCompare(a.readDate || ''));
    case 'pages-desc':
      return list.sort((a, b) => (b.pages || 220) - (a.pages || 220));
    case 'pages-asc':
      return list.sort((a, b) => (a.pages || 220) - (b.pages || 220));
    case 'title':
      return list.sort((a, b) => a.title.localeCompare(b.title, 'ko'));
    default:
      return list;
  }
}

/**
 * 업로드된 표지 PNG 목록을 현재 도서 목록에 매칭하고 대표 색상을 추출합니다.
 */
async function syncCoversWithBooks() {
  if (state.coverFiles.length === 0) return 0;

  let matchedCount = 0;

  // CSV 없이 표지 PNG만 먼저 올린 경우 파일명으로부터 책 목록을 자동 생성
  if (state.books.length === 0) {
    for (let i = 0; i < state.coverFiles.length; i += 1) {
      const file = state.coverFiles[i];
      const title = extractTitleFromFileName(file.fileName);
      if (!title) continue;
      if (!file.dominantColor) {
        file.dominantColor = await extractDominantColorFromImageUrl(file.url);
      }
      state.books.push({
        id: `cover-${Date.now()}-${i}`,
        title,
        author: '',
        publisher: '',
        pages: null,
        heightMm: null,
        widthMm: null,
        readDate: '',
        isbn: '',
        memo: '',
        coverUrl: file.url,
        coverFileName: file.fileName,
        spineColor: file.dominantColor || getFallbackSpineColor(title),
        lookupSource: null,
      });
      matchedCount += 1;
    }
    return matchedCount;
  }

  // 기존 노션 CSV 목록과 표지 PNG 매칭
  for (const book of state.books) {
    const matched = matchCoverToBook(book.title, state.coverFiles);
    if (!matched) continue;
    if (!matched.dominantColor) {
      matched.dominantColor = await extractDominantColorFromImageUrl(matched.url);
    }
    book.coverUrl = matched.url;
    book.coverFileName = matched.fileName;
    if (matched.dominantColor) {
      book.spineColor = matched.dominantColor;
    }
    matchedCount += 1;
  }

  return matchedCount;
}

/**
 * CSV 파일 처리
 */
async function handleCsvFile(file) {
  const text = await file.text();
  const parsed = parseNotionBooksCsv(text);
  if (parsed.length === 0) {
    setStatus('CSV에서 도서 행을 찾지 못했습니다. 첫 번째 행에 제목 헤더가 있는지 확인해 주세요.');
    return;
  }

  state.books = parsed.map((b) => ({
    ...b,
    spineColor: b.spineColor || getFallbackSpineColor(b.title),
  }));

  const matched = await syncCoversWithBooks();
  const coverNote = matched > 0 ? ` (표지 ${matched}건 자동 매칭)` : '';
  setStatus(`노션 CSV에서 ${parsed.length}권을 불러왔습니다.${coverNote}`);
  persistState();
  renderAll();
}

/**
 * 표지 이미지 파일들(폴더 또는 복수 선택) 처리
 */
async function handleCoverImageFiles(fileList) {
  const images = [...fileList].filter((f) => /\.(png|jpe?g|webp|gif)$/i.test(f.name));
  if (images.length === 0) {
    setStatus('선택한 파일 중 PNG/JPG/WebP 이미지가 없습니다.');
    return;
  }

  setStatus(`표지 이미지 ${images.length}장 분석 중...`);

  for (const file of images) {
    const url = URL.createObjectURL(file);
    const existingIdx = state.coverFiles.findIndex((c) => c.fileName === file.name);
    const entry = { fileName: file.name, url, dominantColor: null };
    if (existingIdx >= 0) {
      state.coverFiles[existingIdx] = entry;
    } else {
      state.coverFiles.push(entry);
    }
  }

  const matched = await syncCoversWithBooks();
  setStatus(`표지 ${images.length}장 등록 완료 · ${matched}권의 책등 색상에 자동 반영했습니다.`);
  persistState();
  renderAll();
}

const MISSED_LOOKUP_NOTICE =
  '국립중앙도서관 국가서지 LOD에서 찾지 못한 도서입니다. 제목 띄어쓰기나 ISBN을 확인하거나 직접 입력해 주세요.';

/**
 * 단건 도서의 쪽수 및 판형을 서버 프록시로 조회
 * - 일반 조회는 GET 요청을 사용해 Vercel Edge CDN 캐시 혜택을 활용합니다.
 * - 강제 재조회는 POST 요청으로 캐시를 우회합니다.
 */
async function lookupSingleBook(book, forceRefresh = false) {
  let res;
  if (!forceRefresh) {
    const params = new URLSearchParams();
    if (book.title) params.set('title', book.title);
    if (book.author) params.set('author', book.author);
    if (book.publisher) params.set('publisher', book.publisher);
    if (book.isbn) params.set('isbn', book.isbn);
    res = await fetch(`/api/lookup?${params.toString()}`);
  } else {
    res = await fetch('/api/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: book.title,
        author: book.author,
        publisher: book.publisher,
        isbn: book.isbn,
        forceRefresh: true,
      }),
    });
  }

  if (!res.ok) {
    throw new Error('도서 조회 요청에 실패했습니다.');
  }
  return res.json();
}

/**
 * 전체 도서 쪽수·판형 일괄 자동 조회
 */
async function handleLookupAll() {
  if (state.books.length === 0) {
    setStatus('먼저 노션 CSV나 표지 폴더로 책 목록을 불러와 주세요.');
    return;
  }

  const skipFilled = Boolean(el.checkSkipFilled?.checked);
  el.btnLookupAll.disabled = true;
  el.lookupProgressWrap.classList.remove('hidden');
  el.lookupWarningText.classList.add('hidden');
  el.lookupWarningText.textContent = '';

  let foundCount = 0;
  let cachedCount = 0;
  let skippedCount = 0;
  let missedCount = 0;

  for (let i = 0; i < state.books.length; i += 1) {
    const book = state.books[i];
    const pct = Math.round(((i + 1) / state.books.length) * 100);
    el.lookupProgressFill.style.width = `${pct}%`;

    if (skipFilled && book.pages && book.heightMm) {
      skippedCount += 1;
      el.lookupProgressText.textContent = `(${i + 1}/${state.books.length}) "${book.title}" 건너뜀 (이미 입력됨)`;
      continue;
    }

    el.lookupProgressText.textContent = `(${i + 1}/${state.books.length}) "${book.title}" 조회 중...`;

    try {
      const meta = await lookupSingleBook(book, false);

      if (meta.pages || meta.heightMm) {
        if (meta.pages) book.pages = meta.pages;
        if (meta.heightMm) book.heightMm = meta.heightMm;
        if (meta.widthMm) book.widthMm = meta.widthMm;
        foundCount += 1;
      } else {
        missedCount += 1;
      }

      if (!book.author && meta.author) book.author = meta.author;
      if (!book.publisher && meta.publisher) book.publisher = meta.publisher;
      if (!book.isbn && meta.isbn) book.isbn = meta.isbn;
      if (!book.coverUrl && meta.coverUrl) book.coverUrl = meta.coverUrl;
      book.lookupSource = meta.source;
      if (meta.cached) {
        cachedCount += 1;
      } else if (i < state.books.length - 1) {
        // 외부 도서관 API 연속 호출 속도 제한(429) 방지를 위한 짧은 간격
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    } catch {
      missedCount += 1;
    }

    renderAll();
  }

  const parts = [`성공 ${foundCount}권`];
  if (cachedCount > 0) parts.push(`캐시 ${cachedCount}권`);
  if (skippedCount > 0) parts.push(`건너뜀 ${skippedCount}권`);
  parts.push(`미조회 ${missedCount}권`);
  el.lookupProgressText.textContent = `조회 완료 · ${parts.join(' · ')}`;

  if (missedCount > 0) {
    el.lookupWarningText.textContent = MISSED_LOOKUP_NOTICE;
    el.lookupWarningText.classList.remove('hidden');
  }

  el.btnLookupAll.disabled = false;
  persistState();
}

/**
 * 호버 플로팅 카드 표시 및 위치 추적
 */
function showHoverCard(item, clientX, clientY) {
  const { book, effectivePages, hasPages, heightMm, thicknessMm } = item;

  if (book.coverUrl) {
    el.hoverCoverImg.src = book.coverUrl;
    el.hoverCoverWrap.classList.remove('hidden');
  } else {
    el.hoverCoverWrap.classList.add('hidden');
  }

  el.hoverTitle.textContent = book.title;
  const authorParts = [book.author, book.publisher].filter(Boolean);
  el.hoverAuthor.textContent = authorParts.join(' · ') || '저자 정보 없음';

  el.hoverPages.textContent = hasPages
    ? `${effectivePages.toLocaleString()}쪽 (약 ${thicknessMm}mm)`
    : `쪽수 미입력 (기본 ${effectivePages}쪽 표시)`;
  el.hoverSize.textContent = `판형 ${heightMm}mm`;

  if (book.readDate) {
    el.hoverDate.textContent = book.readDate;
    el.hoverDate.classList.remove('hidden');
  } else {
    el.hoverDate.classList.add('hidden');
  }

  if (book.memo) {
    el.hoverMemo.textContent = `"${book.memo}"`;
    el.hoverMemo.classList.remove('hidden');
  } else {
    el.hoverMemo.classList.add('hidden');
  }

  el.hoverCard.classList.remove('hidden');
  positionHoverCard(clientX, clientY);
}

function positionHoverCard(clientX, clientY) {
  const margin = 18;
  const rect = el.hoverCard.getBoundingClientRect();
  let left = clientX + margin;
  let top = clientY - rect.height / 2;

  if (left + rect.width > window.innerWidth - 12) {
    left = clientX - rect.width - margin;
  }
  if (top < 12) top = 12;
  if (top + rect.height > window.innerHeight - 12) {
    top = window.innerHeight - rect.height - 12;
  }

  el.hoverCard.style.left = `${Math.max(12, left)}px`;
  el.hoverCard.style.top = `${Math.max(12, top)}px`;
}

function hideHoverCard() {
  el.hoverCard.classList.add('hidden');
}

/**
 * 책 편집 모달 열기
 */
function openEditModal(bookId = null) {
  state.editingBookId = bookId;
  const isNew = bookId === null;
  const book = isNew
    ? {
        title: '',
        author: '',
        publisher: '',
        pages: '',
        heightMm: '',
        readDate: '',
        isbn: '',
        memo: '',
        coverUrl: null,
        spineColor: '#4a5568',
      }
    : state.books.find((b) => b.id === bookId);

  if (!book) return;

  el.editModalHeading.textContent = isNew ? '새 책 추가' : '도서 정보 수정';
  el.editTitle.value = book.title || '';
  el.editAuthor.value = book.author || '';
  el.editPublisher.value = book.publisher || '';
  el.editPages.value = book.pages ?? '';
  el.editHeight.value = book.heightMm ?? '';
  el.editDate.value = book.readDate || '';
  el.editIsbn.value = book.isbn || '';
  el.editMemo.value = book.memo || '';
  el.editColor.value = book.spineColor || getFallbackSpineColor(book.title || 'new');
  el.btnDeleteBook.classList.toggle('hidden', isNew);
  el.editCoverInput.value = '';
  el.editCoverPreview.dataset.pendingCoverUrl = book.coverUrl || '';

  renderModalCoverPreview(book.coverUrl);
  el.editModal.showModal();
}

function renderModalCoverPreview(url) {
  el.editCoverPreview.innerHTML = '';
  if (url) {
    const img = document.createElement('img');
    img.src = url;
    img.alt = '표지 미리보기';
    el.editCoverPreview.appendChild(img);
  } else {
    el.editCoverPreview.textContent = '표지 없음';
  }
}

/**
 * 좌측 도서 목록 렌더링
 */
function renderBookList() {
  el.bookCountInline.textContent = String(state.books.length);
  el.bookList.innerHTML = '';

  if (state.books.length === 0) {
    const emptyLi = document.createElement('li');
    emptyLi.className = 'status-note';
    emptyLi.textContent = '불러온 책이 없습니다.';
    el.bookList.appendChild(emptyLi);
    return;
  }

  state.books.forEach((book, idx) => {
    const li = document.createElement('li');
    li.className = 'book-list-item';

    const numSpan = document.createElement('span');
    numSpan.className = 'book-index-no';
    numSpan.textContent = String(idx + 1).padStart(2, '0');

    const dot = document.createElement('span');
    dot.className = 'book-color-dot';
    dot.style.backgroundColor = book.spineColor || getFallbackSpineColor(book.title);

    const meta = document.createElement('div');
    meta.className = 'book-list-meta';

    const titleDiv = document.createElement('div');
    titleDiv.className = 'book-list-title';
    titleDiv.textContent = book.title;

    const subDiv = document.createElement('div');
    subDiv.className = 'book-list-sub';
    if (book.pages) {
      subDiv.textContent = `${book.pages}쪽${book.author ? ` · ${book.author}` : ''}`;
    } else {
      const warn = document.createElement('span');
      warn.className = 'pill-warn';
      warn.textContent = '쪽수 미조회';
      subDiv.appendChild(warn);
      if (book.author) {
        const span = document.createElement('span');
        span.textContent = book.author;
        subDiv.appendChild(span);
      }
    }

    meta.append(titleDiv, subDiv);

    const moveWrap = document.createElement('div');
    moveWrap.className = 'book-move-btns';

    const btnUp = document.createElement('button');
    btnUp.type = 'button';
    btnUp.className = 'move-btn';
    btnUp.title = '위로 이동 (책탑 위쪽)';
    btnUp.textContent = '▲';
    btnUp.addEventListener('click', (e) => {
      e.stopPropagation();
      moveBook(idx, idx + 1);
    });

    const btnDown = document.createElement('button');
    btnDown.type = 'button';
    btnDown.className = 'move-btn';
    btnDown.title = '아래로 이동 (책상 쪽)';
    btnDown.textContent = '▼';
    btnDown.addEventListener('click', (e) => {
      e.stopPropagation();
      moveBook(idx, idx - 1);
    });

    moveWrap.append(btnUp, btnDown);
    li.append(numSpan, dot, meta, moveWrap);
    li.addEventListener('click', () => openEditModal(book.id));
    el.bookList.appendChild(li);
  });
}

function moveBook(fromIdx, toIdx) {
  if (toIdx < 0 || toIdx >= state.books.length) return;
  const [moved] = state.books.splice(fromIdx, 1);
  state.books.splice(toIdx, 0, moved);
  state.sortBy = 'original';
  el.selectSort.value = 'original';
  persistState();
  renderAll();
}

/**
 * 우측 책상 위 책탑 렌더링
 */
function renderStackStage() {
  el.stageTitle.textContent = state.title || DEFAULT_STACK_TITLE;

  if (state.books.length === 0) {
    el.emptyState.classList.remove('hidden');
    el.stackCanvasWrap.classList.add('hidden');
    el.stageSubtitle.textContent = '노션 CSV나 표지 PNG 폴더를 올려 책탑을 쌓아보세요';
    el.statBooks.textContent = '0권';
    el.statPages.textContent = '0쪽';
    el.statHeight.textContent = '0 cm';
    state.lastLayout = null;
    return;
  }

  el.emptyState.classList.add('hidden');
  el.stackCanvasWrap.classList.remove('hidden');

  const ordered = getOrderedBooks();
  const stageWidth = Math.min(
    640,
    Math.max(260, Math.floor(el.bookStackLayer.clientWidth || el.stackCanvasWrap.clientWidth || 640)),
  );
  const layout = computeStackLayout(ordered, {
    thicknessScale: state.thicknessScale,
    naturalJitter: state.naturalJitter,
    canvasWidth: stageWidth,
    topPadding: 36,
    deskHeight: 92,
  });
  state.lastLayout = layout;

  // 통계 갱신
  el.statBooks.textContent = `${layout.stats.totalBooks}권`;
  el.statPages.textContent = `${layout.stats.totalPages.toLocaleString()}쪽`;
  el.statHeight.textContent = `약 ${layout.stats.estimatedHeightCm} cm`;

  const missingNote =
    layout.stats.missingPageCount > 0
      ? ` · 쪽수 미입력 ${layout.stats.missingPageCount}권(기본 두께 표시)`
      : '';
  el.stageSubtitle.textContent = `${layout.stats.totalBooks}권 · 총 ${layout.stats.totalPages.toLocaleString()}쪽 · 추정 높이 약 ${layout.stats.estimatedHeightCm}cm${missingNote}`;

  // 좁은 모바일 화면에서도 책등이 잘리지 않고 중앙에 비율대로 배치되도록 가로 스케일 보정
  const maxBookSpan = layout.items.reduce(
    (max, item) => Math.max(max, item.widthPx + Math.abs(item.offsetX) * 2),
    0,
  );
  const horizontalMargin = stageWidth < 460 ? 16 : 24;
  const fitScale =
    maxBookSpan > stageWidth - horizontalMargin
      ? (stageWidth - horizontalMargin) / maxBookSpan
      : 1;
  const centerX = stageWidth / 2;

  // 책탑 레이어 높이 및 책등 DOM 생성
  el.bookStackLayer.style.height = `${layout.deskY}px`;
  el.bookStackLayer.innerHTML = '';

  const styleClass = state.styleMode === 'classic' ? 'style-classic' : 'style-matte';

  for (const item of layout.items) {
    const drawWidth = Math.round(item.widthPx * fitScale);
    const drawOffsetX = Math.round(item.offsetX * fitScale);
    const drawX = Math.round(centerX - drawWidth / 2 + drawOffsetX);

    const spine = document.createElement('div');
    spine.className = `book-spine ${styleClass}`;
    spine.style.left = `${drawX}px`;
    spine.style.top = `${item.y}px`;
    spine.style.width = `${drawWidth}px`;
    spine.style.height = `${item.heightPx}px`;
    spine.style.backgroundColor = item.spineColor;
    spine.style.color = item.textColor;

    const titleSpan = document.createElement('span');
    titleSpan.className = 'book-spine-title';
    const baseFontSize = Math.max(12, Math.min(20, Math.round(item.heightPx * 0.42)));
    const responsiveFontSize = Math.max(11, Math.round(baseFontSize * Math.max(0.84, fitScale)));
    titleSpan.style.fontSize = `${responsiveFontSize}px`;
    titleSpan.textContent = item.book.title;

    const pagesSpan = document.createElement('span');
    pagesSpan.className = 'book-spine-pages';
    pagesSpan.textContent = item.hasPages ? `${item.effectivePages}p` : '?p';

    spine.append(titleSpan, pagesSpan);

    spine.addEventListener('mouseenter', (e) => showHoverCard(item, e.clientX, e.clientY));
    spine.addEventListener('mousemove', (e) => positionHoverCard(e.clientX, e.clientY));
    spine.addEventListener('mouseleave', hideHoverCard);
    spine.addEventListener('click', () => {
      hideHoverCard();
      openEditModal(item.book.id);
    });

    el.bookStackLayer.appendChild(spine);
  }
}

function renderAll() {
  renderBookList();
  renderStackStage();
}

/**
 * 이벤트 바인딩 초기화
 */
function bindEvents() {
  // 드래그&드롭 업로드
  const prevent = (e) => {
    e.preventDefault();
    e.stopPropagation();
  };
  ['dragenter', 'dragover'].forEach((ev) => {
    el.dropZone.addEventListener(ev, (e) => {
      prevent(e);
      el.dropZone.classList.add('drag-over');
    });
  });
  ['dragleave', 'drop'].forEach((ev) => {
    el.dropZone.addEventListener(ev, (e) => {
      prevent(e);
      el.dropZone.classList.remove('drag-over');
    });
  });

  el.dropZone.addEventListener('drop', async (e) => {
    const files = [...(e.dataTransfer?.files || [])];
    const csvFile = files.find((f) => /\.csv$/i.test(f.name));
    const imageFiles = files.filter((f) => /\.(png|jpe?g|webp|gif)$/i.test(f.name));

    if (csvFile) await handleCsvFile(csvFile);
    if (imageFiles.length > 0) await handleCoverImageFiles(imageFiles);
  });

  el.dropZone.addEventListener('click', () => el.inputCsv.click());

  el.inputCsv.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (file) await handleCsvFile(file);
    e.target.value = '';
  });

  el.inputCoverFolder.addEventListener('change', async (e) => {
    if (e.target.files?.length) await handleCoverImageFiles(e.target.files);
    e.target.value = '';
  });

  el.inputCoverFiles.addEventListener('change', async (e) => {
    if (e.target.files?.length) await handleCoverImageFiles(e.target.files);
    e.target.value = '';
  });

  el.btnLoadDemo.addEventListener('click', loadDemoBooks);
  el.btnResetAll?.addEventListener('click', resetAllState);
  el.btnEmptyDemo.addEventListener('click', loadDemoBooks);

  // 화면 리사이즈·회전 시 책탑 중앙 정렬 및 비율 재계산
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      if (state.books.length > 0) {
        renderStackStage();
      }
    }, 100);
  });

  el.btnLookupAll.addEventListener('click', handleLookupAll);

  // 스타일 & 정렬 컨트롤
  el.inputStackTitle.addEventListener('input', (e) => {
    state.title = e.target.value;
    persistState();
    renderStackStage();
  });

  el.selectSort.addEventListener('change', (e) => {
    state.sortBy = e.target.value;
    persistState();
    renderStackStage();
  });

  el.selectStyle.addEventListener('change', (e) => {
    state.styleMode = e.target.value;
    persistState();
    renderStackStage();
  });

  el.rangeThickness.addEventListener('input', (e) => {
    state.thicknessScale = Number.parseFloat(e.target.value);
    el.rangeThicknessVal.textContent = `${state.thicknessScale.toFixed(1)}×`;
    persistState();
    renderStackStage();
  });

  el.checkJitter.addEventListener('change', (e) => {
    state.naturalJitter = e.target.checked;
    persistState();
    renderStackStage();
  });

  // 책 추가 / 비우기
  el.btnAddBook.addEventListener('click', () => openEditModal(null));
  el.btnClearBooks.addEventListener('click', () => {
    if (state.books.length === 0) return;
    if (!window.confirm('현재 책탑의 모든 도서를 비우시겠습니까?')) return;
    state.books = [];
    persistState();
    renderAll();
  });

  // PNG 내보내기
  el.btnExportPng.addEventListener('click', () => {
    if (!state.lastLayout || state.books.length === 0) {
      setStatus('먼저 책을 1권 이상 불러와 주세요.');
      return;
    }
    const exportLayout = computeStackLayout(getOrderedBooks(), {
      thicknessScale: state.thicknessScale,
      naturalJitter: state.naturalJitter,
      canvasWidth: 640,
      topPadding: 96,
      deskHeight: 92,
    });
    exportBookStackToPng(exportLayout, {
      title: state.title || DEFAULT_STACK_TITLE,
      styleMode: state.styleMode,
    });
  });

  // 편집 모달 이벤트
  el.btnCloseModal.addEventListener('click', () => el.editModal.close());

  el.editCoverInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    el.editCoverPreview.dataset.pendingCoverUrl = url;
    renderModalCoverPreview(url);
    const extracted = await extractDominantColorFromImageUrl(url);
    if (extracted) {
      el.editColor.value = extracted;
    }
  });

  el.btnReextractColor.addEventListener('click', async () => {
    const url = el.editCoverPreview.dataset.pendingCoverUrl;
    if (!url) return;
    const extracted = await extractDominantColorFromImageUrl(url);
    if (extracted) {
      el.editColor.value = extracted;
    }
  });

  el.btnSingleLookup.addEventListener('click', async () => {
    const title = el.editTitle.value.trim();
    if (!title) return;
    el.btnSingleLookup.disabled = true;
    el.btnSingleLookup.textContent = '조회 중...';
    try {
      const meta = await lookupSingleBook(
        {
          title,
          author: el.editAuthor.value.trim(),
          publisher: el.editPublisher.value.trim(),
          isbn: el.editIsbn.value.trim(),
        },
        true,
      );
      if (meta.pages) el.editPages.value = String(meta.pages);
      if (meta.heightMm) el.editHeight.value = String(meta.heightMm);
      if (!el.editAuthor.value && meta.author) el.editAuthor.value = meta.author;
      if (!el.editPublisher.value && meta.publisher) el.editPublisher.value = meta.publisher;
      if (!el.editIsbn.value && meta.isbn) el.editIsbn.value = meta.isbn;
      if (!meta.pages && !meta.heightMm) {
        alert(MISSED_LOOKUP_NOTICE);
      }
    } finally {
      el.btnSingleLookup.disabled = false;
      el.btnSingleLookup.textContent = '이 책만 다시 조회';
    }
  });

  el.btnDeleteBook.addEventListener('click', () => {
    if (!state.editingBookId) return;
    state.books = state.books.filter((b) => b.id !== state.editingBookId);
    el.editModal.close();
    persistState();
    renderAll();
  });

  el.editForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const title = el.editTitle.value.trim();
    if (!title) return;

    const pagesNum = Number.parseInt(el.editPages.value, 10);
    const heightNum = Number.parseInt(el.editHeight.value, 10);
    const payload = {
      title,
      author: el.editAuthor.value.trim(),
      publisher: el.editPublisher.value.trim(),
      pages: Number.isFinite(pagesNum) && pagesNum > 0 ? pagesNum : null,
      heightMm: Number.isFinite(heightNum) && heightNum >= 100 ? heightNum : null,
      readDate: el.editDate.value.trim(),
      isbn: el.editIsbn.value.trim(),
      memo: el.editMemo.value.trim(),
      spineColor: el.editColor.value || getFallbackSpineColor(title),
      coverUrl: el.editCoverPreview.dataset.pendingCoverUrl || null,
    };

    if (state.editingBookId === null) {
      state.books.push({
        id: `manual-${Date.now()}`,
        widthMm: payload.heightMm ? Math.round(payload.heightMm * 0.68) : null,
        coverFileName: null,
        lookupSource: 'manual',
        ...payload,
      });
    } else {
      const target = state.books.find((b) => b.id === state.editingBookId);
      if (target) {
        Object.assign(target, payload);
      }
    }

    el.editModal.close();
    persistState();
    renderAll();
  });
}

// 앱 부트스트랩
restoreState();
bindEvents();
renderAll();
