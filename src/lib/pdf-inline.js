export function mergeStackedRows(items) {
  // Collapse only a pair of centered, vertically separated rows inside
  // matched delimiters. Do this before ordinary line/script detection.
  const pairs = { __proto__: null, '(': ')', '[': ']', '（': '）' };
  const delim = (v) => v.text.replace(/[\uFE00-\uFE0F]/g, '');
  for (let i = 0; i < items.length; i++) {
    const left = items[i];
    const open = delim(left),
      close = pairs[open];
    if (!close) continue;
    let j = i + 1;
    while (j < items.length && j - i <= 32 && delim(items[j]) !== close) j++;
    if (j === items.length) continue;
    if (j < i + 3 || j - i > 32) continue;
    const right = items[j],
      inner = items.slice(i + 1, j);
    if (right.x <= left.end || Math.abs(right.y - left.y) > 0.2 * left.h) continue;
    if (
      !inner.every(
        (v) =>
          v.x >= left.x && v.end <= right.end + 0.2 * left.h && /^[a-zA-Z0-9+−\-=\sα-ω]+$/.test(v.text),
      )
    )
      continue;
    const h = Math.max(...inner.map((v) => v.h)),
      y = Math.min(...inner.map((v) => v.y));
    if (!h || Math.abs(y - left.y) > h * 1.3) continue;
    const upper = inner.filter((v) => v.y - y < 0.3 * h);
    const lower = inner.filter((v) => v.y - y > 0.6 * h && v.y - y < 1.5 * h);
    if (
      inner.some((v) => v.h < h * 0.76) ||
      !lower.length ||
      upper.length + lower.length !== inner.length
    )
      continue;
    const center = (row) => (Math.min(...row.map((v) => v.x)) + Math.max(...row.map((v) => v.end))) / 2;
    if (Math.abs(center(upper) - center(lower)) > 0.45 * h) continue;
    const join = (row) =>
      row
        .sort((a, b) => a.x - b.x)
        .map((v) => v.text)
        .join('')
        .replace(/\s/g, '')
        .replace(/−/g, '-');
    const latex =
      open === '['
        ? '\\left[\\begin{smallmatrix}' +
          join(upper) +
          '\\\\' +
          join(lower) +
          '\\end{smallmatrix}\\right]'
        : '\\binom{' + join(upper) + '}{' + join(lower) + '}';
    items.splice(i, j - i + 1, { ...left, latex, end: right.end, y, h });
  }
}

export function extractPdfText(range) {
  const root = document.getElementById('viewer');
  if (!root || !root.contains(range.commonAncestorContainer)) return '';
  const chunks = [];
  for (const page of root.querySelectorAll('.page')) {
    if (!range.intersectsNode(page)) continue;
    const items = [];
    for (const el of page.querySelectorAll('.textLayer span')) {
      const node = el.firstChild;
      if (node?.nodeType !== 3 || !range.intersectsNode(node)) continue;
      const text = node.data
        .slice(
          node === range.startContainer ? range.startOffset : 0,
          node === range.endContainer ? range.endOffset : undefined,
        )
        .trim();
      if (!text) continue;
      const box = el.getBoundingClientRect();
      items.push({ text, x: box.left, y: box.top, h: box.height, end: box.right });
    }
    // PDF producers often position an accent as a separate, overlapping glyph.
    for (let k = 0; k < items.length; k++) {
      const a = items[k],
        b = items[k + 1];
      if (a.text === '⨊' || (a.text === 'Σ' && b && b.h < a.h * 0.95 && /^[a-zα-ω]$/.test(b.text)))
        a.text = '∑';
      if (
        !b ||
        Math.abs(a.x - b.x) > Math.max(a.h, b.h) * 1.1 ||
        Math.abs(a.y - b.y) > Math.max(a.h, b.h)
      )
        continue;
      const hat = /^[ˆ^̂ᵔ]$/,
        letter = /^[a-zA-Z]$/;
      if ((hat.test(a.text) && letter.test(b.text)) || (letter.test(a.text) && hat.test(b.text))) {
        const glyph = letter.test(a.text) ? a : b;
        items.splice(k, 2, { ...glyph, text: 'ˆ' + glyph.text });
      }
    }

    if (!items.length) continue;
    mergeStackedRows(items);
    const heights = items
      .filter((i) => i.text.length > 12)
      .map((i) => i.h)
      .sort((a, b) => a - b);
    const body = heights[Math.floor(heights.length / 2)] || 0;
    let last,
      base,
      math = '',
      line = '';
    function flush() {
      if (math) math = math.replace(/λ/g, '\\lambda ');
      if (math) line += ' \\(' + math + '\\) ';
      math = '';
    }
    function newline() {
      flush();
      if (line.trim()) chunks.push(line.trim());
      line = '';
      last = base = null;
    }
    for (let k = 0; k < items.length; k++) {
      const item = items[k];
      if (item.latex) {
        flush();
        line += ' \\(' + item.latex + '\\) ';
        last = item;
        base = null;
        continue;
      }
      if (
        /^(?:tr|Tr|sin|cos|tan|log|ln|exp|det|dim|rank|diag|min|max|argmin|argmax|Pr|Var|Cov|Re|Im|erf)$/.test(
          item.text,
        ) &&
        items[k + 1]?.text === '('
      ) {
        flush();
        math = '\\operatorname{' + item.text + '}';
        base = last = item;
        continue;
      }
      if (
        base &&
        item.x >= last.x &&
        item.h < base.h * 0.9 &&
        item.y + item.h < base.y + base.h * 0.78 &&
        /^\d+$/.test(item.text)
      ) {
        while (
          items[k + 1] &&
          Math.abs(items[k + 1].y - item.y) < item.h * 0.2 &&
          /^[\d,–−—-]+$/.test(items[k + 1].text) &&
          items[k + 1].x - item.end < base.h * 0.4
        ) {
          item.text += items[++k].text;
          item.end = items[k].end;
        }
      }
      const { text: t, x, y, h } = item;
      if (
        body &&
        h < body * 0.63 &&
        /^\d+$/.test(t) &&
        x < page.getBoundingClientRect().left + page.offsetWidth * 0.11
      )
        continue;
      if (base && (Math.abs(y - base.y) > base.h * 0.96 || x < last.x - base.h * 1.5)) newline();
      const small = base && h < base.h * 0.9 && x - last.end < base.h * 0.46;
      const raised = small && y + h < base.y + base.h * 0.78;
      const lowered = small && y > base.y + base.h * 0.21;
      const sumIndex = /[∑∏]$/.test(last?.text || '') && /^[a-zα-ω]$/.test(t) && h < base.h * 0.98;
      const ref = /^\d{1,4}(?:\s*[,–—−-]\s*\d{1,4})*$/.test(t);
      const symbol = /^(?:ˆ[a-zA-Z]|[a-zA-Zα-ωΑ-Ω]|[∑∏∫∇∞∂])$/.test(t);
      const part =
        /^[a-zA-Zα-ωΑ-Ω0-9=+−∑∏∫∇∞∂×·±^ˆ̂(),.{}[\]\/|\s-]+$/u.test(t) && !/[a-zA-Z]{3}/.test(t);
      if (raised && ref && !math && /[a-zA-Z)\]。.,;:]$/.test(last.text)) {
        item.scriptRef = true;
        line += '\\({}^{\\text{' + t + '}}\\) ';
      } else if (
        (lowered || raised || sumIndex) &&
        part &&
        !last.scriptRef &&
        !/^[.,]$/.test(t) &&
        (math || /^[A-Za-zα-ωΑ-Ω0-9]+$/.test(last.text))
      ) {
        if (!math) {
          line = line.trimEnd().slice(0, -last.text.length);
          math = last.text;
        }
        const op = raised && !sumIndex ? '^' : '_';
        if (last.script === op && math.endsWith('}')) math = math.slice(0, -1) + t + '}';
        else math += op + '{' + t + '}';
        item.script = op;
      } else {
        if (!small && !/^[∑∏∫]$/.test(t)) base = item;
        else if (!base) base = item;
        if (
          (symbol &&
            (!/^(a|A|I)$/.test(t) ||
              (/^(?:and|or|,|=|≠|≤|≥|[+−])$/.test(items[k + 1]?.text) &&
                /^[a-zA-Zα-ωΑ-Ω]$/.test(items[k + 2]?.text)) ||
              (items[k + 1]?.h < h * 0.9 && items[k + 1]?.x >= x))) ||
          (math && part && !/^(of|to|in|is|as|on|by|an|at|or|[.,])$/.test(t)) ||
          (/[∑∏∫=]/.test(t) && part)
        ) {
          math += t
            .replace(/ˆ/g, '^')
            .replace(/∑/g, '\\sum ')
            .replace(/∏/g, '\\prod ')
            .replace(/∫/g, '\\int ')
            .replace(/−/g, '-')
            .replace(/[ˆ^]([a-zA-Z])|([a-zA-Z])\u0302/g, (_, a, b) => '\\hat{' + (a || b) + '}');
          math = math.replace(/[ˆ^]([a-zA-Z])/g, '\\hat{$1}');
        } else {
          flush();
          line += (/^[.,;:!?)]/.test(t) ? '' : ' ') + t;
        }
      }
      last = item;
    }
    newline();
  }
  return chunks
    .join('\n')
    .replace(/([a-z])-\n(?=[a-z])/g, '$1')
    .replace(/\n/g, ' ')
    .replace(/ +([.,;:!?])/g, '$1')
    .trim();
}
