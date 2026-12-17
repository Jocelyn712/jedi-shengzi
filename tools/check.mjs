// 題庫檢查：結構＋和萌典（moedict.tw，教育部辭典資料）比對讀音與干擾字。
// 用法：node tools/check.mjs   （查過的結果快取在 tools/.moe-cache.json）
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const here = new URL('.', import.meta.url).pathname;
const LESSONS = require(here + '../data.js');
const CACHE = here + '.moe-cache.json';
const cache = fs.existsSync(CACHE) ? JSON.parse(fs.readFileSync(CACHE, 'utf8')) : {};

async function moe(word) {
  if (word in cache) return cache[word];
  let out = null;
  for (let t = 0; t < 3; t++) {
    try {
      const r = await fetch('https://www.moedict.tw/a/' + encodeURIComponent(word) + '.json');
      if (r.status === 404) { out = null; break; }
      if (!r.ok) throw new Error(r.status);
      const j = await r.json();
      out = (j.h || []).map(h => (h.b || '').replace(/（.*?）/g, '').trim()).filter(Boolean);
      break;
    } catch (e) { await new Promise(s => setTimeout(s, 800)); }
  }
  cache[word] = out;
  return out;
}
const norm = s => s.replace(/\s+/g, ' ').trim();
// 課本依教育部《國語辭典簡編本》，和萌典（重編本）讀音不同時以簡編本為準。
const JIAN = { '鬧彆扭': 'ㄋㄠˋ ㄅㄧㄝˋ ㄋㄧㄡˇ' };
const errs = [], warns = [];
const E = (L, m) => errs.push(`第${L.id}課 ${m}`), W = (L, m) => warns.push(`第${L.id}課 ${m}`);

const jobs = [];
for (const L of LESSONS) {
  const ws = L.words.map(x => x.w);
  if (L.chars.length !== 18) E(L, `生字 ${L.chars.length} 個`);
  for (const x of L.chars) {
    const tag = `生字「${x.c}」`;
    if (!x.w.includes(x.c)) E(L, `${tag} 語詞「${x.w}」不含這個字`);
    if (!x.s.includes(x.w)) E(L, `${tag} 例句不含「${x.w}」`);
    if (x.o.length !== 3 || new Set([x.c, ...x.o]).size !== 4) E(L, `${tag} 干擾字要 3 個不重複`);
    if (x.zo.length !== 3 || new Set([x.z, ...x.zo]).size !== 4) E(L, `${tag} 干擾注音要 3 個不重複`);
    jobs.push(async () => {
      const rc = await moe(x.c);
      if (!rc) { E(L, `${tag} 萌典查不到`); return; }
      if (!rc.includes(x.z)) E(L, `${tag} 注音 ${x.z} 不在萌典讀音 [${rc}]`);
      const bad = x.zo.filter(z => rc.includes(z));
      if (bad.length && !x.p) E(L, `${tag} 干擾注音 ${bad} 也是這個字的讀音（要嘛換掉，要嘛標 p:1）`);
      if (x.p && !bad.length) W(L, `${tag} 標了 p:1 但干擾注音裡沒有其他讀音`);
      const rw = await moe(x.w);
      if (rw) {
        const i = [...x.w].indexOf(x.c);
        const hits = rw.map(b => b.split(/\s+/)[i]);
        if (!hits.includes(x.z)) E(L, `${tag} 在「${x.w}」裡萌典讀 [${hits}]，題庫是 ${x.z}`);
      } else W(L, `${tag} 萌典沒收「${x.w}」，讀音只比對單字`);
      for (const o of x.o) {
        const fake = x.w.replace(x.c, o);
        const r = await moe(fake);
        if (r) E(L, `${tag} 干擾字「${o}」組成的「${fake}」萌典有收，答案會不唯一`);
      }
    });
  }
  for (const x of L.words) {
    const tag = `語詞「${x.w}」`;
    if (x.z.split(/\s+/).length !== x.w.length) E(L, `${tag} 注音數 ≠ 字數`);
    if ((x.s.match(/＿/g) || []).length !== 1) E(L, `${tag} 例句要剛好一個＿`);
    if (x.n.length !== 3 || new Set([x.w, ...x.n]).size !== 4) E(L, `${tag} 干擾語詞要 3 個不重複`);
    x.n.forEach(n => { if (!ws.includes(n)) E(L, `${tag} 干擾語詞「${n}」不在這一課`); });
    jobs.push(async () => {
      const r = await moe(x.w);
      if (!r) { W(L, `${tag} 萌典沒收，逐字比對`);
        [...x.w].forEach(async (c, i) => {}); }
      else if (JIAN[x.w]) { if (norm(x.z) !== JIAN[x.w]) E(L, `${tag} 注音「${x.z}」≠ 簡編本 ${JIAN[x.w]}`); }
      else if (!r.map(norm).includes(norm(x.z))) E(L, `${tag} 注音「${x.z}」≠ 萌典 [${r.join(' / ')}]`);
      if (!r) {
        const zs = x.z.split(/\s+/);
        for (let i = 0; i < x.w.length; i++) {
          const rc = await moe(x.w[i]); const z = zs[i].replace(/^˙/, '');
          if (rc && !rc.some(b => b === zs[i] || b.replace(/[ˊˇˋ]$/, '') === z)) E(L, `${tag} 「${x.w[i]}」讀 ${zs[i]} 不在萌典 [${rc}]`);
        }
      }
    });
  }
}
// 同時最多 4 個請求，對萌典客氣一點
const pool = Array.from({ length: 4 }, async () => { while (jobs.length) await jobs.shift()(); });
await Promise.all(pool);
fs.writeFileSync(CACHE, JSON.stringify(cache));
console.log(`錯誤 ${errs.length}：\n` + errs.join('\n'));
console.log(`\n提醒 ${warns.length}：\n` + warns.join('\n'));
process.exit(errs.length ? 1 : 0);
