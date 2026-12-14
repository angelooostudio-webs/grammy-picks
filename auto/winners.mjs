/* Watches Wikipedia on Grammy night and saves each winner to the game. GitHub runs it (see .github/workflows/winners.yml).
   node auto/winners.mjs check   tests the login and that every nominee can still be found; saves nothing
   node auto/winners.mjs run     from the ballot lock until 2 AM Eastern */
import { readFile } from 'node:fs/promises';
import { gameData, readWinners, rayeCount, steady, decide } from './read.mjs';

const PAGE = '69th Annual Grammy Awards', LOCK = 1802028600000, END = LOCK + 11.5 * 36e5;
const EVERY = 30_000, HOLD = 60_000, SHIFT = 5.5 * 36e5;
const at = f => new URL('../' + f, import.meta.url), wait = ms => new Promise(r => setTimeout(r, ms));
const data = gameData(await readFile(at('index.html'), 'utf8'));
const conf = Object.fromEntries([...(await readFile(at('config.js'), 'utf8')).matchAll(/(apiKey|projectId): *"([^"]+)"/g)].map(m => [m[1], m[2]]));
const DOCS = `projects/${conf.projectId}/databases/(default)/documents`, API = 'https://firestore.googleapis.com/v1/';

async function json(url, body, token) {
  const r = await fetch(url, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), signal: AbortSignal.timeout(20_000),
    headers: { 'User-Agent': 'grammy-picks-winners/1.0', ...(body && { 'Content-Type': 'application/json' }), ...(token && { Authorization: 'Bearer ' + token }) } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(Error(d.error?.message || 'HTTP ' + r.status), { status: r.status, code: d.error?.status });
  return d;
}

async function page() {
  const d = await json('https://en.wikipedia.org/w/api.php?' + new URLSearchParams({ action: 'query', prop: 'revisions', titles: PAGE, rvprop: 'content', rvslots: 'main', redirects: 1, format: 'json', formatversion: 2 }));
  return d.query.pages[0].revisions[0].slots.main.content;
}

let token, until = 0;
async function login() {
  if (Date.now() < until) return token;
  const { BOT_EMAIL: email, BOT_PASSWORD: password } = process.env;
  if (!email || !password) throw Error('Add BOT_EMAIL and BOT_PASSWORD in the repository settings, under Secrets and variables > Actions.');
  const d = await json('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + conf.apiKey, { email, password, returnSecureToken: true });
  until = Date.now() + 45 * 6e4;
  return token = d.idToken;
}

/* Firestore's wire format */
const pack = ({ w, tb }) => ({
  w: { mapValue: { fields: Object.fromEntries(Object.entries(w).map(([k, v]) => [k, { arrayValue: { values: v.map(i => ({ integerValue: String(i) })) } }])) } },
  tb: tb === null ? { nullValue: null } : { integerValue: String(tb) },
});
const unpack = f => ({
  w: Object.fromEntries(Object.entries(f?.w?.mapValue?.fields || {}).map(([k, v]) => [k, (v.arrayValue?.values || []).map(x => Number(x.integerValue ?? x.doubleValue))])),
  tb: f?.tb && !('nullValue' in f.tb) ? Number(f.tb.integerValue ?? f.tb.doubleValue) : null,
});
async function load(name) {
  try { const d = await json(API + DOCS + '/game/' + name, null, await login()); return { ...unpack(d.fields), time: d.updateTime }; }
  catch (e) { if (e.status === 404) return { w: {}, tb: null }; throw e; }
}
/* both documents together, and only if nobody changed them since we read them */
const write = (name, value, was) => ({ update: { name: DOCS + '/game/' + name, fields: pack(value) }, currentDocument: was.time ? { updateTime: was.time } : { exists: false } });

const said = new Set(), note = (k, s) => { if (!said.has(k + s)) { said.add(k + s); console.log(new Date().toISOString().slice(11, 19), s); } };

async function check() {
  const { problems, winners, missing } = readWinners(data, await page()), bad = [...Object.entries(problems), ...Object.entries(missing).map(([id, n]) => [id, 'could not find ' + n])];
  for (const [id, why] of bad) console.log(`✗ ${id}: ${why}`);
  console.log(`${Object.keys(winners).length} of ${data.length} categories can be read from Wikipedia.`);
  await load('auto');
  const was = await load('check'), test = { w: { record: [0, 1], album: [] }, tb: was.tb === 3 ? null : 3 };
  await json(API + DOCS + ':commit', { writes: [write('check', test, was)] }, await login());
  const { w, tb } = await load('check');
  if (w.record?.join() !== '0,1' || w.album?.length !== 0 || tb !== test.tb) throw Error('The test winner did not save correctly.');
  console.log('The bot signed in and saved a test winner.');
  if (bad.length) process.exitCode = 1;
}

async function run() {
  const stop = Math.min(Date.now() + SHIFT, END), ok = steady(HOLD);
  if (Date.now() >= END) return console.log('Grammy night is over.');
  if (Date.now() < LOCK - 36e5) return console.log('Too early. Winners can be saved once ballots lock.');
  while (Date.now() < LOCK) await wait(Math.min(6e4, LOCK - Date.now() + 1000));
  let pause = EVERY;
  while (Date.now() < stop) {
    try {
      const text = await page(), { winners, problems } = readWinners(data, text), now = Date.now();
      for (const [id, why] of Object.entries(problems)) note(id, `✗ ${id}: ${why}. Mark this one by hand if it stays like this.`);
      const [res, auto] = await Promise.all([load('results'), load('auto')]);
      const fresh = new Map(), same = (id, v) => { if (!fresh.has(id)) fresh.set(id, ok(id, v, now)); return fresh.get(id); };
      for (const [id, v] of Object.entries(winners)) same(id, v);
      const d = decide(res, auto, winners, rayeCount(data, text), same);
      if (d.moved) {
        await json(API + DOCS + ':commit', { writes: [...(d.changes.length ? [write('results', d.res, res)] : []), write('auto', d.auto, auto)] }, await login());
        for (const id of d.changes) { const c = data.find(c => c.id === id); console.log(new Date().toISOString().slice(11, 19), c ? `${c.title}: ${d.res.w[id].map(i => c.noms[i].join(', ')).join(' + ') || 'taken back'}` : `RAYE won ${d.res.tb}`); }
      }
      pause = EVERY;
    } catch (e) { console.log(new Date().toISOString().slice(11, 19), 'Trying again:', e.message); pause = Math.min(pause * 2, 24e4); if (e.status === 401) until = 0; }
    await wait(pause);
  }
  console.log('Shift over.');
}

await (process.argv[2] === 'run' ? run() : check());
