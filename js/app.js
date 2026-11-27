async function loadData(name) {
  const response = await fetch(new URL('../data/' + name, import.meta.url));
  if (!response.ok) throw new Error('Could not load ' + name);
  return response.json();
}
const [DEFAULT_WORDS, {modules: GRAMMAR_MODULES, questions: IELTS_TEST_BANK}] =
  await Promise.all([loadData('words.json'), loadData('grammar.json')]);

const STORAGE_KEY = 'myen_room_v6_state';
const LEGACY_KEYS = ['ielts7_v5_selfcontained_state', 'ielts7_clean_v4_state', 'ielts7_vocab_grammar_v3', 'vocab_504_ielts7_state_v2'];
const HOUR_MS = 3600 * 1000;
const NEW_POOL_TARGET = 10;

// ۱۲ واژه غنی‌شده درس ۱ (دیتای پیش‌فرض + پشتیبانی خودکار از ./data/words.json)


// ۱۰ ساختار کلیدی گرامر آیلتس ۷+


// بانک استاندارد سوالات آیلتس آکادمیک


// ابزارک‌های کمکی
const $ = (id) => document.getElementById(id);
const toFa = (n) => String(n).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[d]);
const toEnDigits = (s) => String(s || '').replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
const dateKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const escapeHtml = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const stripBold = (s) => String(s || '').replace(/\*\*(.+?)\*\*/g, '$1');
const stripFaParens = (s) => String(s || '').replace(/\([^)]*[\u0600-\u06FF][^)]*\)/g, '').trim();
const normId = (w) => String(w || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

function fmtHoursFa(h) {
  if (h < 24) return `${toFa(Math.round(h))} ساعت`;
  const days = Math.round(h / 24);
  return `${toFa(days)} روز`;
}

function fmtClock(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function splitOutsideParens(str) {
  const clean = String(str || '').trim();
  if (!clean || clean === '—' || clean === '-') return [];
  if (clean.includes('|')) return clean.split('|').map((s) => s.trim()).filter(Boolean);
  const out = []; let buf = ''; let depth = 0;
  for (const ch of clean) {
    if (ch === '(' || ch === '（') depth++;
    else if ((ch === ')' || ch === '）') && depth > 0) depth--;
    if (depth === 0 && /[,،؛;]/.test(ch)) { if (buf.trim()) out.push(buf.trim()); buf = ''; }
    else buf += ch;
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

// نگاشت سازگار با نسخه‌های قبلی به ۴ وضعیت Flashcards Deluxe
function normalizeWord(raw) {
  const wordText = String(raw.word || '').trim();
  const id = normId(wordText || raw.id);
  const deck = String(raw.deck || '504').trim() || '504';
  let status = raw.status || 'pending';
  if (status === 'learning') status = 'active';
  else if (status === 'new' && !raw.inPack && raw.newStreak === undefined) status = 'pending';
  if (!['pending', 'new', 'active', 'mastered'].includes(status)) status = 'pending';

  const toArr = (v) => Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : splitOutsideParens(v);
  return {
    id, deck,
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
    newStreak: Number(raw.newStreak) || 0,
    intervalHours: Number(raw.intervalHours) || (status === 'active' ? 20 : 0),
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
    studyLogs: {}, // { "YYYY-MM-DD": { seconds, cardsReviewed, graduated } }
    grammarMastered: {}, // { gr1: true }
    testHistory: [],
    meta: { accent: 'en-US', rate: 1, theme: 'light' }
  };
}

function mergeStates(base, inc) {
  const b = base || createEmptyState();
  const i = inc || {};
  const map = new Map();

  const richerStr = (x, y) => {
    const sx = String(x || '').trim(), sy = String(y || '').trim();
    if (!sx || sx === '—') return sy;
    if (!sy || sy === '—') return sx;
    return sy.length > sx.length ? sy : sx;
  };
  const richerArr = (x, y) => {
    const ax = Array.isArray(x) ? x : [], ay = Array.isArray(y) ? y : [];
    if (ay.length !== ax.length) return ay.length > ax.length ? ay : ax;
    return ay.some((s) => /[\u0600-\u06FF]/.test(s)) ? ay : ax;
  };

  const addWord = (rawW) => {
    const w = normalizeWord(rawW);
    if (!w.id || !w.word) return;
    if (!map.has(w.id)) { map.set(w.id, w); return; }
    const ex = map.get(w.id);
    const exT = Number(ex.lastReviewed) || 0, wT = Number(w.lastReviewed) || 0;
    const win = (wT > exT || (wT === exT && w.reviewCount > ex.reviewCount) || (wT === exT && ex.status === 'pending' && w.status !== 'pending')) ? w : ex;
    const reviewCounters = {...ex.reviewCounters};
    for (const [device, count] of Object.entries(w.reviewCounters)) {
      reviewCounters[device] = Math.max(reviewCounters[device] || 0, count);
    }
    const reviewBase = Math.max(ex.reviewBase, w.reviewBase);
    map.set(w.id, {
      id: ex.id,
      deck: w.deck !== '504' ? w.deck : ex.deck,
      lesson: w.lesson || ex.lesson,
      word: ex.word.length >= w.word.length ? ex.word : w.word,
      pos: richerStr(ex.pos, w.pos),
      persian: richerStr(ex.persian, w.persian),
      pattern: richerStr(ex.pattern, w.pattern),
      collocations: richerArr(ex.collocations, w.collocations),
      synonyms: richerArr(ex.synonyms, w.synonyms),
      wordFamily: richerStr(ex.wordFamily, w.wordFamily),
      example: /\*\*.+?\*\*/.test(w.example) && !/\*\*.+?\*\*/.test(ex.example) ? w.example : richerStr(ex.example, w.example),
      exampleFa: richerStr(ex.exampleFa, w.exampleFa),
      status: win.status,
      newStreak: win.newStreak,
      intervalHours: win.intervalHours,
      nextReview: win.nextReview,
      reviewCounters, reviewBase,
      reviewCount: reviewBase + Object.values(reviewCounters).reduce((sum, count) => sum + count, 0),
      lastReviewed: Math.max(exT, wT) || null
    });
  };

  (b.words || []).forEach(addWord);
  (i.words || []).forEach(addWord);

  // ادغام studyLogs (بیشینه برای هر روز)
  const logs = { ...(b.studyLogs || {}) };
  Object.entries(i.studyLogs || {}).forEach(([day, val]) => {
    const cur = logs[day] || { seconds: 0, cardsReviewed: 0, graduated: 0 };
    logs[day] = {
      seconds: Math.max(cur.seconds || 0, val.seconds || 0),
      cardsReviewed: Math.max(cur.cardsReviewed || 0, val.cardsReviewed || 0),
      graduated: Math.max(cur.graduated || 0, val.graduated || 0)
    };
  });

  // ادغام گرامر
  const gr = { ...(b.grammarMastered || {}) };
  Object.entries(i.grammarMastered || {}).forEach(([k, v]) => { if (v) gr[k] = true; });
  Object.entries({...b.grammarProgress, ...i.grammarProgress}).forEach(([k, v]) => { if (v?.status === 'mastered') gr[k] = true; });

  // ادغام تاریخچه آزمون‌ها
  const hMap = new Map();
  const addH = (h) => { if (h) hMap.set(h.id || `${h.date}_${h.score}_${h.total}`, h); };
  (b.testHistory || []).forEach(addH);
  (i.testHistory || []).forEach(addH);

  return {
    words: Array.from(map.values()).sort((a, b2) => a.deck.localeCompare(b2.deck) || a.lesson - b2.lesson),
    studyLogs: logs,
    grammarMastered: gr,
    grammarProgress: {...b.grammarProgress, ...i.grammarProgress},
    testHistory: Array.from(hMap.values()).sort((a, b2) => (b2.ts || 0) - (a.ts || 0)),
    meta: (b.meta?.settingsAt || 0) > (i.meta?.settingsAt || 0) ? {...i.meta, ...b.meta} : {...b.meta, ...i.meta}
  };
}

// پارسر مقاوم فایل .md
function parseMarkdown(text, fallbackDeck = '504') {
  const lines = String(text || '').split(/\r?\n/);
  let deck = fallbackDeck || '504', lesson = 1, cur = null;
  const out = [];
  const flush = () => { if (cur && cur.word && normId(cur.word)) out.push(normalizeWord(cur)); cur = null; };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const dMatch = line.match(/^(?:#+\s*)?Deck\s*[:：]\s*(.+)$/i);
    if (dMatch) { flush(); deck = dMatch[1].replace(/\*\*/g, '').trim() || deck; continue; }
    const enLine = toEnDigits(line.replace(/\*\*/g, ''));
    const lMatch = enLine.match(/^#+\s*(?:Lesson|درس)\s*(\d+)/i);
    if (lMatch) { flush(); lesson = parseInt(lMatch[1], 10) || 1; continue; }
    if (/^#{2,4}\s+/.test(line)) {
      const cleanH = toEnDigits(line.replace(/^#{2,4}\s+/, '').replace(/\*\*|__/g, '').trim());
      const wMatch = cleanH.match(/^(?:\d+\s*[.)\-:]\s*)?([A-Za-z][A-Za-z\s'\-]*?)(?:\s*\(([^)]+)\))?\s*(?:[-–—].*)?$/);
      if (wMatch && wMatch[1].trim().length >= 2) {
        flush();
        cur = { deck, lesson, word: wMatch[1].trim(), pos: wMatch[2] ? wMatch[2].trim() : '', status: 'pending' };
        continue;
      }
    }
    if (!cur) continue;
    const fLine = line.replace(/^(?:[-*•]+|\d+[.)])\s*/, '');
    const fMatch = fLine.match(/^(?:\*\*)?([^:*：]+?)(?:\*\*)?\s*[:：]\s*(?:\*\*)?\s*(.+)$/);
    if (!fMatch) continue;
    const lbl = fMatch[1].replace(/\*\*/g, '').replace(/\u200c/g, '').trim();
    const val = fMatch[2].trim();
    if (/^(?:معادل فارسی|معنی فارسی|معنی)$/.test(lbl)) cur.persian = val;
    else if (/^(?:ساختار و حرف اضافه|ساختار \/ حرف اضافه|ساختار|حرف اضافه)$/.test(lbl)) cur.pattern = val;
    else if (/^(?:کالوکیشنها|کالوکیشن)$/.test(lbl)) cur.collocations = splitOutsideParens(val);
    else if (/^(?:مترادف و پارافریز|مترادفها|مترادف)$/.test(lbl)) cur.synonyms = splitOutsideParens(val);
    else if (/^(?:خانواده کلمه|خانواده)$/.test(lbl)) cur.wordFamily = val;
    else if (/^(?:مثال انگلیسی|مثال)$/.test(lbl)) cur.example = val;
    else if (/^(?:ترجمه مثال|ترجمه)$/.test(lbl)) cur.exampleFa = val;
  }
  flush();
  return out;
}

// وضعیت برنامه
let state = createEmptyState();
let selectedDeck = 'ALL';
let focusType = null; // 'vocab' | 'grammar' | 'test'
let vocabMode = 'flashcard'; // 'flashcard' | 'cloze'
let session = { goalType: 'words', goalVal: 5, reviewed: 0, activeTotal: 0, activeCorrect: 0, graduated: 0, seconds: 0, queue: [] };
let timerInterval = null;
let isFlipped = false;
let clozeDone = false;
let activeGrId = GRAMMAR_MODULES[0].id;
let quiz = { qs: [], idx: 0, ans: [], type: 'mixed' };

// Firebase Sync refs
let sync;
let cacheKey = STORAGE_KEY;
const deviceSession = crypto.randomUUID();

function toast(msg, type = 'info') {
  const bg = { success: 'bg-emerald-600', warning: 'bg-amber-600', error: 'bg-rose-600', info: 'bg-slate-800 dark:bg-slate-700' }[type] || 'bg-slate-800';
  const el = document.createElement('div');
  el.className = `pointer-events-auto px-4 py-2.5 rounded-2xl text-white text-xs font-semibold shadow-lg text-center transition-all ${bg}`;
  el.textContent = msg;
  $('toastWrap').appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 250); }, 2800);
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

function persist() {
  try { localStorage.setItem(cacheKey, JSON.stringify(state)); } catch (_) {}
}

function saveState() {
  persist();
  sync?.changed();
}

function loadCache(keys) {
  let merged = mergeStates(createEmptyState(), {words: DEFAULT_WORDS});
  for (const key of keys) {
    try { merged = mergeStates(merged, JSON.parse(localStorage.getItem(key))); } catch (_) {}
  }
  return merged;
}

function selectAccount(user) {
  const key = user ? 'myEn.user.' + user.uid : STORAGE_KEY;
  if (cacheKey === key) return;
  const guest = user && cacheKey === STORAGE_KEY ? state : null;
  cacheKey = key;
  state = loadCache(user ? [key] : [...LEGACY_KEYS, key]);
  if (guest) state = mergeStates(state, guest);
  persist();
  if (guest) {
    try {
      if (localStorage.getItem(key) === JSON.stringify(state)) {
        for (const oldKey of [...LEGACY_KEYS, STORAGE_KEY]) localStorage.removeItem(oldKey);
      }
    } catch (_) {}
  }
  try { localStorage.setItem('myEn.activeCache', key); } catch (_) {}
  stopTimer();
  focusType = null;
  selectedDeck = 'ALL';
  applyTheme();
  renderHome();
}

function acceptRemote(incoming) {
  state = mergeStates(state, incoming);
  persist();
  applyTheme();
  if (!$('screenHome').classList.contains('hidden')) renderHome();
}

// ==================== موتور SRS الهام‌گرفته از Flashcards Deluxe ====================
function getDeckWords() {
  return state.words.filter((w) => selectedDeck === 'ALL' || w.deck === selectedDeck);
}

function ensureNewPool() {
  const deckWords = getDeckWords();
  const currentNew = deckWords.filter((w) => w.status === 'new').length;
  if (currentNew < NEW_POOL_TARGET) {
    const needed = NEW_POOL_TARGET - currentNew;
    deckWords.filter((w) => w.status === 'pending').slice(0, needed).forEach((w) => {
      w.status = 'new';
      w.newStreak = 0;
    });
  }
}

function isActiveDue(w) {
  return w.status === 'active' && (!w.nextReview || w.nextReview <= Date.now());
}

function buildVocabQueue() {
  ensureNewPool();
  const deckWords = getDeckWords();
  const dueActive = deckWords.filter(isActiveDue).sort((a, b) => (a.nextReview || 0) - (b.nextReview || 0));
  const newPool = deckWords.filter((w) => w.status === 'new');
  return [...dueActive, ...newPool].map((w) => w.id);
}

function computeNextLabels(w) {
  if (w.status === 'new') {
    const nextStreak = (w.newStreak || 0) + 1;
    return {
      wrong: 'تکرار (۰/۳)',
      correct: nextStreak >= 3 ? '۲۰ ساعت (فعال)' : `مرحله ${toFa(nextStreak)}/۳`,
      strong: '۶۸ ساعت (فعال)'
    };
  }
  const curH = Math.max(8, w.intervalHours || 20);
  return {
    wrong: fmtHoursFa(clamp(curH * 0.5, 8, 144)),
    correct: fmtHoursFa(Math.round(curH * 1.4)),
    strong: fmtHoursFa(Math.round(curH * 2.2))
  };
}

function rateCurrentWord(rating) {
  const id = session.queue[0];
  const w = state.words.find((x) => x.id === id);
  if (!w) return;

  session.queue.shift();
  w.reviewCounters[deviceSession] = (w.reviewCounters[deviceSession] || 0) + 1;
  w.reviewCount = (w.reviewCount || 0) + 1;
  w.lastReviewed = Date.now();
  session.reviewed++;
  logCardStats(1, 0);

  if (w.status === 'new') {
    if (rating === 'wrong') {
      w.newStreak = 0;
      session.queue.push(w.id); // تکرار در همین نشست بدون جریمه دقت
    } else if (rating === 'correct') {
      w.newStreak = (w.newStreak || 0) + 1;
      if (w.newStreak >= 3) {
        w.status = 'active';
        w.intervalHours = 20;
        w.nextReview = Date.now() + 20 * HOUR_MS;
        session.graduated++;
        logCardStats(0, 1);
        toast(`«${w.word}» وارد حافظه بلندمدت شد!`, 'success');
      } else {
        session.queue.push(w.id);
      }
    } else if (rating === 'strong') {
      w.status = 'active';
      w.intervalHours = 68;
      w.nextReview = Date.now() + 68 * HOUR_MS;
      session.graduated++;
      logCardStats(0, 1);
      toast(`«${w.word}» مستقیم وارد حافظه بلندمدت شد!`, 'success');
    }
  } else {
    // کارت Active
    session.activeTotal++;
    const curH = Math.max(8, w.intervalHours || 20);
    if (rating === 'wrong') {
      w.intervalHours = Math.round(clamp(curH * 0.5, 8, 144));
      w.nextReview = Date.now() + w.intervalHours * HOUR_MS;
      session.queue.push(w.id); // بازپرسی در انتهای نشست
    } else if (rating === 'correct') {
      session.activeCorrect++;
      w.intervalHours = Math.round(curH * 1.4);
      w.nextReview = Date.now() + w.intervalHours * HOUR_MS;
    } else if (rating === 'strong') {
      session.activeCorrect++;
      w.intervalHours = Math.round(curH * 2.2);
      w.nextReview = Date.now() + w.intervalHours * HOUR_MS;
    }
  }

  saveState();

  // بررسی پایان هدف
  if (session.goalType === 'words' && session.reviewed >= session.goalVal) {
    finishSession();
    return;
  }
  if (!session.queue.length) {
    session.queue = buildVocabQueue();
    if (!session.queue.length) { finishSession(); return; }
  }
  isFlipped = false;
  clozeDone = false;
  $('flashcard').classList.remove('is-flipped');
  renderFocusVocab();
}

// ==================== ثبت زمان واقعی و هیت‌مپ ====================
function logSeconds(sec) {
  const key = dateKey();
  if (!state.studyLogs[key]) state.studyLogs[key] = { seconds: 0, cardsReviewed: 0, graduated: 0 };
  state.studyLogs[key].seconds += sec;
}

function logCardStats(cards, grad) {
  const key = dateKey();
  if (!state.studyLogs[key]) state.studyLogs[key] = { seconds: 0, cardsReviewed: 0, graduated: 0 };
  state.studyLogs[key].cardsReviewed += cards;
  state.studyLogs[key].graduated += grad;
}

function computeStreak() {
  let streak = 0;
  const d = new Date();
  for (let i = 0; i < 365; i++) {
    const k = dateKey(d);
    const log = state.studyLogs[k];
    if (log && (log.seconds >= 30 || log.cardsReviewed > 0)) {
      streak++;
    } else if (i > 0) {
      break;
    }
    d.setDate(d.getDate() - 1);
  }
  return streak;
}

function startTimer() {
  stopTimer();
  timerInterval = setInterval(() => {
    if (document.hidden) return; // مکث خودکار هنگام خروج از تب یا قفل صفحه
    session.seconds++;
    logSeconds(1);
    updateFocusHeader();
    if (session.seconds % 15 === 0) saveState();
    if (focusType === 'vocab' && session.goalType === 'time' && session.seconds >= session.goalVal * 60) {
      finishSession();
    }
  }, 1000);
}

function stopTimer() {
  if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
}

// ==================== رندر صحنه ۱: ورودی اتاق ====================
function showScreen(name) {
  $('screenHome').classList.toggle('hidden', name !== 'home');
  $('screenFocus').classList.toggle('hidden', name !== 'focus');
  $('screenComplete').classList.toggle('hidden', name !== 'complete');
}

function renderHome() {
  focusType = null;
  showScreen('home');
  const todaySec = state.studyLogs[dateKey()]?.seconds || 0;
  const totalSec = Object.values(state.studyLogs).reduce((acc, v) => acc + (v.seconds || 0), 0);
  $('homeTodayMin').textContent = `${toFa(Math.round(todaySec / 60))} دقیقه`;
  $('homeStreak').textContent = toFa(computeStreak());
  const hrs = (totalSec / 3600).toFixed(1).replace(/\.0$/, '');
  $('homeTotalHours').textContent = `${toFa(hrs)} ساعت`;

  // هیت‌مپ ۲۸ روزه
  const cells = [];
  for (let i = 27; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i);
    const k = dateKey(d);
    const mins = Math.round((state.studyLogs[k]?.seconds || 0) / 60);
    let cls = 'bg-slate-200/80 dark:bg-slate-800';
    if (mins >= 15) cls = 'bg-emerald-600 dark:bg-emerald-400';
    else if (mins >= 8) cls = 'bg-emerald-400 dark:bg-emerald-500';
    else if (mins >= 1) cls = 'bg-emerald-200 dark:bg-emerald-900/80';
    cells.push(`<div title="${k}: ${toFa(mins)} دقیقه" class="aspect-square rounded-md ${cls} transition-colors"></div>`);
  }
  $('heatmapGrid').innerHTML = cells.join('');

  // انتخابگر دک و آمار کلمات
  const decks = [...new Set(state.words.map((w) => w.deck))].sort();
  $('homeDeckSelect').innerHTML = `<option value="ALL">همه دک‌ها (${toFa(state.words.length)})</option>` +
    decks.map((d) => `<option value="${escapeHtml(d)}">${escapeHtml(d)} (${toFa(state.words.filter((w) => w.deck === d).length)})</option>`).join('');
  $('homeDeckSelect').value = (selectedDeck === 'ALL' || decks.includes(selectedDeck)) ? selectedDeck : 'ALL';

  ensureNewPool();
  const dw = getDeckWords();
  $('homeDueCount').textContent = toFa(dw.filter(isActiveDue).length);
  $('homeNewPoolCount').textContent = toFa(dw.filter((w) => w.status === 'new').length);
  $('homeActiveCount').textContent = toFa(dw.filter((w) => w.status === 'active' || w.status === 'mastered').length);

  // کارت‌های گرامر و آزمون
  const grCount = Object.values(state.grammarMastered).filter(Boolean).length;
  $('homeGrammarStat').textContent = `${toFa(grCount)} از ۱۰ ساختار مسلط`;
  const lastTest = state.testHistory[0];
  $('homeTestStat').textContent = lastTest ? `آخرین نتیجه: Band ${lastTest.band} (${toFa(lastTest.score)}/${toFa(lastTest.total)})` : 'هنوز آزمونی ثبت نشده';
}

// ==================== رندر صحنه ۲: اتاق تمرکز ====================
function startVocabSession(goalType, goalVal) {
  focusType = 'vocab';
  session = { goalType, goalVal, reviewed: 0, activeTotal: 0, activeCorrect: 0, graduated: 0, seconds: 0, queue: buildVocabQueue() };
  if (!session.queue.length) {
    toast('همه کلمات این دک مرور شده‌اند!', 'success');
    return;
  }
  showScreen('focus');
  $('focusVocabArea').classList.remove('hidden');
  $('focusGrammarArea').classList.add('hidden');
  $('focusTestArea').classList.add('hidden');
  $('vocabModeToggle').classList.remove('hidden');
  $('focusSpacer').classList.add('hidden');
  isFlipped = false; clozeDone = false;
  $('flashcard').classList.remove('is-flipped');
  renderFocusVocab();
  startTimer();
}

function updateFocusHeader() {
  if (focusType === 'vocab') {
    if (session.goalType === 'words') {
      $('focusProgressText').textContent = `${toFa(session.reviewed)} / ${toFa(session.goalVal)} لغت`;
      $('focusTimerBadge').textContent = fmtClock(session.seconds);
      $('focusProgressBar').style.width = `${Math.min(100, Math.round((session.reviewed / session.goalVal) * 100))}%`;
    } else {
      const targetSec = session.goalVal * 60;
      $('focusProgressText').textContent = `${toFa(session.reviewed)} لغت مرور شد`;
      $('focusTimerBadge').textContent = `${fmtClock(session.seconds)} / ${fmtClock(targetSec)}`;
      $('focusProgressBar').style.width = `${Math.min(100, Math.round((session.seconds / targetSec) * 100))}%`;
    }
  } else if (focusType === 'grammar') {
    $('focusProgressText').textContent = 'گرامر آیلتس ۷+';
    $('focusTimerBadge').textContent = fmtClock(session.seconds);
    $('focusProgressBar').style.width = `${Math.round((Object.values(state.grammarMastered).filter(Boolean).length / GRAMMAR_MODULES.length) * 100)}%`;
  } else if (focusType === 'test') {
    $('focusProgressText').textContent = 'آزمون آیلتس';
    $('focusTimerBadge').textContent = fmtClock(session.seconds);
  }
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

function renderFocusVocab() {
  updateFocusHeader();
  const w = state.words.find((x) => x.id === session.queue[0]);
  if (!w) { finishSession(); return; }

  const isFlash = vocabMode === 'flashcard';
  $('btnModeFlash').className = `px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${isFlash ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-xs' : 'text-slate-500'}`;
  $('btnModeCloze').className = `px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${!isFlash ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-xs' : 'text-slate-500'}`;
  $('fcWrap').classList.toggle('hidden', !isFlash);
  $('clozeWrap').classList.toggle('hidden', isFlash);

  const stateText = w.status === 'new' ? `تازه‌وارد ${toFa((w.newStreak || 0) + 1)}/۳` : `فعال (${fmtHoursFa(w.intervalHours || 20)})`;
  const labels = computeNextLabels(w);
  $('lblWrongInt').textContent = labels.wrong;
  $('lblCorrectInt').textContent = labels.correct;
  $('lblStrongInt').textContent = labels.strong;

  if (isFlash) {
    $('fcLessonBadge').textContent = `${w.deck} • L${w.lesson}`;
    $('fcStateBadge').textContent = stateText;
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
    $('fcEnrich').classList.toggle('hidden', !(hasPat || hasCol || hasSyn || hasFam));
    $('fcPatRow').classList.toggle('hidden', !hasPat);
    if (hasPat) $('fcPattern').textContent = w.pattern;
    $('fcColRow').classList.toggle('hidden', !hasCol);
    if (hasCol) $('fcCols').innerHTML = w.collocations.map((c) => `<button type="button" data-speak="${escapeHtml(stripFaParens(c))}" class="speak-btn px-2.5 py-1 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-indigo-400 text-xs">${escapeHtml(c)}</button>`).join('');
    $('fcSynRow').classList.toggle('hidden', !hasSyn);
    if (hasSyn) $('fcSyns').innerHTML = w.synonyms.map((s) => `<button type="button" data-speak="${escapeHtml(s)}" class="speak-btn px-2.5 py-1 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/70 dark:border-emerald-800/60 text-emerald-700 dark:text-emerald-300 text-xs font-en">${escapeHtml(s)}</button>`).join('');
    $('fcFamRow').classList.toggle('hidden', !hasFam);
    if (hasFam) $('fcFam').textContent = w.wordFamily;
  } else {
    $('clLessonBadge').textContent = `${w.deck} • L${w.lesson}`;
    $('clStateBadge').textContent = stateText;
    $('clSentence').innerHTML = fmtCloze(w.example, w.word);
    $('clHint').textContent = w.persian || '—';
    $('clFeedback').classList.add('hidden');
    clozeDone = false;
    const dist = state.words.filter((x) => x.id !== w.id).sort(() => Math.random() - 0.5).slice(0, 3);
    const opts = [w, ...dist].sort(() => Math.random() - 0.5);
    $('clOptions').innerHTML = opts.map((o) => `<button type="button" data-cl-id="${escapeHtml(o.id)}" class="cl-opt-btn py-3 px-4 rounded-2xl bg-slate-50 dark:bg-slate-800/70 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 border border-slate-200 dark:border-slate-700 text-sm font-en font-bold transition">${escapeHtml(o.word)}</button>`).join('');
  }
}

function finishSession() {
  stopTimer();
  saveState();
  showScreen('complete');
  const mins = Math.max(1, Math.round(session.seconds / 60));
  const todayMins = Math.round((state.studyLogs[dateKey()]?.seconds || 0) / 60);
  const acc = session.activeTotal > 0 ? Math.round((session.activeCorrect / session.activeTotal) * 100) : 100;
  $('sumSubtitle').textContent = `${toFa(session.reviewed)} کارت در این نشست مرور شد`;
  $('sumMinutes').textContent = `+${toFa(mins)} دقیقه`;
  $('sumAccuracy').textContent = `${toFa(acc)}٪`;
  $('sumGraduated').textContent = toFa(session.graduated);
  $('sumTodayTotal').textContent = `${toFa(todayMins)} دقیقه`;
  $('continueSessionBtn').textContent = session.goalType === 'words' ? 'ادامه (+۵ لغت)' : 'ادامه (+۵ دقیقه)';
}

// ==================== بخش گرامر و آزمون ====================
function openGrammarRoom() {
  focusType = 'grammar';
  session = { goalType: 'time', goalVal: 999, reviewed: 0, activeTotal: 0, activeCorrect: 0, graduated: 0, seconds: 0, queue: [] };
  showScreen('focus');
  $('focusVocabArea').classList.add('hidden');
  $('focusTestArea').classList.add('hidden');
  $('focusGrammarArea').classList.remove('hidden');
  $('vocabModeToggle').classList.add('hidden');
  $('focusSpacer').classList.remove('hidden');
  renderGrammar();
  startTimer();
}

function renderGrammar() {
  updateFocusHeader();
  $('grammarChips').innerHTML = GRAMMAR_MODULES.map((g, i) => {
    const m = Boolean(state.grammarMastered[g.id]);
    const on = g.id === activeGrId;
    return `<button type="button" data-gr-id="${g.id}" class="gr-chip shrink-0 px-3 py-1.5 rounded-xl text-xs font-bold border transition ${on ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800'}">${toFa(i + 1)}. ${escapeHtml(g.titleFa)} ${m ? '✓' : ''}</button>`;
  }).join('');

  const g = GRAMMAR_MODULES.find((x) => x.id === activeGrId) || GRAMMAR_MODULES[0];
  const m = Boolean(state.grammarMastered[g.id]);
  $('grUseTag').textContent = g.useTag;
  $('grTitleFa').textContent = g.titleFa;
  $('grTitleEn').textContent = g.titleEn;
  $('grMasterBadge').textContent = m ? 'مسلط ✓' : 'در حال تمرین';
  $('grMasterBadge').className = `px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 ${m ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300' : 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300'}`;
  $('grFormula').textContent = g.formula;
  $('grBand6').textContent = g.band6;
  $('grBand7').innerHTML = fmtHighlight(g.band7, '');
  $('grWhy').textContent = g.why;
  $('grMistake').textContent = g.mistake;
  $('grCorrect').textContent = g.correct;
  $('grCheckQ').textContent = g.checkQ;
  $('grCheckFb').classList.add('hidden');
  $('grCheckOpts').innerHTML = g.checkOpts.map((o, idx) => `<button type="button" data-gr-opt="${idx}" class="gr-opt py-2 px-3 rounded-xl bg-white dark:bg-slate-900 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 border border-slate-200 dark:border-slate-700 text-xs font-en font-bold">${escapeHtml(o)}</button>`).join('');
}

function openTestRoom() {
  focusType = 'test';
  session = { goalType: 'time', goalVal: 999, reviewed: 0, activeTotal: 0, activeCorrect: 0, graduated: 0, seconds: 0, queue: [] };
  showScreen('focus');
  $('focusVocabArea').classList.add('hidden');
  $('focusGrammarArea').classList.add('hidden');
  $('focusTestArea').classList.remove('hidden');
  $('vocabModeToggle').classList.add('hidden');
  $('focusSpacer').classList.remove('hidden');
  $('testSetupView').classList.remove('hidden');
  $('testRunView').classList.add('hidden');
  $('testDoneView').classList.add('hidden');
  renderTestHistory();
  startTimer();
}

function renderTestHistory() {
  $('testHistCount').textContent = `${toFa(state.testHistory.length)} آزمون`;
  const names = { mixed: 'ترکیبی', vocab: 'لغت', grammar: 'گرامر' };
  $('testHistList').innerHTML = state.testHistory.length
    ? state.testHistory.slice(0, 10).map((h) => `<div class="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-4 py-3 flex items-center justify-between text-xs"><div class="flex items-center gap-2"><span class="px-2 py-0.5 rounded-lg bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 font-bold">${names[h.type] || 'آزمون'}</span><span class="text-slate-400">${escapeHtml(h.date)}</span></div><div class="flex items-center gap-2.5 font-bold"><span>${toFa(Number(h.score))}/${toFa(Number(h.total))}</span><span class="font-en px-2 py-0.5 rounded-lg bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300">Band ${escapeHtml(String(h.band))}</span></div></div>`).join('')
    : '<div class="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 text-center text-xs text-slate-400">هنوز آزمونی ثبت نشده است.</div>';
}

function startQuiz() {
  const type = $('testTypeSel').value;
  const count = parseInt($('testCountSel').value, 10) || 10;
  let pool = IELTS_TEST_BANK.filter((q) => type === 'mixed' || q.type === type);
  if (type !== 'grammar') {
    const dyn = state.words.filter((w) => w.example && w.persian).sort(() => Math.random() - 0.5).slice(0, Math.ceil(count / 2)).map((w) => {
      const dist = state.words.filter((x) => x.id !== w.id).sort(() => Math.random() - 0.5).slice(0, 3);
      if (dist.length < 3) return null;
      const opts = [w.word, ...dist.map((d) => d.word)].sort(() => Math.random() - 0.5);
      return { type: 'vocab', tag: `دک ${w.deck}`, q: stripBold(w.example).replace(wordRegex(w.word) || w.word, '________'), options: opts, ans: opts.indexOf(w.word), exp: `پاسخ «${w.word}» (${w.persian}) است.` };
    }).filter(Boolean);
    pool = [...pool, ...dyn];
  }
  quiz = { qs: pool.sort(() => Math.random() - 0.5).slice(0, count), idx: 0, ans: [], type };
  $('testSetupView').classList.add('hidden');
  $('testRunView').classList.remove('hidden');
  renderQuizQ();
}

function renderQuizQ() {
  const q = quiz.qs[quiz.idx];
  $('focusProgressBar').style.width = `${Math.round(((quiz.idx + 1) / quiz.qs.length) * 100)}%`;
  $('qTag').textContent = `${q.tag} • سوال ${toFa(quiz.idx + 1)} از ${toFa(quiz.qs.length)}`;
  $('qText').textContent = q.q;
  $('qExpBox').classList.add('hidden');
  $('qOpts').innerHTML = q.options.map((o, i) => `<button type="button" data-q-opt="${i}" class="q-opt w-full text-left py-3 px-4 rounded-2xl bg-slate-50 dark:bg-slate-800/70 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 border border-slate-200 dark:border-slate-700 text-sm font-en font-medium">${escapeHtml(o)}</button>`).join('');
}

function applyTheme() {
  const dark = state.meta.theme === 'dark';
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.classList.toggle('light', !dark);
  $('themeColorMeta').setAttribute('content', dark ? '#020617' : '#f8fafc');
  const isUS = state.meta.accent === 'en-US';
  $('setUS').className = `py-1.5 rounded-lg transition ${isUS ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-300 shadow-xs' : 'text-slate-500'}`;
  $('setUK').className = `py-1.5 rounded-lg transition ${!isUS ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-300 shadow-xs' : 'text-slate-500'}`;
  const isSlow = state.meta.rate < 1;
  $('setSlow').className = `py-1.5 rounded-lg transition ${isSlow ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-300 shadow-xs' : 'text-slate-500'}`;
  $('setNorm').className = `py-1.5 rounded-lg transition ${!isSlow ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-300 shadow-xs' : 'text-slate-500'}`;
}

// ==================== رویدادها ====================
$('homeDeckSelect').addEventListener('change', (e) => { selectedDeck = e.target.value; renderHome(); });
document.querySelectorAll('.launch-vocab-btn').forEach((b) => {
  b.addEventListener('click', () => startVocabSession(b.dataset.startMode, parseInt(b.dataset.startVal, 10)));
});
$('openGrammarBtn').addEventListener('click', openGrammarRoom);
$('openTestBtn').addEventListener('click', openTestRoom);

$('exitFocusBtn').addEventListener('click', () => {
  if (focusType === 'vocab' && session.reviewed > 0) { finishSession(); }
  else { stopTimer(); saveState(); renderHome(); }
});
$('continueSessionBtn').addEventListener('click', () => startVocabSession(session.goalType, 5));
$('returnHomeBtn').addEventListener('click', renderHome);

$('btnModeFlash').addEventListener('click', () => { vocabMode = 'flashcard'; renderFocusVocab(); });
$('btnModeCloze').addEventListener('click', () => { vocabMode = 'cloze'; renderFocusVocab(); });
$('flashcard').addEventListener('click', (e) => { if (!e.target.closest('button')) { isFlipped = !isFlipped; $('flashcard').classList.toggle('is-flipped', isFlipped); } });
$('fcSpeakFront').addEventListener('click', (e) => { e.stopPropagation(); const w = state.words.find((x) => x.id === session.queue[0]); if (w) speak(w.word); });
$('fcSpeakBack').addEventListener('click', (e) => { e.stopPropagation(); const w = state.words.find((x) => x.id === session.queue[0]); if (w) speak(w.word); });
$('fcSpeakEx').addEventListener('click', (e) => { e.stopPropagation(); const w = state.words.find((x) => x.id === session.queue[0]); if (w) speak(w.example); });
$('clSpeakBtn').addEventListener('click', () => { const w = state.words.find((x) => x.id === session.queue[0]); if (w) speak(w.word); });

$('rateWrongBtn').addEventListener('click', () => rateCurrentWord('wrong'));
$('rateCorrectBtn').addEventListener('click', () => rateCurrentWord('correct'));
$('rateStrongBtn').addEventListener('click', () => rateCurrentWord('strong'));

$('grSpeakBtn').addEventListener('click', () => { const g = GRAMMAR_MODULES.find((x) => x.id === activeGrId); if (g) speak(g.band7); });
$('grNextPracticeBtn').addEventListener('click', () => {
  const i = GRAMMAR_MODULES.findIndex((x) => x.id === activeGrId);
  activeGrId = GRAMMAR_MODULES[(i + 1) % GRAMMAR_MODULES.length].id;
  renderGrammar();
});
$('grMarkMasterBtn').addEventListener('click', () => {
  state.grammarMastered[activeGrId] = true;
  saveState();
  toast('تسلط بر این ساختار ثبت شد ✓', 'success');
  const i = GRAMMAR_MODULES.findIndex((x) => x.id === activeGrId);
  activeGrId = GRAMMAR_MODULES[(i + 1) % GRAMMAR_MODULES.length].id;
  renderGrammar();
});

$('startQuizBtn').addEventListener('click', startQuiz);
$('qNextBtn').addEventListener('click', () => {
  quiz.idx++;
  if (quiz.idx >= quiz.qs.length) {
    const score = quiz.ans.filter((a) => a.ok).length;
    const pct = Math.round((score / quiz.qs.length) * 100);
    const band = pct >= 90 ? '8.0' : pct >= 80 ? '7.5' : pct >= 70 ? '7.0' : pct >= 60 ? '6.5' : '6.0';
    state.testHistory.unshift({ id: crypto.randomUUID(), ts: Date.now(), date: dateKey(), type: quiz.type, score, total: quiz.qs.length, band });
    saveState();
    $('testRunView').classList.add('hidden');
    $('testDoneView').classList.remove('hidden');
    $('resScore').textContent = `${toFa(score)}/${toFa(quiz.qs.length)}`;
    $('resBand').textContent = band;
    const bad = quiz.ans.filter((a) => !a.ok);
    $('resMistakes').innerHTML = bad.length
      ? bad.map((m) => `<div class="rounded-2xl bg-white dark:bg-slate-900 border border-rose-200/70 dark:border-rose-900/50 p-3.5 text-xs space-y-1"><p class="font-en font-semibold" dir="ltr">${escapeHtml(m.q.q)}</p><div class="text-emerald-600 font-bold" dir="ltr">✓ ${escapeHtml(m.q.options[m.q.ans])}</div><p class="text-slate-500">${escapeHtml(m.q.exp)}</p></div>`).join('')
      : '<div class="rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 p-4 text-center text-xs font-bold text-emerald-700 dark:text-emerald-300">عالی! بدون اشتباه پاسخ دادید.</div>';
  } else { renderQuizQ(); }
});
$('backTestSetupBtn').addEventListener('click', () => { $('testDoneView').classList.add('hidden'); $('testSetupView').classList.remove('hidden'); renderTestHistory(); });

// تنظیمات و ورود/خروج داده
$('openSettingsBtn').addEventListener('click', () => $('settingsModal').classList.remove('hidden'));
$('closeSettingsBtn').addEventListener('click', () => $('settingsModal').classList.add('hidden'));
$('settingsModal').addEventListener('click', (e) => { if (e.target === $('settingsModal')) $('settingsModal').classList.add('hidden'); });

$('mdFileInput').addEventListener('change', async (e) => {
  const files = Array.from(e.target.files || []);
  const parsed = [];
  const deckName = $('mdDeckInput').value.trim() || '504';
  for (const f of files) { try { parsed.push(...parseMarkdown(await f.text(), deckName)); } catch (_) {} }
  e.target.value = '';
  if (parsed.length) {
    state = mergeStates(state, { words: parsed });
    saveState(); renderHome();
    toast(`${toFa(parsed.length)} کلمه پردازش و ادغام شد (کل: ${toFa(state.words.length)}).`, 'success');
  } else toast('کلمه معتبری یافت نشد.', 'warning');
});

$('mdPasteBtn').addEventListener('click', () => {
  const txt = $('mdPasteArea').value.trim();
  if (!txt) return;
  const parsed = parseMarkdown(txt, $('mdDeckInput').value.trim() || '504');
  if (parsed.length) {
    state = mergeStates(state, { words: parsed });
    $('mdPasteArea').value = '';
    saveState(); renderHome();
    toast(`${toFa(parsed.length)} کلمه ادغام شد (کل: ${toFa(state.words.length)}).`, 'success');
  } else toast('کلمه معتبری یافت نشد.', 'warning');
});

$('exportJsonBtn').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = `my-en-backup-${dateKey()}.json`; a.click();
  URL.revokeObjectURL(url);
  toast('بکاپ JSON دانلود شد.', 'success');
});

$('importJsonInput').addEventListener('change', async (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  try {
    const inc = JSON.parse(await f.text());
    if (!Array.isArray(inc?.words)) throw new Error("Invalid backup");
    state = mergeStates(state, inc);
    saveState(); applyTheme(); renderHome();
    toast(`ادغام موفق: کل ${toFa(state.words.length)} کلمه.`, 'success');
  } catch (_) { toast('فایل JSON معتبر نیست.', 'error'); }
  e.target.value = '';
});

$('setUS').addEventListener('click', () => { state.meta.settingsAt = Date.now(); state.meta.accent = 'en-US'; applyTheme(); saveState(); });
$('setUK').addEventListener('click', () => { state.meta.settingsAt = Date.now(); state.meta.accent = 'en-GB'; applyTheme(); saveState(); });
$('setSlow').addEventListener('click', () => { state.meta.settingsAt = Date.now(); state.meta.rate = 0.75; applyTheme(); saveState(); });
$('setNorm').addEventListener('click', () => { state.meta.settingsAt = Date.now(); state.meta.rate = 1; applyTheme(); saveState(); });
$('toggleThemeBtn').addEventListener('click', () => { state.meta.settingsAt = Date.now(); state.meta.theme = state.meta.theme === 'dark' ? 'light' : 'dark'; applyTheme(); saveState(); });

// رویدادهای پویا (Delegation)
document.addEventListener('click', (e) => {
  const sp = e.target.closest('.speak-btn');
  if (sp) { e.stopPropagation(); speak(sp.dataset.speak); return; }

  const clOpt = e.target.closest('.cl-opt-btn');
  if (clOpt && !clozeDone) {
    const w = state.words.find((x) => x.id === session.queue[0]);
    if (!w) return;
    clozeDone = true;
    const ok = clOpt.dataset.clId === w.id;
    document.querySelectorAll('.cl-opt-btn').forEach((b) => {
      b.disabled = true;
      if (b.dataset.clId === w.id) b.className = 'cl-opt-btn py-3 px-4 rounded-2xl bg-emerald-100 dark:bg-emerald-950/70 border-2 border-emerald-500 text-emerald-800 dark:text-emerald-200 text-sm font-en font-extrabold';
      else if (b === clOpt && !ok) b.className = 'cl-opt-btn py-3 px-4 rounded-2xl bg-rose-100 dark:bg-rose-950/70 border-2 border-rose-500 text-rose-800 dark:text-rose-200 text-sm font-en font-bold';
      else b.className += ' opacity-45';
    });
    $('clSentence').innerHTML = fmtHighlight(w.example, w.word);
    $('clFeedbackTitle').textContent = ok ? '✅ کاملاً درست!' : `❌ پاسخ صحیح: ${w.word}`;
    $('clFeedbackTitle').className = `text-sm font-extrabold ${ok ? 'text-emerald-600' : 'text-rose-600'}`;
    $('clExampleFa').textContent = w.exampleFa || '';
    $('clFeedback').classList.remove('hidden');
    speak(w.word);
    return;
  }

  const grChip = e.target.closest('.gr-chip');
  if (grChip) { activeGrId = grChip.dataset.grId; renderGrammar(); return; }

  const grOpt = e.target.closest('.gr-opt');
  if (grOpt) {
    const g = GRAMMAR_MODULES.find((x) => x.id === activeGrId);
    const ok = parseInt(grOpt.dataset.grOpt, 10) === g.checkAns;
    $('grCheckFb').classList.remove('hidden', 'bg-emerald-100', 'text-emerald-800', 'bg-rose-100', 'text-rose-800');
    $('grCheckFb').classList.add(ok ? 'bg-emerald-100' : 'bg-rose-100', ok ? 'text-emerald-800' : 'text-rose-800');
    $('grCheckFb').textContent = ok ? '✅ کاملاً درست!' : `❌ پاسخ صحیح: ${g.checkOpts[g.checkAns]}`;
    return;
  }

  const qOpt = e.target.closest('.q-opt');
  if (qOpt) {
    const q = quiz.qs[quiz.idx];
    const chosen = parseInt(qOpt.dataset.qOpt, 10);
    const ok = chosen === q.ans;
    quiz.ans.push({ q, chosen, ok });
    document.querySelectorAll('.q-opt').forEach((b) => {
      b.disabled = true;
      const i = parseInt(b.dataset.qOpt, 10);
      if (i === q.ans) b.className = 'q-opt w-full text-left py-3 px-4 rounded-2xl bg-emerald-100 dark:bg-emerald-950/70 border-2 border-emerald-500 text-emerald-800 dark:text-emerald-200 text-sm font-en font-bold';
      else if (i === chosen && !ok) b.className = 'q-opt w-full text-left py-3 px-4 rounded-2xl bg-rose-100 dark:bg-rose-950/70 border-2 border-rose-500 text-rose-800 dark:text-rose-200 text-sm font-en font-bold';
      else b.className += ' opacity-45';
    });
    $('qExpStatus').textContent = ok ? '✅ پاسخ صحیح' : '❌ پاسخ نادرست';
    $('qExpStatus').className = `text-xs font-extrabold ${ok ? 'text-emerald-600' : 'text-rose-600'}`;
    $('qExpText').textContent = q.exp;
    $('qNextBtn').textContent = quiz.idx + 1 >= quiz.qs.length ? 'مشاهده نتیجه نهایی' : 'سوال بعدی';
    $('qExpBox').classList.remove('hidden');
  }
});

// میانبرهای صفحه‌کلید در حالت تمرکز لغات
document.addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
  if ($('screenFocus').classList.contains('hidden') || focusType !== 'vocab') return;
  const w = state.words.find((x) => x.id === session.queue[0]);
  if (!w) return;
  if (e.code === 'Space' && vocabMode === 'flashcard') { e.preventDefault(); isFlipped = !isFlipped; $('flashcard').classList.toggle('is-flipped', isFlipped); }
  else if (e.key.toLowerCase() === 'p') { e.preventDefault(); speak(w.word); }
  else if (e.key.toLowerCase() === 'e') { e.preventDefault(); speak(w.example); }
  else if (e.key === '1') rateCurrentWord('wrong');
  else if (e.key === '2') rateCurrentWord('correct');
  else if (e.key === '3') rateCurrentWord('strong');
});

if ('speechSynthesis' in window) window.speechSynthesis.getVoices();
try { cacheKey = localStorage.getItem('myEn.activeCache') || STORAGE_KEY; } catch (_) {}
if (!cacheKey.startsWith('myEn.user.')) cacheKey = STORAGE_KEY;
state = loadCache(cacheKey === STORAGE_KEY ? [...LEGACY_KEYS, cacheKey] : [cacheKey]);
applyTheme();
renderHome();
import('./sync.js?v=2.0.0').then(({connect}) => {
  sync = connect({selectAccount, read: () => state, acceptRemote, mergeStates, base: DEFAULT_WORDS});
}).catch(() => {
  $('authStatus').textContent = 'همگام‌سازی ابری در دسترس نیست.';
  $('googleAuthBtn').onclick = () => location.reload();
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js', {updateViaCache: 'none'}).catch(console.warn);
