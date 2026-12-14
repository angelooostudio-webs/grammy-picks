/* Reads winners out of the Wikipedia page for the 69th Grammys. A winner is the nominee whose name is in bold. */
export const norm = x => x.replace(/\$/g, 's').replace(/&/g, 'and').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const short = t => norm(t.replace(/\(.*?\)/g, ''));
const plain = t => t.replace(/<!--.*?-->/gs, '').replace(/<ref[^>]*\/>|<ref.*?<\/ref>/gs, '').replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, '$1');

/* the categories and nominees, in the order the game stores them */
export function gameData(html) {
  return html.match(/const DATA=`(.*?)`/s)[1].split('\n').filter(l => !l.startsWith('#')).map(l => {
    const [, id, title, list] = l.match(/^(\w+):(.*?)=(.*)$/);
    return { id, title, noms: list.split(';').map(n => n.split('|')) };
  });
}

/* one nominee line: all of its text, and only the bold part.
   Once an award is given, editors move the losers one level down, under the winner. */
function line(stars, raw) {
  let bold = false, all = '', strong = '';
  for (const p of plain(raw).split(/('{2,})/)) {
    if (/^'{2,}$/.test(p)) { if (p.length !== 2) bold = !bold; } else { all += p; if (bold) strong += p; }
  }
  return { top: stars === '*', all: norm(all), strong: norm(strong) };
}

export function pageData(text) {
  const cats = new Map();
  for (const part of text.split(/\{\{Award category\|/).slice(1)) {
    const end = part.indexOf('\n'), name = plain(part.slice(0, end)).replace(/^[^|]*\|/, '').split('}}')[0];
    const body = part.slice(end).split(/\n(?:\||=)/)[0];
    cats.set(short(name), [...body.matchAll(/^(\*{1,2})(?![*#:])(.*)$/gm)].map(m => line(m[1], m[2])));
  }
  return cats;
}

/* names Wikipedia writes differently */
const ALSO = { 'producer:Dernst "D\'Mile" Emile II': "D'Mile", 'african:Jogodo': 'Jogoodo' };

/* → the Wikipedia line for each nominee, null where there is no clear match */
export function match(cat, cats) {
  const lines = cats.get(short(cat.title));
  return lines && cat.noms.map(([title, artist]) => {
    const also = ALSO[cat.id + ':' + title], names = [title, also, title.replace(/, from .*/, '')].filter(Boolean).map(norm), who = artist && norm(artist);
    let hit = lines.filter(l => names.some(n => l.all.startsWith(n)));
    if (!hit.length) hit = lines.filter(l => names.some(n => l.all.includes(n)));
    if (!hit.length && who) hit = lines.filter(l => l.all.includes(who));
    if (hit.length > 1 && who && hit.some(l => l.all.includes(who))) hit = hit.filter(l => l.all.includes(who));
    if (hit.length > 1) hit = hit.filter(l => l.top);
    return hit.length === 1 ? { line: hit[0], names } : null;
  });
}
const won = ({ line, names }) => line.strong.length > line.all.length * .5 || names.some(n => n.length > 2 && line.strong.includes(n));

/* → { winners: {id: [positions]}, problems: {id: why}, missing: {id: names} }. Two winners is a tie; more is a bad edit. */
export function readWinners(data, text) {
  const cats = pageData(text), winners = {}, problems = {}, missing = {};
  for (const cat of data) {
    const m = match(cat, cats);
    if (!m) { problems[cat.id] = 'category not found'; continue; }
    const gone = cat.noms.filter((_, i) => !m[i]).map(n => n[0]), hits = m.flatMap((u, i) => u && won(u) ? [i] : []), used = hits.map(i => m[i].line);
    if (gone.length) missing[cat.id] = gone.join(', ');
    const loose = cats.get(short(cat.title)).some(l => l.top && l.strong.length > l.all.length * .5 && !used.includes(l));
    if (loose) problems[cat.id] = 'a winner is marked, but the name was not recognised';
    else if (new Set(used).size !== used.length) problems[cat.id] = 'two nominees matched the winner';
    else if (hits.length > 2) problems[cat.id] = hits.length + ' nominees in bold';
    else if (gone.length === cat.noms.length) problems[cat.id] = 'no nominees found';
    else winners[cat.id] = hits;
  }
  return { winners, problems, missing };
}

/* RAYE's 11 nominations: nine are in the game, two are not. → how many she won, or null until all 11 are decided */
const RAYE = ['record', 'album', 'song', 'writer', 'popsolo', 'popduo', 'popalbum', 'dancepop', 'video'];
const RAYE_MORE = [['Best Traditional Pop Vocal Performance', 'I Hate the Way I Look Today'], ['Best Arrangement, Instrumental and Vocals', 'Click Clack Symphony']];
export function rayeCount(data, text) {
  const cats = pageData(text), { winners } = readWinners(data, text);
  let n = 0;
  for (const id of RAYE) {
    const w = winners[id], cat = data.find(c => c.id === id);
    if (!w?.length) return null;
    if (w.some(i => /RAYE/.test(cat.noms[i].join(' ')))) n++;
  }
  for (const [title, song] of RAYE_MORE) {
    const w = (cats.get(short(title)) || []).filter(l => l.top && l.strong.length > l.all.length * .3);
    if (!w.length || w.length > 2) return null;
    if (w.some(l => l.all.includes(norm(song)))) n++;
  }
  return n;
}

/* Waits until a winner has looked the same for `hold` ms, so a quick bad edit never reaches the game. */
export function steady(hold) {
  const seen = new Map();
  return (key, value, now) => {
    const v = JSON.stringify(value), s = seen.get(key);
    if (!s || s.v !== v) { seen.set(key, { v, t: now }); return hold === 0; }
    return now - s.t >= hold;
  };
}

/* What to save. `auto` is what this script last wrote; anything the host changed since is left alone. */
export function decide(res, auto, winners, raye, ok) {
  const w = { ...res.w }, a = { ...auto.w }, changes = [], eq = (x, y) => JSON.stringify(x || []) === JSON.stringify(y || []);
  let tb = res.tb ?? null, atb = auto.tb ?? null;
  for (const [id, now] of Object.entries(winners)) {
    if (!ok(id, now) || eq(now, a[id])) continue;
    if (eq(w[id], a[id])) { w[id] = now; changes.push(id); }
    a[id] = now;
  }
  if (raye !== null && ok('tb', raye) && raye !== atb) { if (tb === atb) { tb = raye; changes.push('tb'); } atb = raye; }
  const moved = JSON.stringify([a, atb]) !== JSON.stringify([auto.w || {}, auto.tb ?? null]);
  return { res: { w, tb }, auto: { w: a, tb: atb }, changes, moved };
}
