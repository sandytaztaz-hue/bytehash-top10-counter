// Top-10 word frequency over /input/<id>.in -> /output/<id>.out.
//
// One byte scan of the whole file: a word is a maximal run of bytes
// 97..122 (a-z); every other byte is a separator. While scanning a word
// we fold its bytes into a 31-multiplier hash, then probe a custom
// open-addressing table keyed by that hash. A slot stores only the
// word's offset and length inside the file buffer plus its count, so
// no string is allocated per token; collisions and hash-equal words are
// separated by comparing the actual bytes (backwards, so long words
// that share a long prefix usually differ near the end first).
//
// Selection is exact without sorting every distinct word: find the
// 10th-highest count, take every word above it, and fill the remaining
// places with the lexicographically smallest words tied at that count,
// kept as a bounded list of at most 10. Only the final ten words are
// decoded to strings.

import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';

function topTen(buf: Buffer): string {
  const n = buf.length;

  // Table sized from the file: distinct words are far fewer than bytes,
  // and the table doubles if the load factor passes 0.7.
  let cap = 1 << 14;
  while (cap < n / 6 && cap < (1 << 20)) cap <<= 1;
  let offs = new Int32Array(cap);
  let lens = new Int32Array(cap);
  let counts = new Int32Array(cap); // 0 marks an empty slot
  let slots = new Int32Array(cap); // occupied slot indices, in insert order
  let mask = cap - 1;
  let used = 0;

  let i = 0;
  while (i < n) {
    let c = buf[i];
    if (c < 97 || c > 122) { i++; continue; }
    const start = i;
    let h = 5381;
    do {
      h = ((h << 5) - h + c) | 0;
      i++;
      if (i >= n) break;
      c = buf[i];
    } while (c >= 97 && c <= 122);
    const len = i - start;

    if (used * 10 > cap * 7) {
      const oldOffs = offs, oldLens = lens, oldCounts = counts, oldSlots = slots;
      cap <<= 1;
      mask = cap - 1;
      offs = new Int32Array(cap);
      lens = new Int32Array(cap);
      counts = new Int32Array(cap);
      slots = new Int32Array(cap);
      for (let u = 0; u < used; u++) {
        const s = oldSlots[u];
        let hh = 5381;
        for (let k = 0; k < oldLens[s]; k++) hh = ((hh << 5) - hh + buf[oldOffs[s] + k]) | 0;
        let idx = hh & mask;
        while (counts[idx] !== 0) idx = (idx + 1) & mask;
        offs[idx] = oldOffs[s];
        lens[idx] = oldLens[s];
        counts[idx] = oldCounts[s];
        slots[u] = idx;
      }
    }

    let idx = h & mask;
    for (;;) {
      if (counts[idx] === 0) {
        offs[idx] = start;
        lens[idx] = len;
        counts[idx] = 1;
        slots[used++] = idx;
        break;
      }
      if (lens[idx] === len) {
        const o = offs[idx];
        let same = true;
        for (let k = len - 1; k >= 0; k--) {
          if (buf[o + k] !== buf[start + k]) { same = false; break; }
        }
        if (same) { counts[idx]++; break; }
      }
      idx = (idx + 1) & mask;
    }
  }

  // Lexicographic byte order; a word that begins another comes first.
  const lexCmp = (a: number, b: number): number => {
    const la = lens[a], lb = lens[b];
    const m = la < lb ? la : lb;
    for (let k = 0; k < m; k++) {
      const d = buf[offs[a] + k] - buf[offs[b] + k];
      if (d !== 0) return d;
    }
    return la - lb;
  };

  let chosen: number[];
  if (used <= 10) {
    chosen = Array.from(slots.subarray(0, used));
  } else {
    const topCounts = new Int32Array(10);
    for (let u = 0; u < 10; u++) topCounts[u] = counts[slots[u]];
    topCounts.sort();
    for (let u = 10; u < used; u++) {
      const c = counts[slots[u]];
      if (c > topCounts[0]) { topCounts[0] = c; topCounts.sort(); }
    }
    const thresh = topCounts[0];
    const above: number[] = [];
    const tiedBest: number[] = []; // tied at thresh, lex ascending, at most 10
    for (let u = 0; u < used; u++) {
      const s = slots[u];
      const c = counts[s];
      if (c > thresh) {
        above.push(s);
      } else if (c === thresh) {
        if (tiedBest.length === 10 && lexCmp(s, tiedBest[9]) >= 0) continue;
        let p = tiedBest.length;
        while (p > 0 && lexCmp(s, tiedBest[p - 1]) < 0) p--;
        tiedBest.splice(p, 0, s);
        if (tiedBest.length > 10) tiedBest.length = 10;
      }
    }
    chosen = above.concat(tiedBest.slice(0, 10 - above.length));
  }

  chosen.sort((a, b) => counts[b] - counts[a] || lexCmp(a, b));
  if (chosen.length === 0) return '';
  return chosen
    .map((s) => buf.toString('latin1', offs[s], offs[s] + lens[s]) + ' ' + counts[s])
    .join('\n') + '\n';
}

let names: string[] = [];
try {
  names = readdirSync('/input').filter((name) => name.endsWith('.in'));
} catch {
  names = [];
}
if (names.length > 0) {
  mkdirSync('/output', { recursive: true });
  for (const name of names) {
    const buf = readFileSync('/input/' + name);
    writeFileSync('/output/' + name.slice(0, -3) + '.out', topTen(buf));
  }
}
