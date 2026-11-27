async function loadData(name) {
  const response = await fetch(new URL('../data/' + name, import.meta.url));
  if (!response.ok) throw new Error('Could not load ' + name);
  return response.json();
}
const [DEFAULT_WORDS, grammar] =
  await Promise.all([loadData('words.json'), loadData('grammar.json')]);

const GRAMMAR_MODULES = [...grammar.studyModules, ...grammar.modules.map(g => ({
  ...g, title: g.titleFa, wrong: g.mistake, right: g.correct,
  q: g.checkQ, options: g.checkOpts, ans: g.checkAns
}))];
const HOUR_MS = 60 * 60 * 1000;
const toFa = (n) => String(n).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
const todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const toEnDigits = (s) => String(s || '').replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
const escapeHtml = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const normId = (w) => String(w || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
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
function normalizeWord(raw, defaultDeck = '504') {
  const wordText = String(raw.word || '').trim();
  const id = normId(wordText || raw.id);
  const deck = String(raw.deck || defaultDeck).trim() || '504';
  let status = raw.status || 'pending';
  if (status === 'learning') status = 'active';
  else if (status === 'new' && !raw.inPack && raw.newStreak === undefined) status = 'pending';
  if (!['pending', 'new', 'active', 'mastered'].includes(status)) status = 'pending';

  const toArr = (v) => Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : splitOutsideParens(String(v || '').replace(/\|/g, ','));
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
    meta: { accent: 'en-US', rate: 1, theme: 'light', selectedDeck: 'ALL', studyMode: 'smart' }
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
  const asMastered = value => Array.isArray(value)
    ? Object.fromEntries(value.map(id => [id, true]))
    : value || {};
  const gr = {...asMastered(b.grammarMastered), ...asMastered(i.grammarMastered)};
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
    testHistory: Array.from(hMap.values()).sort((a, b2) => (a.ts || Date.parse(a.date) || 0) - (b2.ts || Date.parse(b2.date) || 0)),
    meta: (b.meta?.settingsAt || 0) > (i.meta?.settingsAt || 0) ? {...i.meta, ...b.meta} : {...b.meta, ...i.meta}
  };
}


const STORAGE_KEY = 'myen_room_v6_state';
const LEGACY_KEYS = ['my_en_personal_room_v2','ielts7_v5_selfcontained_state','ielts7_clean_v4_state','ielts7_vocab_grammar_v3','vocab_504_ielts7_state_v2'];
const deviceSession = crypto.randomUUID();
let cacheKey = STORAGE_KEY;
let state = createEmptyState();
let sync;
function applyTheme() {
  document.documentElement.classList.toggle('dark', state.meta.theme === 'dark');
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
  session.active = false;
  session.currentCard = null;
  showView('homeView');
  applyTheme();
  renderHome();
}

function acceptRemote(incoming) {
  state = mergeStates(state, incoming);
  if (session.currentCard) session.currentCard = state.words.find(word => word.id === session.currentCard.id);
  persist();
  applyTheme();
  if (!document.getElementById('homeView').classList.contains('hidden')) renderHome();
  if (!document.getElementById('grammarView').classList.contains('hidden')) renderGrammar();
  if (!document.getElementById('testView').classList.contains('hidden') &&
      !document.getElementById('testSetupBox').classList.contains('hidden')) renderTestSetup();
}



function showToast(msg, type = 'info') {
  const colors = { success: 'bg-emerald-600', warning: 'bg-amber-600', error: 'bg-rose-600', info: 'bg-slate-800' };
  const t = document.createElement('div');
  t.className = `pointer-events-auto px-4 py-2.5 rounded-2xl text-white text-xs font-semibold shadow-lg text-center ${colors[type] || colors.info}`;
  t.textContent = msg;
  document.getElementById('toastContainer').appendChild(t);
  setTimeout(() => t.remove(), 2600);
}

function speakText(text) {
  const clean = String(text || '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/\([^)]*[\u0600-\u06FF][^)]*\)/g, '').trim();
  if (!clean || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(clean);
  u.lang = state.meta.accent || 'en-US';
  u.rate = state.meta.rate || 1;
  window.speechSynthesis.speak(u);
}

// === مدیریت صحنه‌ها و تایمر واقعی ===
let session = { active: false, type: 'words', target: 5, reviewed: 0, activeCorrect: 0, activeTotal: 0, graduated: 0, seconds: 0, queue: [], currentCard: null, isFlipped: false, quizAnswered: false, quizVariant: 'cloze' };
let timerInterval = null;

function startTimer() {
  stopTimer();
  timerInterval = setInterval(() => {
    if (document.hidden || !session.active) return;
    session.seconds++;
    const k = todayKey();
    if (!state.studyLogs[k]) state.studyLogs[k] = { seconds: 0, cardsReviewed: 0, graduated: 0 };
    state.studyLogs[k].seconds++;
    updateFocusHeader();
    if (session.type === 'minutes' && session.seconds >= session.target * 60) {
      finishSession();
    }
  }, 1000);
}
function stopTimer() { if (timerInterval) { clearInterval(timerInterval); timerInterval = null; } }

function showView(name) {
  const wasHidden = document.getElementById(name).classList.contains('hidden');
  ['homeView', 'focusView', 'summaryView', 'grammarView', 'testView'].forEach(id => {
    document.getElementById(id).classList.toggle('hidden', id !== name);
  });
  document.getElementById('mainHeader').classList.toggle('hidden', name === 'focusView');
  if (wasHidden) window.scrollTo(0, 0);
}

function getDeckWords() {
  const d = state.meta.selectedDeck || 'ALL';
  const selected = state.words.filter(w => w.deck === d);
  return selected.length ? selected : state.words;
}

function isDue(w) {
  if (w.status !== 'active') return false;
  return !w.nextReview || w.nextReview <= Date.now();
}

function buildSessionQueue() {
  const pool = getDeckWords();
  const due = pool.filter(isDue).sort((a, b) => (a.nextReview || 0) - (b.nextReview || 0));
  let news = pool.filter(w => w.status === 'new');
  if (news.length < 5) {
    const pending = pool.filter(w => w.status === 'pending').slice(0, 5 - news.length);
    pending.forEach(w => { w.status = 'new'; w.newStreak = 0; });
    news = pool.filter(w => w.status === 'new');
  }
  return [...due, ...news].map(w => w.id);
}

function startSession(type, val) {
  session = { active: true, type, target: val, reviewed: 0, activeCorrect: 0, activeTotal: 0, graduated: 0, seconds: 0, queue: buildSessionQueue(), currentCard: null, isFlipped: false, quizAnswered: false, quizVariant: 'cloze' };
  if (!session.queue.length) {
    showToast('همه کلمات این دک مرور شده‌اند!', 'info');
    return;
  }
  showView('focusView');
  startTimer();
  nextCard();
}

function formatClock(sec) {
  const m = Math.floor(sec / 60), s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function updateFocusHeader() {
  const txt = session.type === 'words'
    ? `${toFa(session.reviewed)} / ${toFa(session.target)} لغت`
    : `${toFa(Math.floor(session.seconds / 60))} / ${toFa(session.target)} دقیقه`;
  document.getElementById('focusProgressText').textContent = txt;
  document.getElementById('focusTimerText').textContent = formatClock(session.seconds);
  const pct = session.type === 'words'
    ? Math.min(100, (session.reviewed / session.target) * 100)
    : Math.min(100, (session.seconds / (session.target * 60)) * 100);
  document.getElementById('focusProgressBar').style.width = `${pct}%`;

  const mode = state.meta.studyMode || 'smart';
  const activeCls = 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-300 shadow-xs';
  const idleCls = 'text-slate-500';
  document.getElementById('modeSmartBtn').className = `px-2.5 py-1 rounded-lg transition ${mode === 'smart' ? activeCls : idleCls}`;
  document.getElementById('modeFlashBtn').className = `px-2.5 py-1 rounded-lg transition ${mode === 'flashcard' ? activeCls : idleCls}`;
  document.getElementById('modeQuizBtn').className = `px-2.5 py-1 rounded-lg transition ${mode === 'quiz' ? activeCls : idleCls}`;
}

function formatIntervalLabel(hours) {
  if (hours < 24) return `${toFa(Math.round(hours))} ساعت`;
  return `${toFa(Math.round(hours / 24))} روز`;
}

function shouldUseQuiz(card) {
  const mode = state.meta.studyMode || 'smart';
  if (mode === 'flashcard') return false;
  if (mode === 'quiz') return true;
  // حالت هوشمند: کلمات active (مرور) خودکار به تست می‌روند، کلمات new فلش‌کارت می‌مانند
  return card.status === 'active';
}

function highlightExample(ex, word) {
  const safe = escapeHtml(ex);
  if (/\*\*(.+?)\*\*/.test(safe)) {
    return safe.replace(/\*\*(.+?)\*\*/g, '<span class="px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-900/70 text-indigo-800 dark:text-indigo-200 font-bold">$1</span>');
  }
  return safe;
}

const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function makeCloze(ex, word) {
  const safe = escapeHtml(ex);
  const blank = '<span class="px-3 py-0.5 mx-1 rounded bg-indigo-100 dark:bg-indigo-950 border-b-2 border-indigo-500 text-indigo-600 font-bold">______</span>';
  if (/\*\*(.+?)\*\*/.test(safe)) return safe.replace(/\*\*(.+?)\*\*/g, blank);
  return safe.replace(new RegExp(`\\b${escapeRegex(escapeHtml(word))}\\w*\\b`, 'i'), blank);
}

function nextCard() {
  if (!session.queue.length) {
    session.queue = buildSessionQueue();
    if (!session.queue.length) { finishSession(); return; }
  }
  const id = session.queue[0];
  const card = state.words.find(w => w.id === id);
  if (!card) { session.queue.shift(); nextCard(); return; }
  session.currentCard = card;
  session.isFlipped = false;
  session.quizAnswered = false;
  document.getElementById('flashcard').classList.remove('is-flipped');
  updateFocusHeader();

  // نمایش فواصل زمانی واقعی زیر ۳ دکمه (الگوریتم Flashcards Deluxe)
  if (card.status === 'new') {
    document.getElementById('labelWrong').textContent = 'تکرار';
    document.getElementById('labelCorrect').textContent = card.newStreak >= 2 ? 'فعال (۲۰ ساعت)' : `مرحله ${toFa(card.newStreak + 2)}/۳`;
    document.getElementById('labelStrong').textContent = 'فعال (۶۸ ساعت)';
  } else {
    const curH = card.intervalHours || 20;
    const wH = Math.min(144, Math.max(8, curH * 0.5));
    const cH = curH * 1.4;
    const sH = curH * 2.2;
    document.getElementById('labelWrong').textContent = formatIntervalLabel(wH);
    document.getElementById('labelCorrect').textContent = formatIntervalLabel(cH);
    document.getElementById('labelStrong').textContent = formatIntervalLabel(sH);
  }

  const useQuiz = shouldUseQuiz(card);
  document.getElementById('flashcardStage').classList.toggle('hidden', useQuiz);
  document.getElementById('quizStage').classList.toggle('hidden', !useQuiz);

  if (useQuiz) renderQuizCard(card);
  else renderFlashcard(card);
}

function renderFlashcard(card) {
  document.getElementById('cardDeckBadge').textContent = `${card.deck} • L${card.lesson}`;
  document.getElementById('cardStageBadge').textContent = card.status === 'new' ? `تازه‌وارد ${toFa(card.newStreak + 1)}/۳` : `فعال (${formatIntervalLabel(card.intervalHours || 20)})`;
  document.getElementById('cardWord').textContent = card.word;
  document.getElementById('cardPos').textContent = card.pos ? `(${card.pos})` : '';
  document.getElementById('cardWordBack').textContent = card.word;
  document.getElementById('cardPosBack').textContent = card.pos ? `(${card.pos})` : '';
  document.getElementById('cardPersian').textContent = card.persian || '—';
  document.getElementById('cardExample').innerHTML = highlightExample(card.example, card.word);
  document.getElementById('cardExampleFa').textContent = card.exampleFa || '—';

  const hasP = Boolean(card.pattern && card.pattern !== '—');
  const hasC = card.collocations && card.collocations.length > 0;
  const hasS = card.synonyms && card.synonyms.length > 0;
  const hasF = Boolean(card.wordFamily && card.wordFamily !== '—');
  document.getElementById('enrichmentBox').classList.toggle('hidden', !(hasP || hasC || hasS || hasF));

  document.getElementById('rowPattern').classList.toggle('hidden', !hasP);
  if (hasP) document.getElementById('cardPattern').textContent = card.pattern;

  document.getElementById('rowCollocations').classList.toggle('hidden', !hasC);
  if (hasC) {
    document.getElementById('cardCollocations').innerHTML = card.collocations.map(c =>
      `<button type="button" data-speak="${escapeHtml(c)}" class="speak-pill px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-indigo-200 dark:border-slate-700 text-[11px] font-en">${escapeHtml(c) }</button>`
    ).join('');
  }
  document.getElementById('rowSynonyms').classList.toggle('hidden', !hasS);
  if (hasS) {
    document.getElementById('cardSynonyms').innerHTML = card.synonyms.map(s =>
      `<button type="button" data-speak="${escapeHtml(s)}" class="speak-pill px-2 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-[11px] font-en text-emerald-800 dark:text-emerald-300">${escapeHtml(s) }</button>`
    ).join('');
  }
  document.getElementById('rowWordFamily').classList.toggle('hidden', !hasF);
  if (hasF) document.getElementById('cardWordFamily').textContent = card.wordFamily;

  // تمرین تولید ۱۰ ثانیه‌ای برای کلمات Active با فاصله >= ۷۲ ساعت
  const showProd = card.status === 'active' && (card.intervalHours || 0) >= 72;
  document.getElementById('productionPromptBox').classList.toggle('hidden', !showProd);
  document.getElementById('productionInputWrap').classList.add('hidden');
  document.getElementById('productionInput').value = '';
}

function renderQuizCard(card) {
  document.getElementById('quizDeckBadge').textContent = `${card.deck} • L${card.lesson}`;
  document.getElementById('quizFeedbackBox').classList.add('hidden');

  const hasCols = card.collocations && card.collocations.length > 0;
  const useCollocation = hasCols && (session.reviewed % 2 === 1);
  session.quizVariant = useCollocation ? 'collocation' : 'cloze';

  if (useCollocation) {
    const col = card.collocations[Math.floor(Math.random() * card.collocations.length)];
    const masked = col.replace(new RegExp(escapeRegex(card.word.slice(0, Math.max(3, card.word.length - 1))) + '\\w*', 'i'), '______');
    document.getElementById('quizTypeBadge').textContent = 'تست کالوکیشن آیلتس';
    document.getElementById('quizPromptEn').textContent = masked;
    document.getElementById('quizHintFa').textContent = `معنی کلمه: ${card.persian}`;
  } else {
    document.getElementById('quizTypeBadge').textContent = 'تست جای‌خالی (Cloze)';
    document.getElementById('quizPromptEn').innerHTML = makeCloze(card.example, card.word);
    document.getElementById('quizHintFa').textContent = `راهنما: ${card.persian}`;
  }

  const distractors = state.words
    .filter(w => w.id !== card.id)
    .sort(() => Math.random() - 0.5)
    .slice(0, 3)
    .map(w => w.word);
  const opts = [card.word, ...distractors].sort(() => Math.random() - 0.5);

  document.getElementById('quizOptionsGrid').innerHTML = opts.map(opt =>
    `<button type="button" data-opt="${escapeHtml(opt)}" class="quiz-opt-btn py-3 px-3 rounded-2xl bg-slate-50 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 border border-slate-200 dark:border-slate-700 font-en font-bold text-sm transition">${escapeHtml(opt) }</button>`
  ).join('');
}

function handleQuizSelect(btn) {
  if (session.quizAnswered || !session.currentCard) return;
  session.quizAnswered = true;
  const card = session.currentCard;
  const chosen = btn.dataset.opt;
  const isRight = chosen.toLowerCase() === card.word.toLowerCase();

  document.querySelectorAll('.quiz-opt-btn').forEach(b => {
    b.disabled = true;
    if (b.dataset.opt.toLowerCase() === card.word.toLowerCase()) {
      b.className = 'quiz-opt-btn py-3 px-3 rounded-2xl bg-emerald-500 text-white border border-emerald-600 font-en font-bold text-sm';
    } else if (b === btn && !isRight) {
      b.className = 'quiz-opt-btn py-3 px-3 rounded-2xl bg-rose-500 text-white border border-rose-600 font-en font-bold text-sm';
    }
  });

  const fb = document.getElementById('quizFeedbackBox');
  fb.classList.remove('hidden');
  const title = document.getElementById('quizFeedbackTitle');
  title.textContent = isRight ? '✅ دقیق و درست! حالا امتیاز مرور را ثبت کن' : `❌ پاسخ درست: ${card.word} — روی «بلد نیستم» بزن تا دوباره مرور شود`;
  title.className = `text-xs font-extrabold ${isRight ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`;
  document.getElementById('quizFeedbackExample').innerHTML = highlightExample(card.example, card.word);
  document.getElementById('quizFeedbackFa').textContent = card.exampleFa || '';
  if (isRight) speakText(card.word);
}

function rateCard(rating) {
  const card = session.currentCard;
  if (!card) return;
  session.queue.shift();
  card.reviewCounters[deviceSession] = (card.reviewCounters[deviceSession] || 0) + 1;
  card.reviewCount = (card.reviewCount || 0) + 1;
  card.lastReviewed = Date.now();
  session.reviewed++;

  const k = todayKey();
  if (!state.studyLogs[k]) state.studyLogs[k] = { seconds: 0, cardsReviewed: 0, graduated: 0 };
  state.studyLogs[k].cardsReviewed++;

  if (card.status === 'new') {
    if (rating === 'wrong') {
      card.newStreak = 0;
      session.queue.push(card.id);
    } else if (rating === 'correct') {
      card.newStreak = (card.newStreak || 0) + 1;
      if (card.newStreak >= 3) {
        card.status = 'active';
        card.intervalHours = 20;
        card.nextReview = Date.now() + 20 * HOUR_MS;
        session.graduated++;
        state.studyLogs[k].graduated++;
      } else {
        session.queue.push(card.id);
      }
    } else if (rating === 'strong') {
      card.status = 'active';
      card.intervalHours = 68;
      card.nextReview = Date.now() + 68 * HOUR_MS;
      session.graduated++;
      state.studyLogs[k].graduated++;
    }
  } else {
    session.activeTotal++;
    const curH = card.intervalHours || 20;
    if (rating === 'wrong') {
      card.intervalHours = Math.min(144, Math.max(8, curH * 0.5));
      card.nextReview = Date.now() + card.intervalHours * HOUR_MS;
      session.queue.push(card.id);
    } else if (rating === 'correct') {
      session.activeCorrect++;
      card.intervalHours = curH * 1.4;
      card.nextReview = Date.now() + card.intervalHours * HOUR_MS;
    } else if (rating === 'strong') {
      session.activeCorrect++;
      card.intervalHours = curH * 2.2;
      card.nextReview = Date.now() + card.intervalHours * HOUR_MS;
    }
  }

  saveState();
  if (session.type === 'words' && session.reviewed >= session.target) {
    finishSession();
  } else {
    nextCard();
  }
}

function finishSession() {
  session.active = false;
  stopTimer();
  const mins = Math.max(1, Math.round(session.seconds / 60));
  const acc = session.activeTotal > 0 ? Math.round((session.activeCorrect / session.activeTotal) * 100) : 100;
  const todayMins = Math.round(((state.studyLogs[todayKey()]?.seconds) || 0) / 60);
  document.getElementById('sumMinutes').textContent = `+${toFa(mins)} دقیقه`;
  document.getElementById('sumAccuracy').textContent = `${toFa(acc)}٪`;
  document.getElementById('sumGraduated').textContent = toFa(session.graduated);
  document.getElementById('sumTodayTotal').textContent = `${toFa(todayMins)} دقیقه`;
  saveState();
  showView('summaryView');
}

// === رندر صفحه اصلی و هیت‌مپ ===
function calcStreak() {
  let streak = 0;
  const d = new Date();
  for (let i = 0; i < 365; i++) {
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if ((state.studyLogs[k]?.seconds || 0) >= 30 || (state.studyLogs[k]?.cardsReviewed || 0) > 0) {
      streak++;
    } else if (i > 0) break;
    d.setDate(d.getDate() - 1);
  }
  return streak;
}

function renderHome() {
  const todaySec = state.studyLogs[todayKey()]?.seconds || 0;
  const totalSec = Object.values(state.studyLogs).reduce((a, b) => a + (b.seconds || 0), 0);
  document.getElementById('statTodayMin').textContent = `${toFa(Math.round(todaySec / 60))} دقیقه`;
  document.getElementById('statStreak').textContent = `${toFa(calcStreak())} 🔥`;
  document.getElementById('statTotalHours').textContent = `${toFa((totalSec / 3600).toFixed(1))} ساعت`;

  // هیت‌مپ ۲۸ روز
  const grid = document.getElementById('heatmapGrid');
  const cells = [];
  for (let i = 27; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const m = Math.round((state.studyLogs[k]?.seconds || 0) / 60);
    const bg = m === 0 ? 'bg-slate-100 dark:bg-slate-800' : m < 5 ? 'bg-indigo-200 dark:bg-indigo-900' : m < 12 ? 'bg-indigo-400 dark:bg-indigo-600' : 'bg-indigo-600 dark:bg-indigo-400';
    cells.push(`<div title="${k}: ${m} دقیقه" class="aspect-square rounded-md ${bg}"></div>`);
  }
  grid.innerHTML = cells.join('');

  // منوی انتخاب دک
  const decks = [...new Set(state.words.map(w => w.deck))].sort((a,b) => a.localeCompare(b, undefined, {numeric:true}));
  const sel = document.getElementById('homeDeckSelect');
  sel.innerHTML = `<option value="ALL">همه دک‌ها (${toFa(state.words.length)})</option>` +
    decks.map(dk => {
      const cnt = state.words.filter(w => w.deck === dk).length;
      return `<option value="${escapeHtml(dk)}" ${state.meta.selectedDeck === dk ? 'selected' : ''}>${escapeHtml(dk)} (${toFa(cnt)})</option>`;
    }).join('');

  sel.value = decks.includes(state.meta.selectedDeck) ? state.meta.selectedDeck : 'ALL';
  const pool = getDeckWords();
  document.getElementById('homeDueCount').textContent = toFa(pool.filter(isDue).length);
  document.getElementById('homeNewCount').textContent = toFa(pool.filter(w => w.status === 'new' || w.status === 'pending').length);
  document.getElementById('homeActiveCount').textContent = toFa(pool.filter(w => w.status === 'active' || w.status === 'mastered').length);

  document.getElementById('homeGrammarSub').textContent = `${toFa(GRAMMAR_MODULES.filter(g => state.grammarMastered[g.id]).length)} از ${toFa(GRAMMAR_MODULES.length)} ساختار مسلط`;
  const lastTest = state.testHistory[state.testHistory.length - 1];
  document.getElementById('homeTestSub').textContent = lastTest ? `آخرین نمره: ${toFa(lastTest.score)}/${toFa(lastTest.total)} (Band ${lastTest.band})` : 'هنوز آزمونی ثبت نشده';
}

// === گرامر ===
let gIdx = 0;
function renderGrammar() {
  const g = GRAMMAR_MODULES[gIdx];
  const isM = state.grammarMastered[g.id];
  document.getElementById('grammarCardBox').innerHTML = `
    <div class="flex items-center justify-between">
      <span class="text-xs font-bold text-indigo-600 dark:text-indigo-400">ساختار ${toFa(gIdx + 1)} از ${toFa(GRAMMAR_MODULES.length)}</span>
      ${isM ? '<span class="text-xs font-bold text-emerald-600">مسلط ✓</span>' : ''}
    </div>
    <h3 class="text-base font-extrabold">${g.title}</h3>
    <div class="rounded-xl bg-slate-50 dark:bg-slate-800 p-3 text-xs font-en" dir="ltr"><strong>Formula:</strong> ${g.formula}</div>
    <div class="grid gap-2 text-xs" dir="ltr">
      <div class="p-3 rounded-xl bg-slate-100 dark:bg-slate-800/80"><span class="font-fa text-[11px] text-slate-500 block mb-1" dir="rtl">⚪ Band 6 (معمولی):</span>${g.band6}</div>
      <div class="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800"><span class="font-fa text-[11px] text-emerald-700 dark:text-emerald-300 block mb-1" dir="rtl">✅ Band 7+ (حرفه‌ای):</span>${g.band7}</div>
    </div>
    <p class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">${g.why}</p>
    <div class="grid grid-cols-2 gap-2 text-[11px]" dir="ltr">
      <div class="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-300">❌ ${g.wrong}</div>
      <div class="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300">✅ ${g.right}</div>
    </div>
    <div class="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
      <div class="text-xs font-bold">تست سریع:</div>
      <p class="font-en text-xs" dir="ltr">${g.q}</p>
      <div class="grid grid-cols-2 gap-2" dir="ltr">
        ${g.options.map((o, i) => `<button type="button" data-gans="${i}" class="g-opt py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-en font-bold">${escapeHtml(o)}</button>`).join('')}
      </div>
    </div>
    <div class="grid grid-cols-2 gap-2 pt-2">
      <button id="nextGrammarBtn" type="button" class="py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold">ساختار بعدی</button>
      <button id="masterGrammarBtn" type="button" class="py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold">مسلط شدم ✓</button>
    </div>
  `;
  document.querySelectorAll('.g-opt').forEach(b => b.addEventListener('click', () => {
    const ok = Number(b.dataset.gans) === g.ans;
    b.className = `g-opt py-2 rounded-xl text-white text-xs font-en font-bold ${ok ? 'bg-emerald-500' : 'bg-rose-500'}`;
  }));
  document.getElementById('nextGrammarBtn').addEventListener('click', () => { gIdx = (gIdx + 1) % GRAMMAR_MODULES.length; renderGrammar(); });
  document.getElementById('masterGrammarBtn').addEventListener('click', () => {
    if (!state.grammarMastered[g.id]) state.grammarMastered[g.id] = true;
    saveState();
    showToast('ساختار به لیست تسلط اضافه شد!', 'success');
    gIdx = (gIdx + 1) % GRAMMAR_MODULES.length;
    renderGrammar();
  });
}

// === آزمون آیلتس ===
let testQCount = 5, testQs = [], testIdx = 0, testScore = 0;
function renderTestSetup() {
  document.getElementById('testSetupBox').classList.remove('hidden');
  document.getElementById('testRunningBox').classList.add('hidden');
  const list = document.getElementById('testHistoryList');
  list.innerHTML = state.testHistory.length
    ? state.testHistory.slice().reverse().map(h => `<div class="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800"><span>${escapeHtml(h.date)}</span><strong>${toFa(Number(h.score))}/${toFa(Number(h.total))} (Band ${escapeHtml(String(h.band))})</strong></div>`).join('')
    : '<div class="text-slate-400">هنوز آزمونی ثبت نشده است.</div>';
}
function startTest() {
  const pool = [...grammar.questions];
  GRAMMAR_MODULES.forEach(g => pool.push({ q: g.q, options: g.options, ans: g.ans, exp: g.band7 }));
  state.words.filter(w => w.example).sort(() => Math.random() - 0.5).slice(0, 15).forEach(w => {
    const dist = state.words.filter(x => x.id !== w.id).sort(() => Math.random() - 0.5).slice(0, 3).map(x => x.word);
    const opts = [w.word, ...dist].sort(() => Math.random() - 0.5);
    pool.push({ q: makeCloze(w.example, w.word), options: opts, ans: opts.indexOf(w.word), exp: `${w.word}: ${w.persian}` });
  });
  testQs = pool.sort(() => Math.random() - 0.5).slice(0, testQCount);
  testIdx = 0; testScore = 0;
  document.getElementById('testSetupBox').classList.add('hidden');
  document.getElementById('testRunningBox').classList.remove('hidden');
  renderTestQ();
}
function renderTestQ() {
  if (testIdx >= testQs.length) {
    const pct = testScore / testQs.length;
    const band = pct >= 0.9 ? '8.0' : pct >= 0.8 ? '7.5' : pct >= 0.7 ? '7.0' : pct >= 0.55 ? '6.5' : '6.0';
    state.testHistory.push({ id: crypto.randomUUID(), ts: Date.now(), date: todayKey(), score: testScore, total: testQs.length, band });
    saveState();
    document.getElementById('testRunningBox').innerHTML = `
      <div class="text-center space-y-4 py-4">
        <div class="text-3xl font-extrabold text-indigo-600">${toFa(testScore)} / ${toFa(testQs.length)}</div>
        <div class="text-sm font-bold">تخمین Band: ${band}</div>
        <button id="backTestSetupBtn" type="button" class="px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-xs font-bold">بازگشت</button>
      </div>`;
    document.getElementById('backTestSetupBtn').addEventListener('click', renderTestSetup);
    return;
  }
  const item = testQs[testIdx];
  document.getElementById('testRunningBox').innerHTML = `
    <div class="text-xs font-bold text-slate-400">سوال ${toFa(testIdx + 1)} از ${toFa(testQs.length)}</div>
    <p class="font-en text-sm sm:text-base leading-relaxed" dir="ltr">${item.q}</p>
    <div class="grid grid-cols-2 gap-2" dir="ltr">
      ${item.options.map((o, i) => `<button type="button" data-ti="${i}" class="t-opt py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-en font-bold">${escapeHtml(o)}</button>`).join('')}
    </div>`;
  document.querySelectorAll('.t-opt').forEach(b => b.addEventListener('click', () => {
    if (Number(b.dataset.ti) === item.ans) testScore++;
    testIdx++;
    renderTestQ();
  }));
}

// === پارسر Markdown ===
function parseMarkdown(text, fallbackDeck = '504') {
  const lines = text.split(/\r?\n/);
  let deck = fallbackDeck || '504', lesson = 1, cur = null;
  const out = [];
  const flush = () => { if (cur && cur.word) out.push(normalizeWord(cur, deck)); cur = null; };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const dm = line.match(/^#+\s*Deck:\s*(.+)$/i);
    if (dm) { deck = dm[1].trim(); continue; }
    const lm = line.match(/^#+\s*Lesson\s+(\d+)/i);
    if (lm) { flush(); lesson = parseInt(lm[1], 10); continue; }
    const wm = line.match(/^#{2,3}\s*(?:\d+\.\s*)?([A-Za-z][A-Za-z\s\-']*?)(?:\s*\(([^)]+)\))?\s*$/);
    if (wm) { flush(); cur = { deck, lesson, word: wm[1].trim(), pos: wm[2] ? wm[2].trim() : '' }; continue; }
    if (!cur) continue;
    const mFa = line.match(/^[-*]\s*\*\*معادل فارسی:\*\*\s*(.+)$/); if (mFa) { cur.persian = mFa[1].trim(); continue; }
    const mPat = line.match(/^[-*]\s*\*\*(?:ساختار و حرف اضافه|ساختار):\*\*\s*(.+)$/); if (mPat) { cur.pattern = mPat[1].trim(); continue; }
    const mCol = line.match(/^[-*]\s*\*\*کالوکیشن(?:‌ها|ها)?:\*\*\s*(.+)$/); if (mCol) { cur.collocations = mCol[1].split('|').map(s => s.trim()).filter(Boolean); continue; }
    const mSyn = line.match(/^[-*]\s*\*\*(?:مترادف(?:‌ها|ها)?|مترادف و پارافریز):\*\*\s*(.+)$/); if (mSyn) { cur.synonyms = mSyn[1].split('|').map(s => s.trim()).filter(Boolean); continue; }
    const mFam = line.match(/^[-*]\s*\*\*خانواده کلمه:\*\*\s*(.+)$/); if (mFam) { cur.wordFamily = mFam[1].trim(); continue; }
    const mEx = line.match(/^[-*]\s*\*\*مثال انگلیسی:\*\*\s*(.+)$/); if (mEx) { cur.example = mEx[1].trim(); continue; }
    const mExFa = line.match(/^[-*]\s*\*\*ترجمه مثال:\*\*\s*(.+)$/); if (mExFa) { cur.exampleFa = mExFa[1].trim(); continue; }
  }
  flush();
  return out;
}

// === رویدادها ===
document.querySelectorAll('.start-session-btn').forEach(b => b.addEventListener('click', () => startSession(b.dataset.startType, Number(b.dataset.startVal))));
document.getElementById('homeDeckSelect').addEventListener('change', (e) => { state.meta.settingsAt = Date.now(); state.meta.selectedDeck = e.target.value; saveState(); renderHome(); });
document.getElementById('exitFocusBtn').addEventListener('click', () => { session.active = false; stopTimer(); saveState(); showView('homeView'); renderHome(); });
document.getElementById('backHomeFromSummaryBtn').addEventListener('click', () => { showView('homeView'); renderHome(); });
document.getElementById('continueSessionBtn').addEventListener('click', () => startSession(session.type, session.target));

document.getElementById('modeSmartBtn').addEventListener('click', () => { state.meta.settingsAt = Date.now(); state.meta.studyMode = 'smart'; saveState(); nextCard(); });
document.getElementById('modeFlashBtn').addEventListener('click', () => { state.meta.settingsAt = Date.now(); state.meta.studyMode = 'flashcard'; saveState(); nextCard(); });
document.getElementById('modeQuizBtn').addEventListener('click', () => { state.meta.settingsAt = Date.now(); state.meta.studyMode = 'quiz'; saveState(); nextCard(); });

document.getElementById('flashcard').addEventListener('click', (e) => {
  if (e.target.closest('button') || e.target.closest('input')) return;
  session.isFlipped = !session.isFlipped;
  document.getElementById('flashcard').classList.toggle('is-flipped', session.isFlipped);
});
document.getElementById('toggleProductionInputBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  document.getElementById('productionInputWrap').classList.toggle('hidden');
});
document.getElementById('speakWordBtn').addEventListener('click', (e) => { e.stopPropagation(); speakText(session.currentCard?.word); });
document.getElementById('speakWordBackBtn').addEventListener('click', (e) => { e.stopPropagation(); speakText(session.currentCard?.word); });
document.getElementById('speakExampleBtn').addEventListener('click', (e) => { e.stopPropagation(); speakText(session.currentCard?.example); });
document.getElementById('quizSpeakBtn').addEventListener('click', () => speakText(session.currentCard?.word));

document.getElementById('btnWrong').addEventListener('click', () => rateCard('wrong'));
document.getElementById('btnCorrect').addEventListener('click', () => rateCard('correct'));
document.getElementById('btnStrong').addEventListener('click', () => rateCard('strong'));

document.addEventListener('click', (e) => {
  const sp = e.target.closest('.speak-pill');
  if (sp) { e.stopPropagation(); speakText(sp.dataset.speak); return; }
  const qo = e.target.closest('.quiz-opt-btn');
  if (qo) handleQuizSelect(qo);
});

document.getElementById('openGrammarBtn').addEventListener('click', () => { showView('grammarView'); renderGrammar(); });
document.getElementById('exitGrammarBtn').addEventListener('click', () => { showView('homeView'); renderHome(); });
document.getElementById('openTestBtn').addEventListener('click', () => { showView('testView'); renderTestSetup(); });
document.getElementById('exitTestBtn').addEventListener('click', () => { showView('homeView'); renderHome(); });
document.querySelectorAll('.qcount-btn').forEach(b => b.addEventListener('click', () => {
  testQCount = Number(b.dataset.qcount);
  document.querySelectorAll('.qcount-btn').forEach(x => x.className = `qcount-btn py-2.5 rounded-xl text-xs font-bold ${x === b ? 'bg-indigo-600 text-white' : 'bg-slate-100 dark:bg-slate-800'}`);
}));
document.getElementById('startTestBtn').addEventListener('click', startTest);

// تنظیمات
document.getElementById('openSettingsBtn').addEventListener('click', () => document.getElementById('settingsModal').classList.remove('hidden'));
document.getElementById('closeSettingsBtn').addEventListener('click', () => document.getElementById('settingsModal').classList.add('hidden'));
document.getElementById('themeToggleBtn').addEventListener('click', () => {
  state.meta.settingsAt = Date.now(); state.meta.theme = state.meta.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.classList.toggle('dark', state.meta.theme === 'dark');
  saveState();
});
document.getElementById('accentUSBtn').addEventListener('click', () => { state.meta.settingsAt = Date.now(); state.meta.accent = 'en-US'; saveState(); showToast('لهجه آمریکایی فعال شد'); });
document.getElementById('accentGBBtn').addEventListener('click', () => { state.meta.settingsAt = Date.now(); state.meta.accent = 'en-GB'; saveState(); showToast('لهجه بریتانیایی فعال شد'); });
document.getElementById('rateSlowBtn').addEventListener('click', () => { state.meta.settingsAt = Date.now(); state.meta.rate = 0.75; saveState(); showToast('سرعت 0.75x فعال شد'); });
document.getElementById('rateNormalBtn').addEventListener('click', () => { state.meta.settingsAt = Date.now(); state.meta.rate = 1; saveState(); showToast('سرعت عادی 1x فعال شد'); });

document.getElementById('importMdTextBtn').addEventListener('click', () => {
  const txt = document.getElementById('pasteMdTextarea').value.trim();
  if (!txt) return;
  const items = parseMarkdown(txt, document.getElementById('defaultDeckInput').value.trim() || '504');
  state = mergeStates(state, { words: items });
  document.getElementById('pasteMdTextarea').value = '';
  saveState(); renderHome();
  showToast(`${toFa(items.length)} کلمه با موفقیت ادغام شد.`, 'success');
});
document.getElementById('mdFileInput').addEventListener('change', async (e) => {
  let total = 0;
  const defDeck = document.getElementById('defaultDeckInput').value.trim() || '504';
  for (const f of Array.from(e.target.files || [])) {
    const items = parseMarkdown(await f.text(), defDeck);
    state = mergeStates(state, { words: items });
    total += items.length;
  }
  e.target.value = '';
  saveState(); renderHome();
  showToast(`${toFa(total)} کلمه از فایل .md ادغام شد.`, 'success');
});
document.getElementById('exportJsonBtn').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }));
  a.download = `my-en-backup-${todayKey()}.json`;
  a.click();
});
document.getElementById('importJsonInput').addEventListener('change', async (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (!Array.isArray(data?.words)) throw Error("Invalid backup");
    state = mergeStates(state, data);
    saveState(); renderHome();
    showToast('بکاپ با موفقیت ادغام شد.', 'success');
  } catch (err) { showToast('فایل JSON معتبر نیست.', 'error'); }
  e.target.value = '';
});



document.addEventListener('keydown', (e) => {
  if (!session.active || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
  if (e.code === 'Space' && !shouldUseQuiz(session.currentCard)) {
    e.preventDefault();
    session.isFlipped = !session.isFlipped;
    document.getElementById('flashcard').classList.toggle('is-flipped', session.isFlipped);
  } else if (e.key === '1') rateCard('wrong');
  else if (e.key === '2') rateCard('correct');
  else if (e.key === '3') rateCard('strong');
  else if (e.key.toLowerCase() === 'p') speakText(session.currentCard?.word);
  else if (e.key.toLowerCase() === 'e') speakText(session.currentCard?.example);
});


try { cacheKey = localStorage.getItem('myEn.activeCache') || STORAGE_KEY; } catch (_) {}
if (!cacheKey.startsWith('myEn.user.')) cacheKey = STORAGE_KEY;
state = loadCache(cacheKey === STORAGE_KEY ? [...LEGACY_KEYS, cacheKey] : [cacheKey]);
applyTheme();
renderHome();
import('./sync.js?v=2.1.2').then(({connect}) => {
  sync = connect({selectAccount, read: () => state, acceptRemote, mergeStates, base: DEFAULT_WORDS});
}).catch(() => {
  document.getElementById('authStatus').textContent = 'همگام‌سازی ابری در دسترس نیست.';
  document.getElementById('googleLoginBtn').onclick = () => location.reload();
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js', {updateViaCache:'none'}).catch(console.warn);
