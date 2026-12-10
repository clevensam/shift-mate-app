/* Roster reader: turns positioned PDF words into staff rows with a code per date.
   Works in the browser (window.Roster) and in Node (module.exports). */
(function (root) {
  const MONTHS = ['january','february','march','april','may','june','july','august','september','october','november','december'];
  const CODE_RE = /^[A-Z]{1,3}\d{1,2}$|^[A-Z]{1,2}O\d$/;

  // items: [{str, x, y, w}] with y growing downwards
  function readItems(items) {
    // split items that contain several space-separated tokens
    const words = [];
    for (const it of items) {
      const t = it.str;
      if (!t || !t.trim()) continue;
      const parts = t.split(/(\s+)/);
      const cw = it.w / Math.max(t.length, 1);
      let off = 0;
      for (const p of parts) {
        if (p.trim()) words.push({ text: p, x0: it.x + off * cw, x1: it.x + (off + p.length) * cw, y: it.y });
        off += p.length;
      }
    }
    // group words into lines
    words.sort((a, b) => a.y - b.y || a.x0 - b.x0);
    const lines = [];
    for (const w of words) {
      const l = lines.find(l => Math.abs(l.y - w.y) < 2.5);
      if (l) l.words.push(w); else lines.push({ y: w.y, words: [w] });
    }
    lines.forEach(l => l.words.sort((a, b) => a.x0 - b.x0));

    // date header: line with >= 28 two-digit numbers 01..31
    let header = null;
    for (const l of lines) {
      const d = l.words.filter(w => /^\d{2}$/.test(w.text) && +w.text >= 1 && +w.text <= 31);
      if (d.length >= 28) { header = d; break; }
    }
    if (!header) throw new Error('Could not find the row of dates (01 to 31) in this PDF.');
    const cols = header.map(w => ({ day: +w.text, x: (w.x0 + w.x1) / 2 }));
    const firstX = cols[0].x;
    const gap = (cols[cols.length - 1].x - firstX) / Math.max(cols.length - 1, 1);

    // month and year
    let month = null, year = null;
    const all = words.map(w => w.text).join(' ');
    const m = all.match(/(January|February|March|April|May|June|July|August|September|October|November|December)[\s\-]*(\d{4})/i);
    if (m) { month = MONTHS.indexOf(m[1].toLowerCase()); year = +m[2]; }

    // staff rows: line starting with a 3-5 digit staff number
    const isRow = l => /^\d{3,5}$/.test(l.words[0].text) && l.words[0].x0 < firstX - gap;
    const rowLines = lines.filter(isRow);
    // codes on lines that are not rows themselves get attached to the nearest row line (small y offsets)
    for (const l of lines) {
      if (isRow(l)) continue;
      for (const w of l.words) {
        if (!CODE_RE.test(w.text)) continue;
        let best = null;
        for (const r of rowLines) if (!best || Math.abs(r.y - w.y) < Math.abs(best.y - w.y)) best = r;
        if (best && Math.abs(best.y - w.y) < 6) best.words.push(w);
      }
    }
    let group = '';
    const groupOf = new Map();
    for (const l of lines) {
      const g = l.words.map(w => w.text).join(' ').match(/SHIFT\s+([A-Z])/i);
      if (g) group = 'Shift ' + g[1].toUpperCase();
      if (isRow(l)) groupOf.set(l, group);
    }
    const rows = rowLines.map(l => {
      const nameWords = [], days = {};
      for (const w of l.words.slice(1)) {
        const cx = (w.x0 + w.x1) / 2;
        if (CODE_RE.test(w.text) && cx > firstX - gap * 0.6) {
          let best = cols[0];
          for (const c of cols) if (Math.abs(c.x - cx) < Math.abs(best.x - cx)) best = c;
          days[best.day] = normalise(w.text);
        } else if (cx < firstX - gap * 0.6) nameWords.push(w.text);
      }
      const out = {};
      for (const c of cols) out[c.day] = days[c.day] || '';
      return { id: l.words[0].text, name: nameWords.join(' '), group: groupOf.get(l) || '', days: out };
    });
    return { month, year, days: cols.length, rows };
  }

  // fix common typos: letter O where zero is meant (NO4 -> N04)
  function normalise(code) { return code.replace(/^([A-Z]+)O(\d)$/, '$10$2'); }

  function simplify(s) {
    return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/ph/g, 'f').replace(/[ck]/g, 'k').replace(/[^a-z ]/g, '').replace(/(.)\1+/g, '$1');
  }
  function lev(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
  }
  // score 0..1 for how well the typed name matches a roster name
  function nameScore(query, name) {
    const q = simplify(query).split(' ').filter(Boolean), n = simplify(name).split(' ').filter(Boolean);
    if (!q.length || !n.length) return 0;
    let total = 0;
    for (const qw of q) {
      let best = 0;
      for (const nw of n) {
        if (nw === qw) { best = 1; break; }
        if (nw.startsWith(qw) && qw.length >= 3) best = Math.max(best, 0.9);
        const s = 1 - lev(qw, nw) / Math.max(qw.length, nw.length);
        best = Math.max(best, s);
      }
      total += best;
    }
    return total / q.length;
  }
  function findName(query, rows) {
    return rows.map(r => ({ row: r, score: nameScore(query, r.name) }))
      .filter(x => x.score >= 0.6).sort((a, b) => b.score - a.score).slice(0, 6);
  }
  const api = { readItems, findName, nameScore, normalise };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Roster = api;
})(this);
