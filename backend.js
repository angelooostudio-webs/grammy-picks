/* Accounts (Google, or email + password) and saving, on Firebase. Loaded only when config.js is filled in.
   players/{uid}  your draft, only you can read it
   ballots/{uid}  what you submitted; friends can read it once ballots lock
   entries/{uid}  your name and how many you picked, for "who's in"
   hosts/{uid}    who may mark winners; added by hand in the Firebase console
   game/results   the winners
   game/auto      what the automatic winner checker last wrote (auto/winners.mjs) */
const V = 'https://www.gstatic.com/firebasejs/12.15.0/';

export async function connect(config, lang) {
  const [{ initializeApp }, A, F] = await Promise.all(['app', 'auth', 'firestore'].map(m => import(`${V}firebase-${m}.js`)));
  const app = initializeApp(config), auth = A.getAuth(app), db = F.getFirestore(app);
  const at = (...p) => F.doc(db, ...p), uid = () => auth.currentUser.uid;
  const minutes = t => t ? Math.floor(t.toMillis() / 6e4) : null;
  const rows = s => s.docs.map(x => { const d = x.data(); return { ...d, id: x.id, at: minutes(d.at) }; });

  return {
    onUser: f => A.onAuthStateChanged(auth, f),
    signUp: (email, password) => A.createUserWithEmailAndPassword(auth, email, password),
    signIn: (email, password) => A.signInWithEmailAndPassword(auth, email, password),
    google: () => {
      auth.languageCode = lang();
      const g = new A.GoogleAuthProvider(); g.setCustomParameters({ prompt: 'select_account' });
      return A.signInWithPopup(auth, g);
    },
    signOut: () => A.signOut(auth),
    reset: email => { auth.languageCode = lang(); return A.sendPasswordResetEmail(auth, email); },

    async load() {
      const id = uid(), [p, b, h] = await Promise.all(['players', 'ballots', 'hosts'].map(c => F.getDocFromServer(at(c, id))));
      const sent = b.exists() ? b.data() : null;
      return { draft: p.exists() ? p.data() : null, sent: sent && { picks: sent.picks, tb: sent.tb, at: minutes(sent.at) }, host: h.exists() };
    },
    /* a transaction fails when offline, instead of looking saved while it waits */
    saveDraft: (id, d) => F.runTransaction(db, async t => { t.set(at('players', id), { ...d, at: F.serverTimestamp() }); }),
    submit: b => F.runTransaction(db, async t => {
      const n = b.picks.filter(p => p !== null).length;
      t.set(at('ballots', uid()), { name: b.name, picks: b.picks, tb: b.tb, at: F.serverTimestamp() });
      t.set(at('entries', uid()), { name: b.name, n, at: F.serverTimestamp() });
    }),
    remove: id => F.runTransaction(db, async t => { t.delete(at('ballots', id)); t.delete(at('entries', id)); }),
    /* only the award you touched, so it never undoes a winner that arrived a moment ago */
    setResults: p => F.runTransaction(db, async t => {
      const d = (await t.get(at('game', 'results'))).data();
      t.set(at('game', 'results'), { w: { ...d?.w, ...p.w }, tb: 'tb' in p ? p.tb : d?.tb ?? null });
    }),

    watchEntries: (f, fail) => F.onSnapshot(F.collection(db, 'entries'), s => f(rows(s)), fail),
    watchBallots: (f, fail) => F.onSnapshot(F.collection(db, 'ballots'), s => f(rows(s)), fail),
    watchResults: (f, fail) => F.onSnapshot(at('game', 'results'), s => f(s.data()), fail),
  };
}
