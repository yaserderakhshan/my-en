async function loadData(file) {
  const response = await fetch(new URL('../data/' + file, import.meta.url));
  if (!response.ok) throw new Error('Could not load ' + file);
  return response.json();
}
const [DEFAULT_WORDS, {modules: GRAMMAR_MODULES, questions: IELTS_TEST_BANK}] =
  await Promise.all([loadData('words.json'), loadData('grammar.json')]);
const GUEST_KEY = 'ielts7_v5_selfcontained_state';
let STORAGE_KEY = GUEST_KEY;
let sync;
const LEGACY_KEYS = ['ielts7_clean_v4_state', 'ielts7_vocab_grammar_v3', 'vocab_504_ielts7_state_v2'];
const SRS_INTERVALS = [1, 3, 7, 14, 30];
const DAY_MS = 24 * 60 * 60 * 1000;

// حافظه امن با fallback
const memStore = {};
const SafeStorage = {
  mode: 'memory',
  init() {
    try { localStorage.setItem('__p5', '1'); localStorage.removeItem('__p5'); this.mode = 'local'; return; } catch (_) {}
    try { sessionStorage.setItem('__p5', '1'); sessionStorage.removeItem('__p5'); this.mode = 'session'; return; } catch (_) {}
    this.mode = 'memory';
  },
  get(k) {
    try {
      if (this.mode === 'local') return localStorage.getItem(k);
      if (this.mode === 'session') return sessionStorage.getItem(k);
    } catch (_) {}
    return memStore[k] || null;
  },
  set(k, v) {
    try {
      if (this.mode === 'local') { localStorage.setItem(k, v); return; }
      if (this.mode === 'session') { sessionStorage.setItem(k, v); return; }
    } catch (_) {}
    memStore[k] = v;
  },
  remove(k) {
    try {
      if (this.mode === 'local') localStorage.removeItem(k);
      if (this.mode === 'session') sessionStorage.removeItem(k);
    } catch (_) {}
    delete memStore[k];
  }
};

const $ = (id) => document.getElementById(id);
const toFa = (n) => String(n).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[d]);
const toEnDigits = (s) => String(s || '').replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const yesterdayStr = () => { const d = new Date(Date.now() - DAY_MS); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const escapeHtml = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const stripBold = (s) => String(s || '').replace(/\*\*(.+?)\*\*/g, '$1');
const stripFaParens = (s) => String(s || '').replace(/\([^)]*[\u0600-\u06FF][^)]*\)/g, '').trim();
const normalizeId = (word) => String(word || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// تقسیم رشته بدون شکستن محتوای داخل پرانتز
function splitOutsideParens(str, useComma = true) {
  const clean = String(str || '').trim();
  if (!clean || clean === '—' || clean === '-') return [];
  if (clean.includes('|')) {
    return clean.split('|').map((s) => s.trim()).filter(Boolean);
  }
  if (!useComma) return [clean];
  const parts = [];
  let buf = '';
  let depth = 0;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === '(' || ch === '（') depth++;
    else if ((ch === ')' || ch === '）') && depth > 0) depth--;
    if (depth === 0 && (ch === ',' || ch === '،' || ch === '؛' || ch === ';')) {
      if (buf.trim()) parts.push(buf.trim());
      buf = '';
    } else {
      buf += ch;
    }
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts;
}

function normalizeWord(raw) {
  const wordText = String(raw.word || '').trim();
  const id = normalizeId(wordText || raw.id);
  const deck = String(raw.deck || '504').trim() || '504';
  const status = ['new', 'learning', 'mastered'].includes(raw.status) ? raw.status : 'new';
  const toArr = (v) => Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : splitOutsideParens(v, true);
  return {
    id,
    deck,
    lesson: Math.max(1, parseInt(toEnDigits(raw.lesson), 10) || 1),
    word: wordText,
    pos: String(raw.pos || '').trim(),
    persian: String(raw.persian || '').trim(),
    pattern: String(raw.pattern || '').trim(),
    collocations: toArr(raw.collocations),
    synonyms: toArr(raw.synonyms),
    wordFamily: String(raw.wordFamily || '').trim(),
    example: String(raw.example || '').trim(),
    exampleFa: String(raw.exampleFa || '').trim(),
    status,
    inPack: typeof raw.inPack === 'boolean' ? raw.inPack : (status !== 'new'),
    srsStage: typeof raw.srsStage === 'number' ? raw.srsStage : 0,
    nextReview: raw.nextReview || null,
    reviewCounters: raw.reviewCounters || {},
    reviewBase: raw.reviewBase ?? (Number(raw.reviewCount) || 0),
    reviewCount: Number(raw.reviewCount) || 0,
    lastReviewed: raw.lastReviewed || null
  };
}

function createEmptyState() {
  return {
    words: [],
    grammarProgress: {},
    testHistory: [],
    meta: { streak: 0, lastStudyDate: null, accent: 'en-US', rate: 1, packSize: 5, theme: 'light' }
  };
}

// ادغام هوشمند دو وضعیت بدون از دست دادن هیچ کلمه، غنی‌سازی یا سابقه مرور
function mergeStates(baseState, incomingState) {
  const base = baseState || createEmptyState();
  const inc = incomingState || {};
  const wordMap = new Map();

  const pickRicherText = (a, b) => {
    const sa = String(a || '').trim();
    const sb = String(b || '').trim();
    if (!sa || sa === '—') return sb;
    if (!sb || sb === '—') return sa;
    return sb.length > sa.length ? sb : sa;
  };

  const pickRicherArray = (a, b) => {
    return [...new Set([...(a || []), ...(b || [])])];
  };

  const pickRicherExample = (a, b) => {
    const sa = String(a || '').trim();
    const sb = String(b || '').trim();
    if (!sa) return sb;
    if (!sb) return sa;
    const aBold = /\*\*.+?\*\*/.test(sa);
    const bBold = /\*\*.+?\*\*/.test(sb);
    if (bBold && !aBold) return sb;
    if (aBold && !bBold) return sa;
    return sb.length > sa.length ? sb : sa;
  };

  const addOrMergeWord = (rawW) => {
    const w = normalizeWord(rawW);
    if (!w.id || !w.word) return;
    if (!wordMap.has(w.id)) {
      wordMap.set(w.id, w);
      return;
    }
    const ex = wordMap.get(w.id);

    // ادغام محتوای غنی‌تر
    const mergedDeck = (w.deck && w.deck !== '504') ? w.deck : (ex.deck || '504');
    const mergedContent = {
      id: ex.id,
      deck: mergedDeck,
      lesson: w.lesson || ex.lesson || 1,
      word: ex.word.length >= w.word.length ? ex.word : w.word,
      pos: pickRicherText(ex.pos, w.pos),
      persian: pickRicherText(ex.persian, w.persian),
      pattern: pickRicherText(ex.pattern, w.pattern),
      collocations: pickRicherArray(ex.collocations, w.collocations),
      synonyms: pickRicherArray(ex.synonyms, w.synonyms),
      wordFamily: pickRicherText(ex.wordFamily, w.wordFamily),
      example: pickRicherExample(ex.example, w.example),
      exampleFa: pickRicherText(ex.exampleFa, w.exampleFa)
    };

    // انتخاب سابقه مرور جدیدتر یا بهتر
    const exTime = Number(ex.lastReviewed) || 0;
    const wTime = Number(w.lastReviewed) || 0;
    let winner = ex;
    if (w.status === 'mastered' && ex.status !== 'mastered' && wTime >= exTime) {
      winner = w;
    } else if (ex.status === 'mastered' && w.status !== 'mastered' && exTime >= wTime) {
      winner = ex;
    } else if (wTime > exTime) {
      winner = w;
    } else if (wTime === exTime && (w.reviewCount || 0) > (ex.reviewCount || 0)) {
      winner = w;
    } else if (wTime === exTime && (w.reviewCount || 0) === (ex.reviewCount || 0) && w.status !== 'new' && ex.status === 'new') {
      winner = w;
    }

    const counters = { ...ex.reviewCounters };
    for (const [device, count] of Object.entries(w.reviewCounters)) {
      counters[device] = Math.max(counters[device] || 0, count);
    }
    const reviewBase = Math.max(ex.reviewBase, w.reviewBase);
    wordMap.set(w.id, {
      ...mergedContent,
      status: winner.status,
      srsStage: winner.srsStage,
      nextReview: winner.nextReview,
      reviewCounters: counters, reviewBase,
      reviewCount: reviewBase + Object.values(counters).reduce((sum, n) => sum + n, 0),
      lastReviewed: Math.max(exTime, wTime) || null,
      inPack: Boolean(ex.inPack || w.inPack || winner.status !== 'new')
    });
  };

  (base.words || []).forEach(addOrMergeWord);
  (inc.words || []).forEach(addOrMergeWord);

  // ادغام پیشرفت گرامر (پشتیبانی از فرمت قدیم grammarStatus و جدید grammarProgress)
  const grProg = { ...(base.grammarProgress || {}) };
  const incGr = inc.grammarProgress || {};
  if (inc.grammarStatus && typeof inc.grammarStatus === 'object') {
    Object.entries(inc.grammarStatus).forEach(([gid, st]) => {
      if (!incGr[gid]) incGr[gid] = { status: st, lastReviewed: 1 };
    });
  }
  Object.entries(incGr).forEach(([gid, p]) => {
    const cur = grProg[gid];
    if (!cur) { grProg[gid] = p; return; }
    const curT = Number(cur.lastReviewed) || 0;
    const incT = Number(p.lastReviewed) || 0;
    if ((p.status === 'mastered' && cur.status !== 'mastered' && incT >= curT) || incT > curT) {
      grProg[gid] = p;
    }
  });

  // ادغام تاریخچه آزمون‌ها (پشتیبانی از scoreHistory و testHistory)
  const histMap = new Map();
  const addHist = (h) => {
    if (!h) return;
    const key = h.id || `${h.date}_${h.type}_${h.score}_${h.total}`;
    if (!histMap.has(key)) {
      histMap.set(key, { ...h, id: key, ts: h.ts || Date.parse(h.date) || Date.now() });
    }
  };
  (base.testHistory || []).forEach(addHist);
  (inc.testHistory || []).forEach(addHist);
  (inc.scoreHistory || []).forEach(addHist);
  const mergedHistory = Array.from(histMap.values()).sort((a, b) => (b.ts || 0) - (a.ts || 0));

  // ادغام متادیتا
  const bm = base.meta || {};
  const im = inc.meta || {};
  const prefs = (bm.settingsAt || 0) > (im.settingsAt || 0) ? bm : im;
  const latestStudyDate = [bm.lastStudyDate, im.lastStudyDate].filter(Boolean).sort().pop() || null;

  return {
    words: Array.from(wordMap.values()).sort((a, b) => a.deck.localeCompare(b.deck) || a.lesson - b.lesson),
    grammarProgress: grProg,
    testHistory: mergedHistory,
    meta: {
      streak: Math.max(Number(bm.streak) || 0, Number(im.streak) || 0),
      lastStudyDate: latestStudyDate,
      accent: prefs.accent || im.accent || bm.accent || 'en-US',
      rate: prefs.rate || im.rate || bm.rate || 1,
      packSize: prefs.packSize || im.packSize || bm.packSize || 5,
      theme: prefs.theme || im.theme || bm.theme || 'light',
      settingsAt: Math.max(bm.settingsAt || 0, im.settingsAt || 0)
    }
  };
}

// پارسر مقاوم و انعطاف‌پذیر Markdown (.md)
function parseMarkdownContent(text, defaultDeck = '504') {
  const lines = String(text || '').split(/\r?\n/);
  let currentDeck = String(defaultDeck || '504').trim() || '504';
  let currentLesson = 1;
  let cur = null;
  const results = [];

  const flush = () => {
    if (cur && cur.word && normalizeId(cur.word)) {
      results.push(normalizeWord({ ...cur, inPack: false }));
    }
    cur = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // تشخیص هدر دک
    const deckMatch = line.match(/^(?:#+\s*)?Deck\s*[:：]\s*(.+)$/i);
    if (deckMatch) {
      flush();
      currentDeck = deckMatch[1].replace(/\*\*/g, '').trim() || currentDeck;
      continue;
    }

    // تشخیص هدر درس (انگلیسی و فارسی با اعداد فارسی یا انگلیسی)
    const enLine = toEnDigits(line.replace(/\*\*/g, ''));
    const lessonMatch = enLine.match(/^#+\s*(?:Lesson|درس)\s*(\d+)/i);
    if (lessonMatch) {
      flush();
      currentLesson = parseInt(lessonMatch[1], 10) || 1;
      continue;
    }

    // تشخیص هدر کلمه (انواع فرمت‌های ## 1. Word (v.) یا ### ۱) **Word** (n./v.))
    if (/^#{2,4}\s+/.test(line)) {
      const cleanedHeading = toEnDigits(line.replace(/^#{2,4}\s+/, '').replace(/\*\*|__/g, '').trim());
      // رد کردن هدرهای غیرکلمه مثل عنوان فایل فارسی
      const wordMatch = cleanedHeading.match(/^(?:\d+\s*[.)\-:]\s*)?([A-Za-z][A-Za-z\s'\-]*?)(?:\s*\(([^)]+)\))?\s*(?:[-–—].*)?$/);
      if (wordMatch && wordMatch[1].trim().length >= 2) {
        flush();
        cur = {
          deck: currentDeck,
          lesson: currentLesson,
          word: wordMatch[1].trim(),
          pos: wordMatch[2] ? wordMatch[2].trim() : '',
          persian: '',
          pattern: '',
          collocations: [],
          synonyms: [],
          wordFamily: '',
          example: '',
          exampleFa: ''
        };
        continue;
      }
    }

    if (!cur) continue;

    // تشخیص فیلدها با بولت‌های متنوع (*, -, •, عدد) و با یا بدون **
    const fieldLine = line.replace(/^(?:[-*•]+|\d+[.)])\s*/, '');
    const fieldMatch = fieldLine.match(/^(?:\*\*)?([^:*：]+?)(?:\*\*)?\s*[:：]\s*(?:\*\*)?\s*(.+)$/);
    if (!fieldMatch) continue;

    const label = fieldMatch[1].replace(/\*\*/g, '').replace(/\u200c/g, '').trim();
    const val = fieldMatch[2].trim();
    if (!val) continue;

    if (/^(?:معادل فارسی|معنی فارسی|معنی)$/.test(label)) {
      cur.persian = val;
    } else if (/^(?:ساختار و حرف اضافه|ساختار \/ حرف اضافه|ساختار|حرف اضافه)$/.test(label)) {
      cur.pattern = val;
    } else if (/^(?:کالوکیشنها|کالوکیشن)$/.test(label)) {
      cur.collocations = splitOutsideParens(val, true);
    } else if (/^(?:مترادف و پارافریز|مترادفها|مترادف)$/.test(label)) {
      cur.synonyms = splitOutsideParens(val, true);
    } else if (/^(?:خانواده کلمه|خانواده)$/.test(label)) {
      cur.wordFamily = val;
    } else if (/^(?:مثال انگلیسی|مثال)$/.test(label)) {
      cur.example = val;
    } else if (/^(?:ترجمه مثال|ترجمه)$/.test(label)) {
      cur.exampleFa = val;
    }
  }

  flush();
  return results;
}

// وضعیت جاری اپلیکیشن
let state = createEmptyState();
let activeTab = 'vocab';
let vocabMode = 'flashcard';
let selectedDeck = 'ALL';
let selectedLesson = 'ALL';
let queue = [];
let isFlipped = false;
let clozeAnswered = false;
let activeGrammarId = GRAMMAR_MODULES[0].id;
let quizState = { questions: [], index: 0, answers: [], type: 'mixed' };
let resetConfirmArmed = false;

function loadState() {
  let merged = mergeStates(createEmptyState(), { words: DEFAULT_WORDS });

  // ۲. مهاجرت و ادغام از کلیدهای قدیمی و کلید فعلی LocalStorage
  for (const key of (STORAGE_KEY === GUEST_KEY ? [...LEGACY_KEYS, STORAGE_KEY] : [STORAGE_KEY])) {
    try {
      const raw = SafeStorage.get(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          merged = mergeStates(merged, parsed);
        }
      }
    } catch (_) {}
  }

  state = merged;
  saveStateLocal(false);
}

function saveStateLocal(flagUnsaved = true) {
  SafeStorage.set(STORAGE_KEY, JSON.stringify(state));
  if (flagUnsaved) sync?.changed();
}

// تولید فایل HTML کامل و مستقل با تمام داده‌ها (بدون توکن گیت‌هاب)
function toast(msg, type = 'info') {
  const cls = { success: 'bg-emerald-600', warning: 'bg-amber-600', error: 'bg-rose-600', info: 'bg-slate-800 dark:bg-slate-700' }[type] || 'bg-slate-800';
  const div = document.createElement('div');
  div.className = `pointer-events-auto px-4 py-2.5 rounded-2xl text-white text-xs sm:text-sm font-medium shadow-lg text-center transition-all duration-300 ${cls}`;
  div.textContent = msg;
  $('toastContainer').appendChild(div);
  setTimeout(() => { div.style.opacity = '0'; setTimeout(() => div.remove(), 250); }, 3200);
}

function speak(text) {
  const clean = stripFaParens(stripBold(text));
  if (!clean || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = state.meta.accent || 'en-US';
    u.rate = state.meta.rate || 1;
    const v = window.speechSynthesis.getVoices().find((x) => x.lang === u.lang);
    if (v) u.voice = v;
    window.speechSynthesis.speak(u);
  } catch (_) {}
}

function bumpStreak() {
  const t = todayStr();
  if (state.meta.lastStudyDate === t) return;
  state.meta.streak = state.meta.lastStudyDate === yesterdayStr() ? (state.meta.streak || 0) + 1 : 1;
  state.meta.lastStudyDate = t;
}

function wordRegex(word) {
  const c = (word || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!c) return null;
  const stem = c.length > 4 && /e$/i.test(c) ? c.slice(0, -1) : c;
  return new RegExp(`\\b(${c}|${stem}(?:s|es|ed|ing|d|ly)?)\\b`, 'gi');
}

function fmtHighlight(ex, w) {
  const s = escapeHtml(ex || '—');
  const cls = 'px-1.5 py-0.5 rounded-md bg-indigo-100 dark:bg-indigo-900/70 text-indigo-800 dark:text-indigo-200 font-bold';
  if (/\*\*(.+?)\*\*/.test(s)) return s.replace(/\*\*(.+?)\*\*/g, `<span class="${cls}">$1</span>`);
  const r = wordRegex(w);
  return r ? s.replace(r, `<span class="${cls}">$1</span>`) : s;
}

function fmtCloze(ex, w) {
  const s = escapeHtml(ex || '—');
  const blank = '<span class="inline-block px-3.5 py-0.5 mx-1 rounded-lg bg-indigo-100 dark:bg-indigo-950 border-b-2 border-indigo-500 text-indigo-600 dark:text-indigo-300 font-bold tracking-widest">________</span>';
  if (/\*\*(.+?)\*\*/.test(s)) return s.replace(/\*\*(.+?)\*\*/g, blank);
  const r = wordRegex(w);
  return r && r.test(s) ? s.replace(r, blank) : `${s} ${blank}`;
}

// منطق صف مرور SRS
function isDue(w) {
  if (w.status === 'mastered') return false;
  if (w.status === 'new') return w.inPack === true;
  return !w.nextReview || w.nextReview <= Date.now();
}

function rebuildQueue() {
  const list = state.words.filter((w) => {
    const deckOk = selectedDeck === 'ALL' || w.deck === selectedDeck;
    if (!deckOk) return false;
    if (selectedLesson !== 'ALL') {
      return w.lesson === Number(selectedLesson) && w.status !== 'mastered';
    }
    return isDue(w);
  }).sort((a, b) => (a.status === 'learning' && b.status === 'new' ? -1 : a.status === 'new' && b.status === 'learning' ? 1 : (a.nextReview || 0) - (b.nextReview || 0)));

  queue = list.map((w) => w.id);
  isFlipped = false;
  clozeAnswered = false;
  $('flashcard').classList.remove('is-flipped');
}

function currentWord() {
  return queue.length ? (state.words.find((w) => w.id === queue[0]) || null) : null;
}

function rateWord(action) {
  const w = currentWord();
  if (!w) return;
  bumpStreak();
  w.reviewCounters[sessionId] = (w.reviewCounters[sessionId] || 0) + 1;
  w.reviewCount = (w.reviewCount || 0) + 1;
  w.lastReviewed = Date.now();
  w.inPack = true;
  queue.shift();

  if (action === 'again') {
    w.status = 'learning'; w.srsStage = 0; w.nextReview = Date.now() + DAY_MS;
    queue.push(w.id);
    toast('در انتهای صف دوباره مرور می‌شود.', 'warning');
  } else if (action === 'review') {
    const idx = Math.min(w.srsStage || 0, SRS_INTERVALS.length - 1);
    const days = SRS_INTERVALS[idx];
    w.status = 'learning'; w.nextReview = Date.now() + days * DAY_MS;
    w.srsStage = Math.min(idx + 1, SRS_INTERVALS.length - 1);
    toast(`مرور بعدی: ${toFa(days)} روز بعد`, 'info');
  } else {
    w.status = 'mastered'; w.nextReview = null;
    toast(`«${w.word}» به لیست بلدها رفت!`, 'success');
  }

  isFlipped = false;
  clozeAnswered = false;
  $('flashcard').classList.remove('is-flipped');
  renderAll();
  saveStateLocal(true);
}

function pullPack() {
  const size = state.meta.packSize || 5;
  const pool = state.words.filter((w) =>
    w.status === 'new' && !w.inPack &&
    (selectedDeck === 'ALL' || w.deck === selectedDeck) &&
    (selectedLesson === 'ALL' || w.lesson === Number(selectedLesson))
  );
  if (!pool.length) {
    toast('کلمه جدیدی در این فیلتر باقی نمانده است.', 'warning');
    return;
  }
  const picked = pool.slice(0, size);
  picked.forEach((w) => {
    w.inPack = true;
    if (!queue.includes(w.id)) queue.push(w.id);
  });
  renderAll();
  saveStateLocal(true);
  toast(`+${toFa(picked.length)} کلمه جدید به صف مرور اضافه شد.`, 'success');
}

// ایمپورت فایل‌های .md با گزارش دقیق
function importMarkdownTexts(texts, fallbackDeck) {
  const beforeIds = new Set(state.words.map((w) => w.id));
  const parsedAll = [];
  for (const t of texts) {
    parsedAll.push(...parseMarkdownContent(t, fallbackDeck));
  }
  if (!parsedAll.length) {
    toast('کلمه معتبری در فایل/متن یافت نشد.', 'warning');
    return;
  }
  let newlyAdded = 0;
  let enriched = 0;
  const seenInBatch = new Set();
  for (const item of parsedAll) {
    if (seenInBatch.has(item.id)) continue;
    seenInBatch.add(item.id);
    if (beforeIds.has(item.id)) enriched++;
    else newlyAdded++;
  }

  state = mergeStates(state, { words: parsedAll });
  rebuildQueue();
  renderAll();
  saveStateLocal(true);
  toast(`پردازش ${toFa(seenInBatch.size)} کلمه: ${toFa(newlyAdded)} جدید، ${toFa(enriched)} غنی‌سازی شد (کل: ${toFa(state.words.length)} کلمه).`, 'success');
}

// رندر هدر و ناوبری
function renderChrome() {
  const masteredCount = state.words.filter((w) => w.status === 'mastered').length;
  $('pillTotal').textContent = toFa(state.words.length);
  $('pillMastered').textContent = toFa(masteredCount);
  $('pillStreak').textContent = toFa(state.meta.streak || 0);
  $('pullPackSizeLabel').textContent = toFa(state.meta.packSize || 5);

  document.querySelectorAll('.nav-tab-btn').forEach((b) => {
    const on = b.dataset.tab === activeTab;
    b.className = `nav-tab-btn flex-1 py-2.5 rounded-xl text-sm font-bold transition ${on ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-xs' : 'text-slate-500 hover:text-slate-800 dark:hover:text-white'}`;
  });
  document.querySelectorAll('.mobile-tab-btn').forEach((b) => {
    const on = b.dataset.tab === activeTab;
    b.className = `mobile-tab-btn flex flex-col items-center justify-center gap-1 text-xs font-bold transition ${on ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'}`;
  });

  $('viewVocab').classList.toggle('hidden', activeTab !== 'vocab');
  $('viewGrammar').classList.toggle('hidden', activeTab !== 'grammar');
  $('viewTest').classList.toggle('hidden', activeTab !== 'test');
}

// رندر تب ۱: لغات
function renderVocab() {
  const decks = [...new Set(state.words.map((w) => w.deck))].sort();
  $('deckSelect').innerHTML = `<option value="ALL">همه دک‌ها (${toFa(state.words.length)})</option>` +
    decks.map((d) => `<option value="${escapeHtml(d)}">${escapeHtml(d)} (${toFa(state.words.filter((w) => w.deck === d).length)})</option>`).join('');
  $('deckSelect').value = (selectedDeck === 'ALL' || decks.includes(selectedDeck)) ? selectedDeck : 'ALL';

  const lessonsPool = state.words.filter((w) => selectedDeck === 'ALL' || w.deck === selectedDeck);
  const lessons = [...new Set(lessonsPool.map((w) => w.lesson))].sort((a, b) => a - b);
  $('lessonSelect').innerHTML = `<option value="ALL">همه درس‌ها (SRS)</option>` +
    lessons.map((l) => `<option value="${l}">درس ${toFa(l)}</option>`).join('');
  $('lessonSelect').value = (selectedLesson === 'ALL' || lessons.includes(Number(selectedLesson))) ? String(selectedLesson) : 'ALL';

  const isFlash = vocabMode === 'flashcard';
  $('modeFlashBtn').className = `px-2.5 py-1.5 rounded-lg text-xs font-bold transition ${isFlash ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-xs' : 'text-slate-500'}`;
  $('modeClozeBtn').className = `px-2.5 py-1.5 rounded-lg text-xs font-bold transition ${!isFlash ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-xs' : 'text-slate-500'}`;

  // به‌روزرسانی کشوی بلدها در صورت باز بودن
  if (!$('masteredDrawer').classList.contains('hidden')) renderMasteredDrawer();

  const w = currentWord();
  if (!w) {
    $('flashcardContainer').classList.add('hidden');
    $('clozeMcqContainer').classList.add('hidden');
    $('vocabEmptyState').classList.remove('hidden');
    return;
  }

  $('vocabEmptyState').classList.add('hidden');
  $('flashcardContainer').classList.toggle('hidden', !isFlash);
  $('clozeMcqContainer').classList.toggle('hidden', isFlash);

  if (isFlash) {
    $('fcDeckLesson').textContent = `${w.deck} • Lesson ${w.lesson}`;
    $('fcQueueInfo').textContent = `صف مرور: ${toFa(queue.length)}`;
    $('fcWord').textContent = w.word;
    $('fcPos').textContent = w.pos ? `(${w.pos})` : '';
    $('fcWordBack').textContent = w.word;
    $('fcPosBack').textContent = w.pos ? `(${w.pos})` : '';
    $('fcPersian').textContent = w.persian || '—';
    $('fcExample').innerHTML = fmtHighlight(w.example, w.word);
    $('fcExampleFa').textContent = w.exampleFa || '—';

    const hasPat = Boolean(w.pattern && w.pattern !== '—');
    const hasCol = w.collocations.length > 0;
    const hasSyn = w.synonyms.length > 0;
    const hasFam = Boolean(w.wordFamily && w.wordFamily !== '—');
    $('fcEnrichBox').classList.toggle('hidden', !(hasPat || hasCol || hasSyn || hasFam));

    $('fcPatternRow').classList.toggle('hidden', !hasPat);
    if (hasPat) $('fcPattern').textContent = w.pattern;

    $('fcColRow').classList.toggle('hidden', !hasCol);
    if (hasCol) {
      $('fcCollocations').innerHTML = w.collocations.map((c) => `<button type="button" data-speak="${escapeHtml(stripFaParens(c))}" class="speak-btn px-2.5 py-1 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-indigo-400 text-xs font-medium">${escapeHtml(c)}</button>`).join('');
    }

    $('fcSynRow').classList.toggle('hidden', !hasSyn);
    if (hasSyn) {
      $('fcSynonyms').innerHTML = w.synonyms.map((s) => `<button type="button" data-speak="${escapeHtml(s)}" class="speak-btn px-2.5 py-1 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800/60 text-emerald-700 dark:text-emerald-300 text-xs font-en font-medium">${escapeHtml(s)}</button>`).join('');
    }

    $('fcFamRow').classList.toggle('hidden', !hasFam);
    if (hasFam) $('fcFamily').textContent = w.wordFamily;

    const nextDays = SRS_INTERVALS[Math.min(w.srsStage || 0, SRS_INTERVALS.length - 1)];
    $('srsNextLabel').textContent = `${toFa(nextDays)} روز بعد`;
  } else {
    renderClozeMcq(w);
  }
}

function renderClozeMcq(w) {
  $('clDeckLesson').textContent = `${w.deck} • Lesson ${w.lesson}`;
  $('clQueueInfo').textContent = `صف مرور: ${toFa(queue.length)}`;
  $('clSentence').innerHTML = fmtCloze(w.example, w.word);
  $('clHint').textContent = w.persian || '—';
  $('clFeedbackPanel').classList.add('hidden');
  clozeAnswered = false;

  // اولویت به گمراه‌کننده‌های هم‌نقش (POS مشابه)
  const samePos = state.words.filter((x) => x.id !== w.id && w.pos && x.pos && x.pos.split('/')[0] === w.pos.split('/')[0]).sort(() => Math.random() - 0.5);
  const others = state.words.filter((x) => x.id !== w.id && !samePos.includes(x)).sort(() => Math.random() - 0.5);
  const distractors = [...samePos, ...others].slice(0, 3);
  const options = [w, ...distractors].sort(() => Math.random() - 0.5);

  $('clOptionsGrid').innerHTML = options.map((opt) => `
    <button type="button" data-opt-id="${escapeHtml(opt.id)}" class="cl-opt-btn py-3 px-4 rounded-2xl bg-slate-50 dark:bg-slate-800/70 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 border border-slate-200 dark:border-slate-700 text-sm font-en font-bold text-slate-800 dark:text-slate-100 transition active:scale-[0.98]">
      ${escapeHtml(opt.word)}
    </button>
  `).join('');
}

function handleClozeOption(optId) {
  if (clozeAnswered) return;
  const w = currentWord();
  if (!w) return;
  clozeAnswered = true;
  const ok = optId === w.id;

  document.querySelectorAll('.cl-opt-btn').forEach((btn) => {
    btn.disabled = true;
    const id = btn.dataset.optId;
    if (id === w.id) btn.className = 'cl-opt-btn py-3 px-4 rounded-2xl bg-emerald-100 dark:bg-emerald-950/70 border-2 border-emerald-500 text-emerald-800 dark:text-emerald-200 text-sm font-en font-extrabold';
    else if (id === optId && !ok) btn.className = 'cl-opt-btn py-3 px-4 rounded-2xl bg-rose-100 dark:bg-rose-950/70 border-2 border-rose-500 text-rose-800 dark:text-rose-200 text-sm font-en font-bold';
    else btn.className += ' opacity-50';
  });

  $('clSentence').innerHTML = fmtHighlight(w.example, w.word);
  $('clFeedbackTitle').textContent = ok ? '✅ کاملاً درست!' : `❌ پاسخ صحیح: ${w.word}`;
  $('clFeedbackTitle').className = `text-sm font-extrabold ${ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`;
  $('clFullFa').textContent = w.exampleFa || '';
  $('clCollocations').innerHTML = w.collocations.map((c) => `<span class="px-2 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px]">${escapeHtml(c)}</span>`).join('');
  $('clFeedbackPanel').classList.remove('hidden');
  speak(w.word);
}

function renderMasteredDrawer() {
  const mastered = state.words.filter((w) => w.status === 'mastered');
  $('masteredDrawerCount').textContent = toFa(mastered.length);
  $('masteredDrawerList').innerHTML = mastered.length
    ? mastered.map((w) => `
      <div class="rounded-xl bg-slate-50 dark:bg-slate-800/70 px-3 py-2 flex items-center justify-between gap-2 text-xs">
        <div class="truncate">
          <span class="font-en font-bold text-slate-900 dark:text-white">${escapeHtml(w.word)}</span>
          <span class="text-slate-400 mx-1">•</span>
          <span class="text-slate-600 dark:text-slate-300">${escapeHtml(w.persian)}</span>
        </div>
        <button type="button" data-restore-id="${escapeHtml(w.id)}" class="restore-word-btn shrink-0 px-2.5 py-1 rounded-lg bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300 font-bold">بازگردانی</button>
      </div>
    `).join('')
    : '<div class="text-center text-xs text-slate-400 py-3">هنوز کلمه‌ای در لیست بلدها نیست.</div>';
}

// رندر تب ۲: گرامر
function renderGrammar() {
  $('grammarChips').innerHTML = GRAMMAR_MODULES.map((g, i) => {
    const prog = state.grammarProgress[g.id];
    const mastered = prog && prog.status === 'mastered';
    const active = g.id === activeGrammarId;
    return `
      <button type="button" data-gr-id="${g.id}" class="gr-chip-btn shrink-0 px-3 py-1.5 rounded-xl text-xs font-bold border transition flex items-center gap-1.5 ${
        active ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800'
      }">
        <span>${toFa(i + 1)}. ${escapeHtml(g.titleFa)}</span>
        ${mastered ? '<span class="text-emerald-400">✓</span>' : ''}
      </button>
    `;
  }).join('');

  const g = GRAMMAR_MODULES.find((x) => x.id === activeGrammarId) || GRAMMAR_MODULES[0];
  const mastered = state.grammarProgress[g.id]?.status === 'mastered';
  $('grUseTag').textContent = g.useTag;
  $('grTitleFa').textContent = g.titleFa;
  $('grTitleEn').textContent = g.titleEn;
  $('grMasterBadge').textContent = mastered ? 'مسلط ✓' : 'در حال تمرین';
  $('grMasterBadge').className = `px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 ${mastered ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300' : 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300'}`;
  $('grFormula').textContent = g.formula;
  $('grBand6').textContent = g.band6;
  $('grBand7').innerHTML = fmtHighlight(g.band7, '');
  $('grWhy').textContent = g.why;
  $('grMistake').textContent = g.mistake;
  $('grCorrect').textContent = g.correct;

  $('grCheckQuestion').textContent = g.checkQ;
  $('grCheckFeedback').classList.add('hidden');
  $('grCheckOptions').innerHTML = g.checkOpts.map((opt, idx) => `
    <button type="button" data-gr-opt="${idx}" class="gr-check-opt py-2 px-3 rounded-xl bg-white dark:bg-slate-900 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-en font-bold transition">
      ${escapeHtml(opt)}
    </button>
  `).join('');
}

// رندر تب ۳: آزمون و تاریخچه نمرات
function renderScoreHistory() {
  const list = state.testHistory || [];
  $('historyCountBadge').textContent = `${toFa(list.length)} آزمون`;
  if (!list.length) {
    $('scoreHistoryList').innerHTML = '<div class="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 text-center text-xs text-slate-400">هنوز آزمونی ثبت نشده است.</div>';
    return;
  }
  const typeNames = { mixed: 'ترکیبی', vocab: 'لغت', grammar: 'گرامر' };
  $('scoreHistoryList').innerHTML = list.slice(0, 20).map((h) => `
    <div class="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-4 py-3 flex items-center justify-between text-xs">
      <div class="flex items-center gap-2.5">
        <span class="px-2 py-0.5 rounded-lg bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 font-bold">${typeNames[h.type] || 'آزمون'}</span>
        <span class="text-slate-400">${escapeHtml(h.date)}</span>
      </div>
      <div class="flex items-center gap-3 font-bold">
        <span>${toFa(Number(h.score))}/${toFa(Number(h.total))} (${toFa(Number(h.pct))}٪)</span>
        <span class="font-en px-2 py-0.5 rounded-lg bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300">Band ${escapeHtml(String(h.band))}</span>
      </div>
    </div>
  `).join('');
}

function buildDynamicVocabQuestions(count) {
  const pool = state.words.filter((w) => w.example && w.persian).sort(() => Math.random() - 0.5);
  const qs = [];
  for (const w of pool.slice(0, count)) {
    const distractors = state.words.filter((x) => x.id !== w.id).sort(() => Math.random() - 0.5).slice(0, 3);
    if (distractors.length < 3) break;
    const opts = [w.word, ...distractors.map((d) => d.word)].sort(() => Math.random() - 0.5);
    qs.push({
      type: 'vocab',
      tag: `دک ${w.deck} (پویا)`,
      q: stripBold(w.example).replace(wordRegex(w.word) || w.word, '________'),
      options: opts,
      ans: opts.indexOf(w.word),
      exp: `پاسخ «${w.word}» به معنای «${w.persian}» است. ${w.exampleFa || ''}`
    });
  }
  return qs;
}

function startTest() {
  const type = $('testTypeSelect').value;
  const count = parseInt($('testCountSelect').value, 10) || 10;
  let bank = IELTS_TEST_BANK.filter((q) => type === 'mixed' || q.type === type);
  if (type === 'vocab' || type === 'mixed') {
    bank = [...bank, ...buildDynamicVocabQuestions(Math.ceil(count / 2))];
  }
  const selected = bank.sort(() => Math.random() - 0.5).slice(0, count);
  quizState = { questions: selected, index: 0, answers: [], type };
  $('testLauncher').classList.add('hidden');
  $('testResult').classList.add('hidden');
  $('testActive').classList.remove('hidden');
  renderQuizQuestion();
}

function renderQuizQuestion() {
  const q = quizState.questions[quizState.index];
  const total = quizState.questions.length;
  $('quizProgressText').textContent = `سوال ${toFa(quizState.index + 1)} از ${toFa(total)}`;
  $('quizProgressBar').style.width = `${Math.round(((quizState.index + 1) / total) * 100)}%`;
  $('quizCategoryTag').textContent = q.tag;
  $('quizQuestion').textContent = q.q;
  $('quizExplainBox').classList.add('hidden');

  $('quizOptions').innerHTML = q.options.map((opt, idx) => `
    <button type="button" data-q-opt="${idx}" class="quiz-opt-btn w-full text-left py-3 px-4 rounded-2xl bg-slate-50 dark:bg-slate-800/70 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 border border-slate-200 dark:border-slate-700 text-sm font-en font-medium text-slate-800 dark:text-slate-100 transition">
      ${escapeHtml(opt)}
    </button>
  `).join('');
}

function answerQuiz(chosenIdx) {
  const q = quizState.questions[quizState.index];
  const correct = chosenIdx === q.ans;
  quizState.answers.push({ q, chosenIdx, correct });

  document.querySelectorAll('.quiz-opt-btn').forEach((btn) => {
    btn.disabled = true;
    const idx = parseInt(btn.dataset.qOpt, 10);
    if (idx === q.ans) btn.className = 'quiz-opt-btn w-full text-left py-3 px-4 rounded-2xl bg-emerald-100 dark:bg-emerald-950/70 border-2 border-emerald-500 text-emerald-800 dark:text-emerald-200 text-sm font-en font-bold';
    else if (idx === chosenIdx && !correct) btn.className = 'quiz-opt-btn w-full text-left py-3 px-4 rounded-2xl bg-rose-100 dark:bg-rose-950/70 border-2 border-rose-500 text-rose-800 dark:text-rose-200 text-sm font-en font-bold';
    else btn.className += ' opacity-50';
  });

  $('quizExplainStatus').textContent = correct ? '✅ پاسخ صحیح' : '❌ پاسخ نادرست';
  $('quizExplainStatus').className = `text-xs font-extrabold ${correct ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`;
  $('quizExplainText').textContent = q.exp;
  $('quizNextBtn').textContent = quizState.index + 1 >= quizState.questions.length ? 'مشاهده نتیجه نهایی' : 'سوال بعدی';
  $('quizExplainBox').classList.remove('hidden');
}

function finishQuiz() {
  const total = quizState.questions.length;
  const score = quizState.answers.filter((a) => a.correct).length;
  const pct = Math.round((score / total) * 100);
  const band = pct >= 90 ? '8.0' : pct >= 80 ? '7.5' : pct >= 70 ? '7.0' : pct >= 60 ? '6.5' : pct >= 50 ? '6.0' : '5.5';

  bumpStreak();
  state.testHistory.unshift({ id: crypto.randomUUID(), ts: Date.now(), date: todayStr(), type: quizState.type, score, total, pct, band });
  saveStateLocal(true);

  $('testActive').classList.add('hidden');
  $('testResult').classList.remove('hidden');
  $('resScore').textContent = `${toFa(score)}/${toFa(total)}`;
  $('resBand').textContent = band;
  $('resPercent').textContent = `دقت پاسخ‌دهی: ${toFa(pct)} درصد`;

  const mistakes = quizState.answers.filter((a) => !a.correct);
  $('resReviewList').innerHTML = mistakes.length
    ? `<div class="text-xs font-extrabold text-slate-500 px-1">مرور اشتباهات (${toFa(mistakes.length)} مورد):</div>` +
      mistakes.map((m) => `
        <div class="rounded-2xl bg-white dark:bg-slate-900 border border-rose-200/70 dark:border-rose-900/50 p-4 space-y-1.5 text-xs">
          <p class="font-en font-semibold text-slate-800 dark:text-slate-100" dir="ltr">${escapeHtml(m.q.q)}</p>
          <div class="text-emerald-600 dark:text-emerald-400 font-bold" dir="ltr">✓ ${escapeHtml(m.q.options[m.q.ans])}</div>
          <p class="text-slate-500 dark:text-slate-400">${escapeHtml(m.q.exp)}</p>
        </div>
      `).join('')
    : '<div class="rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 p-4 text-center text-xs font-bold text-emerald-700 dark:text-emerald-300">عالی! هیچ اشتباهی در این آزمون نداشتید.</div>';

  renderChrome();
  renderScoreHistory();
}

// تنظیمات ظاهری و ترجیحات مطالعه
function applySettingsUI() {
  const dark = state.meta.theme === 'dark';
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.classList.toggle('light', !dark);
  $('themeColorMeta').setAttribute('content', dark ? '#020617' : '#f8fafc');

  const isUS = state.meta.accent === 'en-US';
  $('setAccentUS').className = `py-1.5 rounded-lg transition ${isUS ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-300 shadow-xs' : 'text-slate-500'}`;
  $('setAccentGB').className = `py-1.5 rounded-lg transition ${!isUS ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-300 shadow-xs' : 'text-slate-500'}`;
  const isSlow = state.meta.rate < 1;
  $('setRateSlow').className = `py-1.5 rounded-lg transition ${isSlow ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-300 shadow-xs' : 'text-slate-500'}`;
  $('setRateNorm').className = `py-1.5 rounded-lg transition ${!isSlow ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-300 shadow-xs' : 'text-slate-500'}`;
  $('setPackSize').value = String(state.meta.packSize || 5);
}

function renderAll() {
  renderChrome();
  if (activeTab === 'vocab') renderVocab();
  else if (activeTab === 'grammar') renderGrammar();
  else if (activeTab === 'test') renderScoreHistory();
}

function bindEvents() {
  // دکمه ذخیره یک‌کلیکی کل اپ

  // تب‌ها
  document.querySelectorAll('.nav-tab-btn, .mobile-tab-btn').forEach((b) => {
    b.addEventListener('click', () => { activeTab = b.dataset.tab; renderAll(); });
  });

  // کنترل‌های لغات
  $('modeFlashBtn').addEventListener('click', () => { vocabMode = 'flashcard'; renderVocab(); });
  $('modeClozeBtn').addEventListener('click', () => { vocabMode = 'cloze'; renderVocab(); });
  $('deckSelect').addEventListener('change', (e) => { selectedDeck = e.target.value; selectedLesson = 'ALL'; rebuildQueue(); renderVocab(); });
  $('lessonSelect').addEventListener('change', (e) => { selectedLesson = e.target.value; rebuildQueue(); renderVocab(); });
  $('pullPackBtn').addEventListener('click', pullPack);

  // کشوهای جستجو و بلدها
  $('toggleSearchBtn').addEventListener('click', () => {
    $('masteredDrawer').classList.add('hidden');
    $('quickSearchWrap').classList.toggle('hidden');
    if (!$('quickSearchWrap').classList.contains('hidden')) $('quickSearchInput').focus();
  });
  $('closeSearchBtn').addEventListener('click', () => $('quickSearchWrap').classList.add('hidden'));
  $('toggleMasteredBtn').addEventListener('click', () => {
    $('quickSearchWrap').classList.add('hidden');
    $('masteredDrawer').classList.toggle('hidden');
    if (!$('masteredDrawer').classList.contains('hidden')) renderMasteredDrawer();
  });
  $('closeMasteredBtn').addEventListener('click', () => $('masteredDrawer').classList.add('hidden'));

  $('quickSearchInput').addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    if (!q) { $('quickSearchResults').innerHTML = ''; return; }
    const hits = state.words.filter((w) =>
      w.word.toLowerCase().includes(q) ||
      w.persian.toLowerCase().includes(q) ||
      w.collocations.some((c) => c.toLowerCase().includes(q))
    ).slice(0, 20);
    $('quickSearchResults').innerHTML = hits.length
      ? hits.map((w) => `
        <div class="rounded-xl bg-slate-50 dark:bg-slate-800/70 px-3 py-2 flex items-center justify-between gap-2 text-xs">
          <div class="truncate">
            <span class="font-en font-bold text-slate-900 dark:text-white">${escapeHtml(w.word)}</span>
            <span class="text-slate-400 mx-1">•</span>
            <span class="text-indigo-600 dark:text-indigo-300 font-semibold">${escapeHtml(w.persian)}</span>
          </div>
          <button type="button" data-speak="${escapeHtml(w.word)}" class="speak-btn p-1.5 rounded-lg bg-white dark:bg-slate-900 text-indigo-600">🔊</button>
        </div>
      `).join('')
      : '<div class="text-center text-xs text-slate-400 py-2">نتیجه‌ای یافت نشد.</div>';
  });

  // فلش‌کارت و کلوز
  $('flashcard').addEventListener('click', (e) => {
    if (!e.target.closest('button')) {
      isFlipped = !isFlipped;
      $('flashcard').classList.toggle('is-flipped', isFlipped);
    }
  });
  $('fcSpeakFront').addEventListener('click', (e) => { e.stopPropagation(); const w = currentWord(); if (w) speak(w.word); });
  $('fcSpeakBack').addEventListener('click', (e) => { e.stopPropagation(); const w = currentWord(); if (w) speak(w.word); });
  $('fcSpeakExample').addEventListener('click', (e) => { e.stopPropagation(); const w = currentWord(); if (w) speak(w.example); });
  $('srsAgainBtn').addEventListener('click', () => rateWord('again'));
  $('srsReviewBtn').addEventListener('click', () => rateWord('review'));
  $('srsMasterBtn').addEventListener('click', () => rateWord('mastered'));
  $('clSpeakBtn').addEventListener('click', () => { const w = currentWord(); if (w) speak(w.word); });

  // گرامر
  $('grSpeakBand7').addEventListener('click', () => {
    const g = GRAMMAR_MODULES.find((x) => x.id === activeGrammarId);
    if (g) speak(g.band7);
  });
  $('grPracticeBtn').addEventListener('click', () => {
    state.grammarProgress[activeGrammarId] = { status: 'learning', lastReviewed: Date.now() };
    bumpStreak(); saveStateLocal(true);
    const idx = GRAMMAR_MODULES.findIndex((x) => x.id === activeGrammarId);
    activeGrammarId = GRAMMAR_MODULES[(idx + 1) % GRAMMAR_MODULES.length].id;
    renderAll(); toast('در لیست تمرین نگه داشته شد.', 'info');
  });
  $('grMasteredBtn').addEventListener('click', () => {
    state.grammarProgress[activeGrammarId] = { status: 'mastered', lastReviewed: Date.now() };
    bumpStreak(); saveStateLocal(true);
    const idx = GRAMMAR_MODULES.findIndex((x) => x.id === activeGrammarId);
    activeGrammarId = GRAMMAR_MODULES[(idx + 1) % GRAMMAR_MODULES.length].id;
    renderAll(); toast('تسلط بر این ساختار ثبت شد ✓', 'success');
  });

  // آزمون
  $('startTestBtn').addEventListener('click', startTest);
  $('quitTestBtn').addEventListener('click', () => { $('testActive').classList.add('hidden'); $('testLauncher').classList.remove('hidden'); });
  $('quizNextBtn').addEventListener('click', () => {
    quizState.index++;
    if (quizState.index >= quizState.questions.length) finishQuiz();
    else renderQuizQuestion();
  });
  $('backToLauncherBtn').addEventListener('click', () => { $('testResult').classList.add('hidden'); $('testLauncher').classList.remove('hidden'); });

  // مودال تنظیمات
  const closeSettings = () => { $('settingsModal').classList.add('hidden'); resetConfirmArmed = false; $('resetAllBtn').textContent = 'بازنشانی کامل'; };
  $('openSettingsBtn').addEventListener('click', () => $('settingsModal').classList.remove('hidden'));
  $('closeSettingsBtn').addEventListener('click', closeSettings);
  $('settingsModal').addEventListener('click', (e) => { if (e.target === $('settingsModal')) closeSettings(); });

  $('mdFileInput').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    const texts = [];
    for (const f of files) { try { texts.push(await f.text()); } catch (_) {} }
    e.target.value = '';
    if (texts.length) importMarkdownTexts(texts, $('mdDeckNameInput').value.trim() || '504');
  });
  $('mdPasteConfirmBtn').addEventListener('click', () => {
    const t = $('mdPasteInput').value.trim();
    if (!t) { toast('ابتدا متن .md را پیست کنید.', 'warning'); return; }
    importMarkdownTexts([t], $('mdDeckNameInput').value.trim() || '504');
    $('mdPasteInput').value = '';
  });

  // دانلود بکاپ JSON
  $('exportJsonBtn').addEventListener('click', () => {
    const exportObj = state;
    const blob = new Blob([JSON.stringify(exportObj, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `ielts7-v5-backup-${todayStr()}.json`; a.click();
    URL.revokeObjectURL(url);
    toast('فایل بکاپ JSON دانلود شد.', 'success');
  });

  // بازیابی هوشمند JSON (ادغام بدون حذف هیچ کلمه یا سابقه مرور)
  $('importJsonInput').addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const incoming = JSON.parse(await f.text());
      if (!Array.isArray(incoming.words)) throw new Error();
      const beforeCount = state.words.length;
      const incomingReviewed = incoming.words.filter((w) => w.status && w.status !== 'new').length;
      state = mergeStates(state, incoming);
      const added = Math.max(0, state.words.length - beforeCount);
      applySettingsUI();
      rebuildQueue();
      renderAll();
      saveStateLocal(true);
      toast(`ادغام کامل شد: ${toFa(state.words.length)} کلمه کل (${toFa(added)} جدید اضافه و ${toFa(incomingReviewed)} سابقه مرور حفظ شد).`, 'success');
    } catch (_) {
      toast('فایل JSON معتبر نیست.', 'error');
    }
    e.target.value = '';
  });

  // تنظیمات مطالعه
  $('setAccentUS').addEventListener('click', () => { state.meta.settingsAt = Date.now(); state.meta.accent = 'en-US'; applySettingsUI(); saveStateLocal(true); });
  $('setAccentGB').addEventListener('click', () => { state.meta.settingsAt = Date.now(); state.meta.accent = 'en-GB'; applySettingsUI(); saveStateLocal(true); });
  $('setRateSlow').addEventListener('click', () => { state.meta.settingsAt = Date.now(); state.meta.rate = 0.75; applySettingsUI(); saveStateLocal(true); });
  $('setRateNorm').addEventListener('click', () => { state.meta.settingsAt = Date.now(); state.meta.rate = 1; applySettingsUI(); saveStateLocal(true); });
  $('setPackSize').addEventListener('change', (e) => { state.meta.settingsAt = Date.now(); state.meta.packSize = parseInt(e.target.value, 10) || 5; renderChrome(); saveStateLocal(true); });
  $('setThemeBtn').addEventListener('click', () => { state.meta.settingsAt = Date.now(); state.meta.theme = state.meta.theme === 'dark' ? 'light' : 'dark'; applySettingsUI(); saveStateLocal(true); });


  // بازنشانی دو مرحله‌ای بدون confirm()
  $('resetAllBtn').addEventListener('click', () => {
    if (STORAGE_KEY !== GUEST_KEY) { toast('برای بازنشانی حافظهٔ مهمان، ابتدا خارج شوید.'); return; }
    if (!resetConfirmArmed) {
      resetConfirmArmed = true;
      $('resetAllBtn').textContent = 'مطمئنید؟ دوباره بزنید';
      setTimeout(() => { resetConfirmArmed = false; $('resetAllBtn').textContent = 'بازنشانی کامل'; }, 4000);
      return;
    }
    (STORAGE_KEY === GUEST_KEY ? [STORAGE_KEY, ...LEGACY_KEYS] : [STORAGE_KEY]).forEach((k) => SafeStorage.remove(k));
    state = mergeStates(createEmptyState(), { words: DEFAULT_WORDS });
    resetConfirmArmed = false;
    $('resetAllBtn').textContent = 'بازنشانی کامل';
    applySettingsUI();
    rebuildQueue();
    renderAll();
    saveStateLocal(false);
    toast('حافظه محلی مرورگر بازنشانی شد.', 'warning');
  });

  // رویدادهای پویا (Delegation)
  document.addEventListener('click', (e) => {
    const sp = e.target.closest('.speak-btn');
    if (sp) { e.stopPropagation(); speak(sp.dataset.speak); return; }

    const clOpt = e.target.closest('.cl-opt-btn');
    if (clOpt) { handleClozeOption(clOpt.dataset.optId); return; }

    const clRate = e.target.closest('.cl-rate-btn');
    if (clRate) { rateWord(clRate.dataset.clRate); return; }

    const grChip = e.target.closest('.gr-chip-btn');
    if (grChip) { activeGrammarId = grChip.dataset.grId; renderGrammar(); return; }

    const grOpt = e.target.closest('.gr-check-opt');
    if (grOpt) {
      const g = GRAMMAR_MODULES.find((x) => x.id === activeGrammarId);
      if (!g) return;
      const idx = parseInt(grOpt.dataset.grOpt, 10);
      const ok = idx === g.checkAns;
      $('grCheckFeedback').classList.remove('hidden', 'bg-emerald-100', 'text-emerald-800', 'bg-rose-100', 'text-rose-800');
      if (ok) {
        $('grCheckFeedback').classList.add('bg-emerald-100', 'text-emerald-800');
        $('grCheckFeedback').textContent = '✅ کاملاً درست! ساختار آیلتس ۷ را دقیق تشخیص دادید.';
      } else {
        $('grCheckFeedback').classList.add('bg-rose-100', 'text-rose-800');
        $('grCheckFeedback').textContent = `❌ پاسخ صحیح: ${g.checkOpts[g.checkAns]}`;
      }
      return;
    }

    const qOpt = e.target.closest('.quiz-opt-btn');
    if (qOpt) { answerQuiz(parseInt(qOpt.dataset.qOpt, 10)); return; }

    const resBtn = e.target.closest('.restore-word-btn');
    if (resBtn) {
      const w = state.words.find((x) => x.id === resBtn.dataset.restoreId);
      if (w) {
        w.lastReviewed = Date.now(); w.status = 'learning'; w.inPack = true; w.srsStage = 0; w.nextReview = Date.now();
        rebuildQueue(); renderAll(); saveStateLocal(true);
        toast(`«${w.word}» دوباره به چرخه مرور برگشت.`, 'info');
      }
    }
  });

  // میانبرهای صفحه‌کلید
  document.addEventListener('keydown', (e) => {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    if (!$('settingsModal').classList.contains('hidden')) {
      if (e.key === 'Escape') closeSettings();
      return;
    }
    if (activeTab !== 'vocab' || !currentWord()) return;
    if (e.code === 'Space' && vocabMode === 'flashcard') {
      e.preventDefault();
      isFlipped = !isFlipped;
      $('flashcard').classList.toggle('is-flipped', isFlipped);
    } else if (e.key.toLowerCase() === 'p') {
      e.preventDefault(); speak(currentWord().word);
    } else if (e.key.toLowerCase() === 'e') {
      e.preventDefault(); speak(currentWord().example);
    } else if (e.key === '1') rateWord('again');
    else if (e.key === '2') rateWord('review');
    else if (e.key === '3') rateWord('mastered');
  });
}

const sessionId = crypto.randomUUID();
// اجرای فوری بدون وابستگی به window.load
SafeStorage.init();
if ('speechSynthesis' in window) window.speechSynthesis.getVoices();
STORAGE_KEY = SafeStorage.get('myEn.activeCache') || GUEST_KEY;
loadState();
applySettingsUI();
rebuildQueue();
bindEvents();
renderAll();
function selectAccount(user) {
  const key = user ? 'myEn.user.' + user.uid : GUEST_KEY;
  if (key === STORAGE_KEY) return;
  const guest = user && STORAGE_KEY === GUEST_KEY ? state : null;
  STORAGE_KEY = key;
  SafeStorage.set('myEn.activeCache', key);
  loadState();
  if (guest) {
    state = mergeStates(state, guest);
    saveStateLocal(false);
    if (SafeStorage.get(key) !== JSON.stringify(state)) {
      toast('حافظهٔ دستگاه پر است. از داده‌ها بکاپ بگیرید.', 'warning');
      return;
    }
    for (const old of [...LEGACY_KEYS, GUEST_KEY]) SafeStorage.remove(old);
  }
  selectedDeck = selectedLesson = 'ALL';
  $('quickSearchInput').value = '';
  $('quickSearchResults').replaceChildren();
  $('scoreHistoryList').replaceChildren();
  $('resReviewList').replaceChildren();
  $('testActive').classList.add('hidden');
  $('testResult').classList.add('hidden');
  $('testLauncher').classList.remove('hidden');
  $('masteredDrawerList').replaceChildren();
  applySettingsUI(); rebuildQueue(); renderAll();
}
function acceptRemote(incoming) {
  state = mergeStates(state, incoming);
  saveStateLocal(false);
  applySettingsUI(); rebuildQueue(); renderAll();
}
import('./sync.js').then(async ({connect}) => {
  sync = await connect({selectAccount, read: () => state, acceptRemote, mergeStates, base: DEFAULT_WORDS});
}).catch(() => {
  $('cloudStatus').textContent = 'آفلاین';
  $('login').onclick = () => location.reload();
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js', {updateViaCache:'none'}).catch(console.warn);
