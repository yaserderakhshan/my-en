import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut }
  from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import { getFirestore, doc, onSnapshot, runTransaction }
  from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';

export function connect({selectAccount, read, acceptRemote, mergeStates, base}) {
  const app = initializeApp(firebaseConfig);
  const auth = getAuth(app);
  const db = getFirestore(app);
  const el = id => document.getElementById(id);
  const status = value => { el(active ? 'syncIndicator' : 'authStatus').textContent = value; };
  const defaults = mergeStates({}, {words:base});
  const dictionary = new Map(defaults.words.map(word => [word.id, word]));
  let active;
  let timer;
  let unsubscribe;

  // Store only fields that differ from bundled vocabulary. Custom entries remain complete.
  function encode(state) {
    const words = [];
    for (const word of state.words) {
      const original = dictionary.get(word.id);
      if (!original) { words.push(word); continue; }
      const changes = Object.fromEntries(Object.entries(word).filter(([key, value]) =>
        JSON.stringify(original[key]) !== JSON.stringify(value)));
      if (Object.keys(changes).length) words.push({id: word.id, word: word.word, ...changes});
    }
    words.sort((a,b) => a.id.localeCompare(b.id));
    return JSON.stringify({...state, words});
  }
  function decode(snapshot) {
    if (!snapshot.exists()) return {};
    const data = snapshot.data();
    if (data.version !== 1 || typeof data.payload !== 'string') throw Error('Unsupported cloud format');
    const state = JSON.parse(data.payload);
    state.words = state.words.map(word => ({...dictionary.get(word.id), ...word}));
    return state;
  }
  function current(session) { return active === session && auth.currentUser?.uid === session.uid; }
  function changed() {
    if (!active) return;
    const session = active;
    clearTimeout(timer);
    status(navigator.onLine ? '⏳ در حال ذخیره…' : 'آفلاین · ذخیره روی دستگاه');
    timer = setTimeout(() => flush(session),1500);
  }
  async function flush(session) {
    if (!current(session) || !navigator.onLine) return;
    try {
      await runTransaction(db, async transaction => {
        const snapshot = await transaction.get(session.ref);
        if (!current(session)) throw Error('Account changed');
        const payload = encode(mergeStates(decode(snapshot), read()));
        if (new Blob([payload]).size > 1020000) throw Error('Cloud document full');
        if (payload !== snapshot.data()?.payload) transaction.set(session.ref,{version:1,payload});
      });
      if (current(session)) status('☁️ همگام');
    } catch (error) {
      if (!current(session)) return;
      status('ذخیره روی دستگاه · خطای همگام‌سازی');
      console.warn('Cloud save:',error.code || error.message);
      if (['unavailable','aborted','deadline-exceeded'].includes(error.code)) {
        clearTimeout(timer); timer = setTimeout(() => flush(session),10000);
      }
    }
  }
  el('googleAuthBtn').onclick = async () => {
    try { await signInWithPopup(auth,new GoogleAuthProvider()); }
    catch (error) { status('ورود انجام نشد · دوباره تلاش کنید'); console.warn(error.code); }
  };
  el('signOutBtn').onclick = async () => {
    if (active) await flush(active);
    await signOut(auth);
  };
  onAuthStateChanged(auth,user => {
    clearTimeout(timer);
    unsubscribe?.();
    active = null;
    selectAccount(user);
    el('googleAuthBtn').hidden = Boolean(user);
    el('userChip').classList.toggle('hidden', !user);
    el('userChip').classList.toggle('flex', Boolean(user));
    el('authStatus').textContent = '';
    const avatar = el('userAvatar');
    avatar.classList.toggle('hidden', !user?.photoURL);
    avatar.alt = user?.displayName || '';
    if (user?.photoURL) avatar.src = user.photoURL;
    else avatar.removeAttribute('src');
    if (!user) {status(''); return;}
    const session = {uid:user.uid, ref:doc(db,'users',user.uid,'appData','state')};
    active = session;
    status('⏳ در حال دریافت…');
    unsubscribe = onSnapshot(session.ref,{includeMetadataChanges:true},snapshot => {
      if (!current(session) || snapshot.metadata.hasPendingWrites) return;
      try {
        const remote = decode(snapshot);
        const before = encode(read());
        const combined = mergeStates(remote,read());
        if (encode(combined) !== before) acceptRemote(combined);
        if (snapshot.metadata.fromCache) {status('ذخیره روی دستگاه'); return;}
        if (snapshot.data()?.payload !== encode(read())) changed();
        else status('☁️ همگام');
      } catch (error) {status('خطا در خواندن دادهٔ ابری');console.warn(error);}
    },error => {status('خطای دسترسی به ابر');console.warn(error.code);});
  });
  window.addEventListener('online',changed);
  window.addEventListener('offline',() => { if (active) status('آفلاین · ذخیره روی دستگاه'); });
  return {changed};
}
