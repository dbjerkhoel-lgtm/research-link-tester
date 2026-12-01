// DOM-backed visible text only. No HTML source, accessibility-only labels or OCR.
// Keep this function self-contained: Playwright serializes it into each frame.
function inspectFrame(probeElement = null) {
  const MAX_TEXT = 80000;
  const MAX_NODES = 50000;
  const skipped = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'HEAD', 'TITLE', 'DESC']);
  const chunks = [];
  const headings = [];
  const headingParts = new Map();
  const limitations = new Set();
  const stats = { canvas: 0, images: 0, brokenImages: 0 };
  const styleCache = new WeakMap();
  let nodes = 0;
  let characters = 0;
  let truncated = false;
  let previousBlock = null;
  const documentWidth = Math.max(document.documentElement.clientWidth, innerWidth);
  const documentHeight = Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight || 0, innerHeight);
  const clean = value => value.replace(/\s+/gu, ' ').trim();
  const style = element => {
    let found = styleCache.get(element);
    if (!found) { found = getComputedStyle(element); styleCache.set(element, found); }
    return found;
  };
  const parent = element => element.assignedSlot || element.parentElement || element.getRootNode()?.host || null;
  const contains = (ancestor, element) => {
    for (let current = element; current; current = parent(current)) if (current === ancestor) return true;
    return false;
  };
  const viewportSamples = [[0.5, 0.5], [0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]];
  const topAt = (x, y) => document.elementsFromPoint(x, y)[0];
  const geometricLayers = [];
  const stackCache = new WeakMap();
  function stackingPath(element) {
    if (stackCache.has(element)) return stackCache.get(element);
    const path = [];
    for (let current = element; current && current !== document.documentElement; current = parent(current)) {
      const css = style(current);
      if ((css.position !== 'static' && css.zIndex !== 'auto') || ['fixed', 'sticky'].includes(css.position) ||
          css.transform !== 'none' || css.filter !== 'none' || Number(css.opacity) < 1 || css.isolation === 'isolate') {
        path.unshift({ element: current, z: Number.parseInt(css.zIndex, 10) || 0 });
      }
    }
    stackCache.set(element, path);
    return path;
  }
  function paintedAbove(layer, element) {
    const a = stackingPath(layer), b = stackingPath(element);
    let index = 0;
    while (index < a.length && index < b.length && a[index].element === b[index].element) index++;
    if (index < a.length && index < b.length && a[index].z !== b[index].z) return a[index].z > b[index].z;
    if (index < a.length && index === b.length && a[index].z !== 0) return a[index].z > 0;
    if (index < b.length && index === a.length && b[index].z !== 0) return b[index].z < 0;
    // A nonnegative positioned stacking layer paints over ordinary in-flow text.
    if (index < a.length && index === b.length) return true;
    if (index < b.length && index === a.length) return false;
    const order = (a[index]?.element || layer).compareDocumentPosition(b[index]?.element || element);
    if (order & Node.DOCUMENT_POSITION_DISCONNECTED) return null;
    return Boolean(order & Node.DOCUMENT_POSITION_PRECEDING);
  }
  // Hit-testing deliberately ignores pointer-events:none. A bounded geometry
  // pass finds painted positioned layers without changing the target page CSS.
  const scan = document.body ? [document.body] : [];
  let scanned = 0;
  while (scan.length && scanned++ < MAX_NODES) {
    const element = scan.pop();
    if (skipped.has(element.tagName.toUpperCase()) || hidden(element, true)) continue;
    const css = style(element), box = element.getBoundingClientRect();
    const painted = css.backgroundImage !== 'none' ||
      (css.backgroundColor !== 'transparent' && !/^rgba\([^)]*,\s*0(?:\.0+)?\s*\)$/.test(css.backgroundColor)) ||
      ['IMG', 'CANVAS', 'VIDEO', 'IFRAME'].includes(element.tagName);
    if (css.pointerEvents === 'none' && ['fixed', 'absolute', 'sticky'].includes(css.position) &&
        painted && !hidden(element) && box.width > 1 && box.height > 1 && !(Number.parseInt(css.zIndex, 10) < 0)) {
      if (geometricLayers.length < 128) geometricLayers.push({ element, box, fixed: css.position === 'fixed' });
      else limitations.add('Too many pointer-transparent painted layers to inspect completely; overlapping content needs a human look.');
    }
    const root = element.shadowRoot || element;
    const assigned = element.tagName === 'SLOT' ? element.assignedElements({ flatten: true }) : [];
    for (const child of assigned.length ? assigned : root.children) scan.push(child);
  }
  if (scan.length) limitations.add('The bounded overlay scan reached its node limit; complex overlapping content needs a human look.');
  let fullScreenLayer = null;
  // Restrict a full-screen modal/backdrop to its own subtree, including text
  // below the viewport that would otherwise appear in the DOM inventory.
  for (let current = topAt(innerWidth / 2, innerHeight / 2); current; current = parent(current)) {
    const css = style(current), box = current.getBoundingClientRect();
    const modal = current.tagName === 'DIALOG' || current.getAttribute('aria-modal') === 'true';
    const hasPaint = css.backgroundColor !== 'transparent' && !/^rgba\([^)]*,\s*0(?:\.0+)?\s*\)$/.test(css.backgroundColor);
    if ((css.position === 'fixed' || modal) && Number(css.opacity) > 0 &&
        (hasPaint || css.backgroundImage !== 'none' || modal) && box.left <= 1 && box.top <= 1 &&
        box.right >= innerWidth - 1 && box.bottom >= innerHeight - 1 &&
        viewportSamples.every(([x, y]) => contains(current, topAt(innerWidth * x, innerHeight * y)))) {
      fullScreenLayer = current;
      limitations.add('A full-screen positioned layer obscures the underlying page; only text in that layer is reported.');
      break;
    }
  }

  function occluded(rect, element) {
    if (fullScreenLayer && !contains(fullScreenLayer, element)) return true;
    for (const layer of geometricLayers) {
      if (contains(layer.element, element)) continue;
      const fullScreen = layer.fixed && layer.box.left <= 1 && layer.box.top <= 1 &&
        layer.box.right >= innerWidth - 1 && layer.box.bottom >= innerHeight - 1;
      const overlaps = layer.box.right > rect.left && layer.box.left < rect.right &&
        layer.box.bottom > rect.top && layer.box.top < rect.bottom;
      if (!fullScreen && !overlaps) continue;
      const above = paintedAbove(layer.element, element);
      if (above === false) continue;
      limitations.add(above === null
        ? 'A pointer-transparent painted layer has uncertain stacking order; potentially covered text was omitted for human review.'
        : 'Text covered by a painted pointer-events:none layer was omitted; inspect the screenshots for overlapping content.');
      return true;
    }
    const left = Math.max(rect.left, 0), right = Math.min(rect.right, innerWidth);
    const top = Math.max(rect.top, 0), bottom = Math.min(rect.bottom, innerHeight);
    if (right <= left || bottom <= top) return false;
    const y = (top + bottom) / 2;
    for (const ratio of [0.2, 0.5, 0.8]) {
      const hit = topAt(left + (right - left) * ratio, y);
      if (!hit || hit === element || contains(hit, element)) continue;
      for (let current = hit; current; current = parent(current)) {
        if (contains(current, element)) break;
        const css = style(current);
        if (Number(css.opacity) === 0 || css.visibility !== 'visible') continue;
        if (['fixed', 'absolute', 'sticky'].includes(css.position) && !(Number.parseInt(css.zIndex, 10) < 0)) {
          limitations.add('Text covered by an unrelated positioned layer was omitted; inspect overlapping content in the screenshots.');
          return true;
        }
      }
    }
    return false;
  }

  function hidden(element, traversing = false) {
    const ownStyle = style(element);
    if (!traversing && (ownStyle.visibility === 'hidden' || ownStyle.visibility === 'collapse')) return true;
    for (let current = element; current; current = parent(current)) {
      const css = style(current);
      if (skipped.has(current.tagName.toUpperCase()) || css.display === 'none' ||
          Number(css.opacity) === 0 || css.contentVisibility === 'hidden') return true;
      // Browser-provided visibility also understands skipped content-visibility:auto.
      if (current === element && css.display !== 'contents' && current.checkVisibility && !current.checkVisibility({ opacityProperty: true,
        visibilityProperty: !traversing, contentVisibilityAuto: true })) {
        if (css.contentVisibility === 'auto') limitations.add('Deferred content-visibility:auto text that the browser has not painted is omitted.');
        return true;
      }
      if (css.clipPath && css.clipPath !== 'none') {
        limitations.add('Text inside CSS clip-path shapes is omitted because its exact visible boundary cannot be established.');
        return true;
      }
      if (css.clip && css.clip !== 'auto') {
        limitations.add('Text inside legacy CSS clip regions is omitted.');
        return true;
      }
      if (css.filter && /opacity\(0(?:%|\s*)\)/i.test(css.filter)) return true;
    }
    return false;
  }

  // A page screenshot includes vertical document content, but not text clipped
  // inside unscrolled nested containers or positioned beyond the horizontal edge.
  function intersection(rect, element) {
    if (!rect.width || !rect.height) return null;
    let left = Math.max(rect.left, 0);
    let right = Math.min(rect.right, documentWidth);
    let top = Math.max(rect.top, -scrollY);
    let bottom = Math.min(rect.bottom, documentHeight - scrollY);
    for (let current = element; current; current = parent(current)) {
      if (current === document.documentElement || current === document.body) continue;
      const css = style(current);
      if (/hidden|clip|scroll|auto/.test(css.overflowX) || /hidden|clip|scroll|auto/.test(css.overflowY)) {
        const box = current.getBoundingClientRect();
        const clipLeft = box.left + current.clientLeft;
        const clipTop = box.top + current.clientTop;
        if (/hidden|clip|scroll|auto/.test(css.overflowX)) {
          left = Math.max(left, clipLeft);
          right = Math.min(right, clipLeft + current.clientWidth);
        }
        if (/hidden|clip|scroll|auto/.test(css.overflowY)) {
          top = Math.max(top, clipTop);
          bottom = Math.min(bottom, clipTop + current.clientHeight);
        }
      }
    }
    return right - left > 0.2 && bottom - top > 0.2 ? { left, right, top, bottom } : null;
  }

  function visibleElement(element) {
    return !hidden(element) && [...element.getClientRects()].some(rect => intersection(rect, element) && !occluded(rect, element));
  }

  if (probeElement instanceof Element) return visibleElement(probeElement);

  function blockFor(element) {
    for (let current = element; current; current = parent(current)) {
      if (!/^(inline|contents|ruby)/.test(style(current).display)) return current;
    }
    return element;
  }

  function append(value, element) {
    value = clean(value);
    if (!value) return;
    const remaining = MAX_TEXT - characters;
    if (remaining <= 0) { truncated = true; return; }
    if (value.length > remaining) { value = value.slice(0, remaining); truncated = true; }
    const block = blockFor(element);
    const separator = chunks.length ? (block === previousBlock ? ' ' : '\n') : '';
    chunks.push(separator + value);
    previousBlock = block;
    characters += value.length + separator.length;
    for (let current = element; current; current = parent(current)) {
      if (/^H[123]$/.test(current.tagName)) {
        if (!headingParts.has(current) && headingParts.size >= 20) break;
        if (!headingParts.has(current)) headingParts.set(current, []);
        headingParts.get(current).push(value);
        break;
      }
    }
  }

  function textNode(node) {
    const element = node.assignedSlot || node.parentElement || node.getRootNode()?.host;
    if (!element || !node.nodeValue?.trim() || hidden(element)) return '';
    const css = style(element);
    if ((css.color === 'transparent' || /rgba\([^)]*,\s*0\s*\)$/.test(css.color)) &&
        css.textShadow === 'none' && css.webkitBackgroundClip !== 'text') return '';
    if (Number.parseFloat(css.fontSize) === 0) return '';
    const range = document.createRange();
    range.selectNodeContents(node);
    const rects = [...range.getClientRects()];
    if (rects.some(rect => occluded(rect, element))) return '';
    const visible = rects.map(rect => ({ rect, clipped: intersection(rect, element) }));
    if (!visible.some(item => item.clipped)) return '';
    const allVisible = visible.every(({ rect, clipped }) => clipped &&
      clipped.right - clipped.left >= rect.width - 0.5 &&
      clipped.bottom - clipped.top >= rect.height - 0.5);
    if (allVisible) return node.nodeValue;
    if (node.nodeValue.length > 4000) {
      limitations.add('A long, partially clipped text node was omitted rather than include hidden text.');
      return '';
    }
    // A multi-line range may straddle an overflow boundary. Inspect individual
    // glyph ranges so hidden lines never leak through a partially visible parent.
    let result = '';
    for (let offset = 0; offset < node.nodeValue.length;) {
      const glyph = String.fromCodePoint(node.nodeValue.codePointAt(offset));
      range.setStart(node, offset);
      range.setEnd(node, offset + glyph.length);
      if ([...range.getClientRects()].some(rect => intersection(rect, element))) result += glyph;
      offset += glyph.length;
    }
    return result;
  }

  function generated(element, pseudo) {
    if (!visibleElement(element)) return;
    const css = getComputedStyle(element, pseudo);
    if (css.display === 'none' || css.visibility === 'hidden' || Number(css.opacity) === 0) return;
    const value = css.content;
    if (!value || value === 'normal' || value === 'none' || value === '""') return;
    // Pseudo-elements have no inspectable DOM range. Their host's rectangle is
    // not proof that generated text itself is visible (it may be offscreen).
    limitations.add('CSS generated content is shown in screenshots but omitted from extracted text because its exact visible position cannot be verified.');
  }

  function visit(root) {
    const assigned = root.tagName === 'SLOT' ? root.assignedNodes({ flatten: true }) : [];
    for (const child of assigned.length ? assigned : root.childNodes) {
      if (++nodes > MAX_NODES || characters >= MAX_TEXT) { truncated = true; return; }
      if (child.nodeType === Node.TEXT_NODE) {
        append(textNode(child), child.assignedSlot || child.parentElement || root.host || document.body);
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE || skipped.has(child.tagName.toUpperCase()) || hidden(child, true)) continue;
      if (child.tagName === 'BR') { if (chunks.length) chunks.push('\n'); previousBlock = null; continue; }
      generated(child, '::before');
      const isVisible = visibleElement(child);
      if (isVisible) {
        const css = style(child), box = child.getBoundingClientRect();
        if ((css.position === 'fixed' || css.position === 'sticky' ||
            (css.position === 'absolute' && Number.parseInt(css.zIndex, 10) > 0)) &&
            box.width * box.height > innerWidth * innerHeight * 0.25) {
          limitations.add('A large positioned layer may obscure other page text; compare the screenshots before relying on the text inventory.');
        }
        if (child.tagName.toLowerCase() === 'svg' && box.width * box.height > 20000) {
          limitations.add('A large SVG graphic may contain lettering drawn as shapes; inspect its screenshot because those shapes are not extracted as text.');
        }
        if (child.tagName === 'CANVAS') stats.canvas++;
        if (child.tagName === 'IMG') {
          stats.images++;
          if (child.complete && !child.naturalWidth) stats.brokenImages++;
        }
        if (/^(INPUT|TEXTAREA|SELECT)$/.test(child.tagName)) {
          if (child.tagName === 'SELECT') append([...child.selectedOptions].map(option => option.text).join(' '), child);
          else if (!['password', 'hidden', 'checkbox', 'radio', 'file', 'color', 'range'].includes(child.type)) {
            append(child.value || child.placeholder || '', child);
          }
        }
      }
      // Textarea and select DOM children repeat the rendered control value.
      if (!['TEXTAREA', 'SELECT', 'IFRAME'].includes(child.tagName)) visit(child.shadowRoot || child);
      generated(child, '::after');
    }
  }
  if (document.body) visit(document.body);
  // Reuse the bounded visible-node traversal instead of another unbounded scan.
  for (const parts of headingParts.values()) headings.push(clean(parts.join(' ')));
  if (stats.canvas) limitations.add('Canvas content is visible in the screenshots; text painted inside it is not extracted.');
  if (stats.images) limitations.add('Text baked into images is visible in screenshots but is not extracted; no OCR is performed.');
  if (truncated) limitations.add('Visible text extraction reached its 80,000-character or 50,000-node limit; this is not a complete text inventory.');
  return { text: chunks.join('').trim(), headings, stats, limitations: [...limitations], truncated, reviewRequired: limitations.size > 0 };
}

export async function extractVisible(page) {
  const result = await page.mainFrame().evaluate(inspectFrame);
  const frames = page.frames();
  if (frames.length > 26) result.limitations.push('Only the first 25 embedded frames were inspected; further embedded content needs a human look.');
  for (const frame of frames.slice(0, 26)) {
    if (frame === page.mainFrame()) continue;
    try {
      let isVisible = true;
      for (let ancestor = frame; ancestor && ancestor !== page.mainFrame(); ancestor = ancestor.parentFrame()) {
        const element = await ancestor.frameElement();
        const ancestorVisible = await element.evaluate(inspectFrame);
        await element.dispose();
        if (!ancestorVisible) { isVisible = false; break; }
      }
      if (!isVisible) continue;
      const contents = await frame.evaluate(inspectFrame);
      const separator = result.text ? '\n' : '';
      const remaining = Math.max(0, 80000 - result.text.length - separator.length);
      if (contents.text && remaining) result.text += `${separator}${contents.text.slice(0, remaining)}`;
      if (contents.text.length > remaining || contents.truncated) result.truncated = true;
      result.headings.push(...contents.headings.slice(0, Math.max(0, 20 - result.headings.length)));
      for (const key of Object.keys(result.stats)) result.stats[key] += contents.stats[key];
      result.limitations.push(...contents.limitations);
    } catch {
      result.limitations.push('A visible embedded frame could not be inspected; inspect its screenshot content manually.');
    }
  }
  result.text = result.text.slice(0, 80000);
  if (result.truncated) result.limitations.push('Combined page and embedded-frame text reached the extraction limit; the visible text inventory is incomplete.');
  result.limitations = [...new Set(result.limitations)];
  result.reviewRequired = result.limitations.length > 0;
  return result;
}
