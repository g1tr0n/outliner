// Drag and drop for items (by their bullet) and documents (in the sidebar).
//
// Built on pointer events so the same code handles mouse and touch:
//   mouse: press and move a few pixels to start dragging
//   touch: long-press (~350ms) to start, so normal taps and scrolling still work
//
// A blue line between two lines shows where a dragged item would land, starting
// at the level it would get. Nothing else moves: the original stays greyed in
// its place until the drop, and collapsed lines stay closed.
//
// Drop targets:
//   item row      the gap nearest the pointer (above or below the row). Pointing
//                 right of the text of the line above the gap = its first child;
//                 left of the last line in a group = after its parent;
//                 otherwise its next sibling.
//                 Over a collapsed line (below its top edge), or right of it
//                 from the line below: into it, which stays closed = first
//                 inside, far right (END_SHIFT) = last inside
//   above lines   first child of the zoomed item
//   below lines   after the last top-level item
//   sidebar doc   item: middle = move into that document, edges = becomes a
//                 document there; document/folder: before / after (reorder)
//   sidebar folder  middle = into the folder (an item becomes a document
//                 there), edges = before / after

const $ = (s) => document.querySelector(s);
const LONG_PRESS = 350;
const EDGE = 70; // px from top/bottom where the page auto-scrolls
const INDENT = 28; // px per outline level (.children margin)
const END_SHIFT = 180; // px right of a collapsed line's text start: drop at its end

export class Drag {
  constructor(ui) {
    this.ui = ui;
    this.line = $('#drop-line');
    this.s = null; // current gesture
    this.dropTime = 0;

    document.addEventListener('pointerdown', (e) => this.down(e));
    window.addEventListener('pointermove', (e) => this.move(e), { passive: false });
    window.addEventListener('pointerup', (e) => this.up(e));
    window.addEventListener('pointercancel', () => this.cancel());
    // Once a touch drag is active, stop the page from scrolling under it.
    document.addEventListener('touchmove', (e) => { if (this.s && this.s.active) e.preventDefault(); }, { passive: false });
    document.addEventListener('contextmenu', (e) => { if (this.s) e.preventDefault(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.s && this.s.active) this.cancel(); });
    // Swallow the click that follows a drop (it would zoom / open a doc).
    document.addEventListener('click', (e) => {
      if (this.justDropped()) { e.stopPropagation(); e.preventDefault(); }
    }, true);
  }

  justDropped() { return Date.now() - this.dropTime < 400; }

  down(e) {
    if (e.button !== 0 || this.s) return;
    const bullet = e.target.closest('#outline .bullet');
    const doc = !bullet && e.target.closest('#docs .entry');
    if (!bullet && !doc) return;
    if (doc && e.target.closest('button')) return;
    if (bullet && !bullet.closest('.item').dataset.item) return; // placeholder line
    this.s = {
      kind: bullet ? 'item' : 'doc',
      id: bullet ? bullet.closest('.item').dataset.item : doc.dataset.doc,
      src: bullet ? bullet.closest('.item') : doc,
      pid: e.pointerId,
      touch: e.pointerType !== 'mouse',
      x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY,
      active: false,
    };
    if (this.s.touch) this.s.timer = setTimeout(() => this.start(), LONG_PRESS);
    else e.preventDefault(); // no text selection while dragging with a mouse
  }

  move(e) {
    const s = this.s;
    if (!s || e.pointerId !== s.pid) return;
    s.x = e.clientX;
    s.y = e.clientY;
    if (!s.active) {
      const dist = Math.hypot(s.x - s.x0, s.y - s.y0);
      if (s.touch) { if (dist > 10) this.reset(); return; } // it's a scroll
      if (dist < 5) return;
      this.start();
    }
    e.preventDefault();
    this.update();
  }

  up(e) {
    const s = this.s;
    if (!s || e.pointerId !== s.pid) return;
    if (!s.active) return this.reset();
    const t = this.target;
    this.end();
    this.dropTime = Date.now();
    if (t) this.ui.drop(s.id, t.id, t.where);
  }

  cancel() {
    if (this.s && this.s.active) {
      this.end();
      this.dropTime = Date.now();
    } else {
      this.reset();
    }
  }

  start() {
    const s = this.s;
    if (!s) return;
    clearTimeout(s.timer);
    s.active = true;
    if (s.touch && navigator.vibrate) navigator.vibrate(15);
    if (s.kind === 'doc') {
      const n = this.ui.o.get(s.id);
      this.ghost = document.createElement('div');
      this.ghost.className = 'drag-ghost';
      this.ghost.textContent = (n && n.t) ? (n.t.length > 50 ? n.t.slice(0, 50) + '…' : n.t) : 'Untitled';
      document.body.append(this.ghost);
    } else {
      this.snapshot();
    }
    document.body.classList.add('dragging');
    s.src.classList.add('drag-src');
    this.update();
    const scroll = () => {
      if (!this.s || !this.s.active) return;
      const y = this.s.y;
      const dy = y < EDGE ? -(EDGE - y) / 4 : y > innerHeight - EDGE ? (y - innerHeight + EDGE) / 4 : 0;
      if (dy && !this.overSidebar) {
        window.scrollBy(0, dy);
        this.update();
      }
      this.raf = requestAnimationFrame(scroll);
    };
    this.raf = requestAnimationFrame(scroll);
  }

  end() {
    cancelAnimationFrame(this.raf);
    if (this.ghost) this.ghost.remove();
    this.ghost = null;
    document.body.classList.remove('dragging');
    if (this.s) this.s.src.classList.remove('drag-src');
    this.clearMarks();
    this.clearPreview();
    this.lines = null;
    this.reset();
  }

  reset() {
    if (this.s) clearTimeout(this.s.timer);
    this.s = null;
    this.target = null;
  }

  clearMarks() {
    this.line.hidden = true;
    for (const el of document.querySelectorAll('.drop-into')) el.classList.remove('drop-into');
  }

  showLine(top, left, right) {
    this.line.hidden = false;
    this.line.style.top = `${top - 1}px`;
    this.line.style.left = `${left}px`;
    this.line.style.width = `${Math.max(right - left, 40)}px`;
  }

  // Work out the drop target under the pointer and show where it would land.
  update() {
    const s = this.s;
    if (this.ghost) this.ghost.style.transform = `translate(${s.x + 14}px, ${s.y + 10}px)`;
    this.clearMarks();
    this.target = null;
    const el = document.elementFromPoint(s.x, s.y);
    this.overSidebar = !!(el && el.closest('#sidebar'));
    if (!el || this.overSidebar) this.clearPreview();
    if (!el) return;

    // Sidebar documents and folders
    const docEl = el.closest('#docs .entry');
    if (docEl) {
      const id = docEl.dataset.doc;
      if (id === s.id || this.ui.o.isAncestor(s.id, id)) return; // into itself
      const isFolder = !!this.ui.o.get(id).f;
      const r = docEl.getBoundingClientRect();
      const f = (s.y - r.top) / r.height;
      let where;
      if (s.kind === 'doc' && !isFolder) where = f < 0.5 ? 'before' : 'after';
      else where = f < 0.25 ? 'before' : f > 0.75 ? 'after' : 'into';
      if (where === 'into') {
        docEl.classList.add('drop-into');
      } else {
        const indent = parseFloat(getComputedStyle(docEl).paddingLeft) || 8;
        this.showLine(where === 'before' ? r.top : r.bottom, r.left + indent, r.right - 8);
      }
      this.target = { id, where };
      return;
    }
    if (s.kind === 'doc' || this.overSidebar) return; // documents and folders stay in the sidebar

    const t = this.itemTarget();
    this.target = t && !this.isCurrentPlace(t) ? t : null;
    this.showPreview(this.target);
  }

  // Would this drop leave the line where it already is? (Just above the line
  // below it, just below the line above it, or first under its own parent.)
  isCurrentPlace(t) {
    const src = this.s.src;
    const prev = src.previousElementSibling;
    const next = this.nextItem(src);
    if (t.where === 'before') return next?.dataset.item === t.id;
    if (t.where === 'after') return prev?.dataset.item === t.id;
    if (t.where === 'into') return false; // into a collapsed line: never its own place
    const parent = src.parentElement.closest('.item')?.dataset.item ?? this.ui.zoom;
    return !prev && parent === t.id;
  }

  // Where the outline's lines are, in page coordinates. Tables count as one
  // line, cells included (they aren't drop targets).
  snapshot() {
    const main = $('#outline');
    this.clearPreview();
    const s = this.s;
    s.src = main.querySelector(`.item[data-item="${s.id}"]`) || s.src;
    s.src.classList.add('drag-src');
    const items = [...main.querySelectorAll('.list .item[data-item]')]
      .filter((el) => el.dataset.item && !el.closest('table'));
    const top = scrollY;
    this.lines = items.map((item) => {
      const row = item.querySelector(':scope > .row');
      const isTable = item.classList.contains('table-item');
      const r = (isTable ? item : row).getBoundingClientRect();
      return {
        item, row, id: item.dataset.item,
        top: r.top + top,
        bottom: r.bottom + top,
        textLeft: row.querySelector('.text').getBoundingClientRect().left,
        expanded: !!item.querySelector(':scope > .children'),
        collapsed: !item.querySelector(':scope > .children') && this.ui.o.hasChildren(item.dataset.item),
        isTable,
      };
    });
    this.byItem = new Map(this.lines.map((l) => [l.item, l]));
  }

  itemTarget() {
    const s = this.s;
    // A sync redrew the outline under us: measure again.
    if (!this.lines || !this.lines.length || !this.lines[0].item.isConnected) this.snapshot();
    const lines = this.lines;
    if (!lines.length) return null;
    const y = s.y + scrollY;
    const allowed = (id) => id !== s.id && !this.ui.o.isAncestor(s.id, id);

    // Above the first line: the first item. Below them all is handled like the
    // space under the last line (the level comes from the pointer's x).
    if (y < lines[0].top) return $('#outline .title') ? { id: this.ui.zoom, where: 'child' } : null;

    // The last line starting above the pointer (a table's cells belong to it).
    let lo = 0;
    for (let hi = lines.length - 1; lo < hi;) {
      const mid = (lo + hi + 1) >> 1;
      if (lines[mid].top <= y) lo = mid;
      else hi = mid - 1;
    }
    // Over most of a collapsed line (all but its top edge, which means the gap
    // above it): into it, first inside, or last when far right.
    const at = lines[lo];
    if (at.collapsed && allowed(at.id) && y <= at.bottom && y > at.top + (at.bottom - at.top) * 0.35) {
      return { id: at.id, where: s.x > at.textLeft + END_SHIFT ? 'into' : 'top' };
    }
    // Otherwise the nearest gap. Over the dragged line itself: its own spot.
    let slot = lo;
    let own = false;
    if (!allowed(lines[lo].id)) {
      own = true;
      slot = lines.findIndex((l) => l.id === s.id);
      const out = this.outdentTarget(lines[slot]);
      if (out) return out;
    } else if (y > (at.collapsed ? at.bottom : (at.top + at.bottom) / 2)) slot = lo + 1;
    return this.slotTarget(slot, allowed, own);
  }

  // Still on its own line but moved left of where it was grabbed: one level out
  // per indent (a bullet starts left of the text, so measure from the grab).
  outdentTarget(line) {
    const s = this.s;
    let levels = Math.ceil((s.x0 - 14 - s.x) / INDENT);
    let at = line;
    for (; levels > 0; levels--) {
      const up = this.byItem.get(at.item.parentElement.closest('.item'));
      if (!up) break;
      at = up;
    }
    return at === line ? null : { id: at.id, where: 'after' };
  }

  // The drop for a spot just above lines[i] (or at the very end), at the level
  // the pointer's x asks for.
  slotTarget(i, allowed, own = false) {
    const s = this.s;
    const next = this.lines[i], prev = this.lines[i - 1];
    if (!prev) return next && allowed(next.id) ? { id: next.id, where: 'before' } : null;
    if (!allowed(prev.id)) return null; // just below the dragged line: same place
    // First under an expanded line: only one level is possible.
    if (next && next.item.parentElement.closest('.item') === prev.item) {
      return allowed(next.id) ? { id: next.id, where: 'before' } : null;
    }
    if (!prev.isTable && s.x > prev.textLeft + 40) {
      // Into a collapsed line, which stays closed: first inside, or last
      // inside when pointing well to the right.
      if (prev.collapsed) return { id: prev.id, where: s.x > prev.textLeft + END_SHIFT ? 'into' : 'top' };
      return { id: prev.id, where: 'child' };
    }
    if (own) return null; // outdenting from its own spot is outdentTarget's
    // Left of a group's last line: climb out to the level the pointer is at
    // (halfway between two levels' bullets, so on a bullet means its level).
    let at = prev;
    while (s.x < at.textLeft - INDENT && !this.nextItem(at.item)) {
      const up = this.byItem.get(at.item.parentElement.closest('.item'));
      if (!up) break;
      at = up;
    }
    return { id: at.id, where: 'after' };
  }

  // The sibling below an item, ignoring the one being dragged.
  nextItem(item) {
    let next = item.nextElementSibling;
    if (next === this.s.src) next = next.nextElementSibling;
    return next;
  }

  // Show where the drop would go: a line in the gap, or a lit-up collapsed line.
  showPreview(t) {
    if (t && t.where !== 'top' && t.where !== 'into') {
      this.clearPreview();
      return this.showGap(t);
    }
    const key = t ? `${t.id}|${t.where}` : '';
    if (key === this.previewKey && (!t || this.preview?.isConnected)) return;
    this.clearPreview();
    if (!t) return;
    // Into a collapsed line: that line lights up, with a tag on its left
    // saying which end it goes to.
    const item = $(`#outline .item[data-item="${t.id}"]`);
    if (!item) return;
    const tag = document.createElement('span');
    tag.className = 'drop-place';
    tag.textContent = t.where === 'top' ? 'first' : 'last';
    item.querySelector(':scope > .row').append(tag);
    item.classList.add('drop-target');
    // No room left of the line (narrow screen): over its start instead.
    if (tag.getBoundingClientRect().left < 2) tag.classList.add('inside');
    this.dropTarget = item;
    this.preview = tag;
    this.previewKey = key;
  }

  // The blue line for a drop before / after a line or as its first child. It
  // starts at the bullet the dropped line would have.
  showGap({ id, where }) {
    const first = id === this.ui.zoom; // top of the page = above the first line
    const line = first ? this.lines[0] : this.lines.find((l) => l.id === id);
    if (!line) return;
    const above = first || where === 'before';
    const row = line.row.getBoundingClientRect();
    const bullet = line.row.querySelector('.bullet').getBoundingClientRect();
    const y = above ? row.top : line.item.getBoundingClientRect().bottom;
    this.showLine(y, bullet.left + (!first && where === 'child' ? INDENT : 0), row.right);
  }

  clearPreview() {
    this.preview?.remove();
    this.dropTarget?.classList.remove('drop-target');
    this.dropTarget = null;
    this.preview = null;
    this.previewKey = '';
  }
}
