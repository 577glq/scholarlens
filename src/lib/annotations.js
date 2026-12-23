// Stored coordinates are fractions of each PDF page, independent of CSS zoom.
function selectionBoxes(range, viewer) {
  const boxes = [];
  for (const page of viewer.querySelectorAll('.page')) {
    const layer = page.querySelector('.textLayer');
    if (!layer || !range.intersectsNode(layer)) continue;
    const bounds = page.getBoundingClientRect();
    if (!bounds.width || !bounds.height) continue;
    const part = range.cloneRange();
    if (!layer.contains(range.startContainer)) part.setStart(layer, 0);
    if (!layer.contains(range.endContainer)) part.setEnd(layer, layer.childNodes.length);
    const seen = new Set();
    for (const rect of part.getClientRects()) {
      const left = Math.max(bounds.left, rect.left);
      const right = Math.min(bounds.right, rect.right);
      const top = Math.max(bounds.top, rect.top);
      const bottom = Math.min(bounds.bottom, rect.bottom);
      if (right <= left || bottom <= top || bottom - top > bounds.height / 5) continue;
      const box = [
        Number(page.dataset.pageNumber),
        (left - bounds.left) / bounds.width,
        (top - bounds.top) / bounds.height,
        (right - left) / bounds.width,
        (bottom - top) / bounds.height,
      ].map((n) => Math.round(n * 1e6) / 1e6);
      const key = box.join(',');
      if (!seen.has(key)) boxes.push(box);
      seen.add(key);
    }
  }
  return boxes;
}

export function createAnnotations(app) {
  const viewer = document.getElementById('viewer');
  const menu = document.getElementById('pdfMarks');
  const dialog = document.getElementById('markDialog');
  const form = dialog.querySelector('form');
  const note = form.elements.namedItem('note');
  const list = dialog.querySelector('section');
  const title = dialog.querySelector('h2');
  const remove = form.querySelector('[data-delete]');
  const t = (zh, en) => app.t(zh, en);
  let prefix = '',
    marks = new Map(),
    current,
    bus,
    pdfViewer;

  function draw(page) {
    if (!page) return;
    page.querySelector('.sl-marks')?.remove();
    const overlay = document.createElement('div');
    overlay.className = 'sl-marks';
    overlay.setAttribute('aria-hidden', 'true');
    for (const mark of marks.values()) {
      for (const [number, x, y, w, h] of mark.boxes) {
        if (number !== Number(page.dataset.pageNumber)) continue;
        const rect = document.createElement('i');
        rect.dataset.mark = mark.id;
        rect.className = mark.style;
        Object.assign(rect.style, {
          left: x * 100 + '%',
          top: y * 100 + '%',
          width: w * 100 + '%',
          height: h * 100 + '%',
        });
        if (
          mark.note &&
          mark.boxes[0][0] === number &&
          mark.boxes[0][1] === x &&
          mark.boxes[0][2] === y
        ) {
          rect.classList.add('has-note');
        }
        overlay.append(rect);
      }
    }
    if (overlay.childElementCount) page.append(overlay);
  }

  function refresh() {
    menu.textContent = t('批注', 'Notes') + ' · ' + marks.size;
    for (const page of viewer.querySelectorAll('.page')) {
      if (page.querySelector('.textLayer, .sl-marks')) draw(page);
    }
  }

  function persist(mark, deleted = false) {
    try {
      if (deleted) {
        localStorage.removeItem(prefix + mark.id);
        marks.delete(mark.id);
      } else {
        localStorage.setItem(prefix + mark.id, JSON.stringify(mark));
        marks.set(mark.id, mark);
      }
    } catch {
      const msg = t('无法保存，请检查本地存储空间或权限。', 'Check local storage space or permissions.');
      if (dialog.open) dialog.querySelector('output').textContent = msg;
      else app.showToast(msg);
      return;
    }
    dialog.close();
    refresh();
    app.showToast(deleted ? t('已删除', 'Removed') : t('已保存到本机', 'Saved on this device'));
  }

  function edit(mark) {
    current = mark;
    list.hidden = true;
    form.hidden = false;
    title.textContent = t('编辑批注', 'Edit annotation') + ' · ' + mark.boxes[0][0];
    form.querySelector('blockquote').textContent = mark.quote;
    form.elements.namedItem('style').value = mark.style;
    note.value = mark.note;
    remove.hidden = !marks.has(mark.id);
    dialog.querySelector('output').textContent = '';
    if (!dialog.open) dialog.showModal();
    note.focus();
  }

  function showList() {
    form.hidden = true;
    list.hidden = false;
    title.textContent = menu.textContent;
    list.replaceChildren();
    if (!marks.size)
      list.textContent = t(
        '选中 PDF 文字后，可添加高亮、下划线或批注。',
        'Select PDF text to highlight, underline or annotate it.',
      );
    for (const mark of [...marks.values()].sort(
      (a, b) => a.boxes[0][0] - b.boxes[0][0] || a.boxes[0][2] - b.boxes[0][2],
    )) {
      const row = document.createElement('button');
      const [page, x, y] = mark.boxes[0];
      row.textContent = (mark.note ? '✎ ' : '') + page + ' · ' + (mark.note || mark.quote);
      row.className = mark.style;
      row.onclick = () => {
        const div = pdfViewer.getPageView(page - 1)?.div;
        if (div) {
          const c = pdfViewer.container;
          const bounds = div.getBoundingClientRect(),
            frame = c.getBoundingClientRect();
          c.scrollBy(
            bounds.left - frame.left + x * bounds.width - c.clientWidth * 0.25,
            bounds.top - frame.top + y * bounds.height - c.clientHeight * 0.25,
          );
        }
        edit(mark);
      };
      list.append(row);
    }
    if (!dialog.open) dialog.showModal();
  }

  menu.onclick = showList;
  dialog.querySelector('[data-close]').onclick = () => dialog.close();
  form.onsubmit = (e) => {
    e.preventDefault();
    persist({ ...current, note: note.value.trim(), style: form.elements.namedItem('style').value });
  };
  remove.onclick = () => persist(current, true);
  viewer.addEventListener('click', (event) => {
    if (dialog.open || !window.getSelection()?.isCollapsed || event.target.closest('a,button')) return;
    const page = event.target.closest('.page');
    if (!page) return;
    const hits = new Set();
    for (const rect of page.querySelectorAll('.sl-marks i')) {
      const r = rect.getBoundingClientRect();
      if (
        event.clientX >= r.left &&
        event.clientX <= r.right &&
        event.clientY >= r.top &&
        event.clientY <= r.bottom
      )
        hits.add(rect.dataset.mark);
    }
    if (hits.size === 1) edit(marks.get([...hits][0]));
    else if (hits.size > 1) showList();
  });

  function readMarks() {
    marks.clear();
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      try {
        const mark = JSON.parse(localStorage.getItem(key));
        if (mark?.boxes?.length && prefix + mark.id === key) marks.set(mark.id, mark);
      } catch {
        /* Ignore a damaged record without hiding the others. */
      }
    }
    refresh();
  }
  window.addEventListener('storage', (e) => {
    if (prefix && (!e.key || e.key.startsWith(prefix))) {
      readMarks();
      if (dialog.open && !list.hidden) showList();
    }
  });

  function bind(pdf, reader, eventBus) {
    pdfViewer = reader;
    if (!bus) {
      bus = eventBus;
      bus.on('textlayerrendered', ({ pageNumber }) => draw(reader.getPageView(pageNumber - 1)?.div));
      bus.on('pagerendered', ({ pageNumber }) => draw(reader.getPageView(pageNumber - 1)?.div));
    }
    prefix = 'sl:marks:v1:' + pdf.fingerprints[0] + ':';
    menu.hidden = false;
    try {
      readMarks();
    } catch {
      prefix = '';
      menu.hidden = true;
      app.showToast(t('本地存储不可用，批注已停用', 'Storage unavailable. Annotations disabled.'));
    }
  }

  function add(style) {
    const range = app.pendingContext?.range;
    if (!prefix || !range || !viewer.contains(range.commonAncestorContainer)) return;
    const boxes = selectionBoxes(range, viewer);
    if (!boxes.length) return;
    const quote = range.toString().replace(/\s+/g, ' ').trim().slice(0, 400);
    app.hideBubble();
    window.getSelection()?.removeAllRanges();
    const existing = [...marks.values()].find((m) => JSON.stringify(m.boxes) === JSON.stringify(boxes));
    const mark = existing || { id: crypto.randomUUID(), boxes, quote, note: '', style: 'highlight' };
    if (style === 'note' || existing) edit(mark);
    else persist({ ...mark, style });
  }
  return { bind, add };
}
