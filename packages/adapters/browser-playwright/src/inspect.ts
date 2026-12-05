// SPDX-License-Identifier: MPL-2.0
import type { BrowserElementInfo, BrowserInspectOptions } from '@otheater/core';
import type { Page } from 'playwright-core';

/** How long the page has to answer which element is at a point, in milliseconds. [proposta] */
export const INSPECT_TIMEOUT_MS = 3000;

/** What the in-page function returns: the daemon cuts and checks it again, the page is not trusted. */
export type PageElement = BrowserElementInfo;

/**
 * Describes the element at a point of the viewport, IN THE PAGE (Phase 12, P16 part 2). It is
 * serialized and run by `page.evaluate`, so it uses nothing from outside: every helper is inside, and
 * it only reads (it never clicks, focuses or scrolls). It never returns the value of a field:
 * the `value` attributes are taken out of a copy of the element before its HTML and text are read,
 * and a password field (or a one-time code or a card number) is `sensitive` with no text and no HTML.
 *
 * - The selector is the most stable that finds ONLY this element: `role=<role>[name="<name>"]`, then
 *   `[data-testid="..."]`, then a CSS path (`#id`, or `tag:nth-of-type(n)` up to a unique id).
 * - A same-origin iframe is entered; a cross-origin one is the element itself.
 * - Returns `null` when nothing is at the point.
 *
 * [N] It runs in the main world of the page, so a hostile page can lie to it (override
 * `elementFromPoint`); the daemon treats the answer as untrusted data for that reason.
 */
export function describeElementInPage(input: {
  readonly point?: { readonly x: number; readonly y: number };
  /** The element itself (a pick made in the browser, P17b); `point` is then ignored. */
  readonly element?: Element;
  readonly limits: { readonly maxText: number; readonly maxHtml: number };
}): PageElement | null {
  const { point, limits } = input;
  const squash = (text: string | null | undefined, max: number): string =>
    (text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

  let doc: Document = document;
  let offsetX = 0;
  let offsetY = 0;
  let found: Element | null = null;
  const innerOf = (frame: Element): Document | null => {
    try {
      return (frame as HTMLIFrameElement).contentDocument;
    } catch {
      return null;
    }
  };
  if (input.element !== undefined) {
    // The browser already knows the element: only where it sits in the page is left to find, through
    // the same-origin frames that hold it.
    found = input.element;
    doc = found.ownerDocument;
    let win: Window | null = doc.defaultView;
    for (let depth = 0; depth < 5 && win !== null && win !== win.parent; depth += 1) {
      let frame: Element | null;
      try {
        frame = win.frameElement;
      } catch {
        frame = null;
      }
      if (frame === null) break;
      const frameBox = frame.getBoundingClientRect();
      offsetX += frameBox.left + frame.clientLeft;
      offsetY += frameBox.top + frame.clientTop;
      win = frame.ownerDocument.defaultView;
    }
  } else if (point !== undefined) {
    found = doc.elementFromPoint(point.x, point.y);
    for (let depth = 0; depth < 5 && found !== null && found.tagName === 'IFRAME'; depth += 1) {
      const inner = innerOf(found);
      if (inner === null) break;
      const frameBox = found.getBoundingClientRect();
      const nextX = offsetX + frameBox.left + found.clientLeft;
      const nextY = offsetY + frameBox.top + found.clientTop;
      const inside = inner.elementFromPoint(point.x - nextX, point.y - nextY);
      if (inside === null) break;
      offsetX = nextX;
      offsetY = nextY;
      doc = inner;
      found = inside;
    }
  }
  if (found === null) return null;
  const el: Element = found;
  const tag = el.tagName.toLowerCase();

  const typeOf = (e: Element): string => (e.getAttribute('type') ?? '').toLowerCase();
  const isSecret = (e: Element): boolean => {
    const tagName = e.tagName.toLowerCase();
    if (tagName !== 'input' && tagName !== 'textarea') return false;
    const autocomplete = (e.getAttribute('autocomplete') ?? '').toLowerCase();
    return (
      typeOf(e) === 'password' ||
      autocomplete.includes('password') ||
      autocomplete.includes('one-time-code') ||
      autocomplete.startsWith('cc-')
    );
  };

  const roleOf = (e: Element): string | undefined => {
    const explicit = squash(e.getAttribute('role'), 64).split(' ')[0];
    if (explicit !== undefined && explicit !== '') return explicit;
    const tagName = e.tagName.toLowerCase();
    if (tagName === 'a') return e.hasAttribute('href') ? 'link' : undefined;
    if (tagName === 'button') return 'button';
    if (tagName === 'select') return 'combobox';
    if (tagName === 'textarea') return 'textbox';
    if (tagName === 'img') return 'img';
    if (/^h[1-6]$/.test(tagName)) return 'heading';
    if (tagName === 'nav') return 'navigation';
    if (tagName === 'main') return 'main';
    if (tagName === 'ul' || tagName === 'ol') return 'list';
    if (tagName === 'li') return 'listitem';
    if (tagName === 'table') return 'table';
    if (tagName === 'dialog') return 'dialog';
    if (tagName === 'input') {
      const type = typeOf(e);
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      if (type === 'range') return 'slider';
      if (type === 'search') return 'searchbox';
      if (type === 'button' || type === 'submit' || type === 'reset' || type === 'image') {
        return 'button';
      }
      if (type === 'hidden') return undefined;
      return 'textbox';
    }
    return undefined;
  };

  const nameOf = (e: Element): string => {
    const aria = squash(e.getAttribute('aria-label'), 200);
    if (aria !== '') return aria;
    const by = e.getAttribute('aria-labelledby');
    if (by !== null) {
      const joined = by
        .split(/\s+/)
        .map((id) => squash(e.ownerDocument.getElementById(id)?.textContent, 200))
        .filter((part) => part !== '')
        .join(' ');
      if (joined !== '') return joined.slice(0, 200);
    }
    const tagName = e.tagName.toLowerCase();
    if (tagName === 'input' || tagName === 'textarea' || tagName === 'select') {
      const labels = (e as HTMLInputElement).labels;
      const label = labels === null ? '' : squash(labels[0]?.textContent, 200);
      if (label !== '') return label;
      const type = typeOf(e);
      if ((type === 'submit' || type === 'button' || type === 'reset') && !isSecret(e)) {
        const value = squash(e.getAttribute('value'), 200);
        if (value !== '') return value;
      }
      const placeholder = squash(e.getAttribute('placeholder'), 200);
      if (placeholder !== '') return placeholder;
      return squash(e.getAttribute('title'), 200);
    }
    if (tagName === 'img') {
      const alt = squash(e.getAttribute('alt'), 200);
      if (alt !== '') return alt;
    }
    const own = squash(e.textContent, 200);
    if (own !== '') return own;
    return squash(e.getAttribute('title'), 200);
  };

  const quote = (text: string): string => `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const escapeCss = (text: string): string =>
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(text)
      : text.replace(/[^A-Za-z0-9_-]/g, (char) => `\\${char}`);

  const role = roleOf(el);
  const name = role === undefined || isSecret(el) ? '' : nameOf(el);

  let selector = '';
  let selectorKind: 'role' | 'testid' | 'css' = 'css';

  if (role !== undefined && name !== '' && name.length <= 80) {
    let same = 0;
    const candidates = doc.querySelectorAll(el.tagName);
    for (let index = 0; index < candidates.length && index < 400; index += 1) {
      const other = candidates[index];
      if (other !== undefined && roleOf(other) === role && nameOf(other) === name) same += 1;
    }
    if (same === 1) {
      selector = `role=${role}[name=${quote(name)}]`;
      selectorKind = 'role';
    }
  }
  if (selector === '') {
    const testId = el.getAttribute('data-testid');
    if (testId !== null && testId !== '' && testId.length <= 120) {
      const css = `[data-testid=${quote(testId)}]`;
      try {
        if (doc.querySelectorAll(css).length === 1) {
          selector = css;
          selectorKind = 'testid';
        }
      } catch {
        selector = '';
      }
    }
  }
  if (selector === '') {
    const parts: string[] = [];
    let at: Element = el;
    for (let depth = 0; depth < 8; depth += 1) {
      const here = at;
      const atTag = here.tagName.toLowerCase();
      const id = here.id;
      if (id !== '' && doc.querySelectorAll(`#${escapeCss(id)}`).length === 1) {
        parts.unshift(`${atTag}#${escapeCss(id)}`);
        break;
      }
      const parent: Element | null = here.parentElement;
      if (parent === null || atTag === 'html') {
        parts.unshift(atTag);
        break;
      }
      const siblings = Array.from(parent.children).filter(
        (child) => child.tagName === here.tagName,
      );
      parts.unshift(
        siblings.length > 1 ? `${atTag}:nth-of-type(${String(siblings.indexOf(here) + 1)})` : atTag,
      );
      at = parent;
    }
    selector = parts.join(' > ');
  }
  selector = selector.slice(0, 1000);

  const box = el.getBoundingClientRect();
  const placed = {
    x: Math.round((box.left + offsetX) * 10) / 10,
    y: Math.round((box.top + offsetY) * 10) / 10,
    width: Math.round(box.width * 10) / 10,
    height: Math.round(box.height * 10) / 10,
  };

  const sensitive = isSecret(el);
  let text = '';
  let html = '';
  if (!sensitive) {
    // Read a copy: the values of the fields (typed or prefilled) and the scripts never leave the page.
    const copy = el.cloneNode(true) as Element;
    const strip = (node: Element): void => {
      if (node.tagName === 'INPUT' || node.tagName === 'TEXTAREA' || node.tagName === 'SELECT') {
        node.removeAttribute('value');
        if (node.tagName === 'TEXTAREA') node.textContent = '';
      }
    };
    strip(copy);
    for (const inner of Array.from(copy.querySelectorAll('input, textarea, select'))) strip(inner);
    for (const inner of Array.from(copy.querySelectorAll('script, style, noscript, template'))) {
      inner.remove();
    }
    for (const inner of Array.from(copy.querySelectorAll('input[type="hidden"]'))) inner.remove();
    for (const inner of Array.from(copy.querySelectorAll('option')))
      inner.removeAttribute('selected');
    text = squash(copy.textContent, limits.maxText);
    html = copy.outerHTML.slice(0, limits.maxHtml);
  }

  const info: PageElement = {
    selector,
    selectorKind,
    tag: tag.slice(0, 32),
    ...(role === undefined ? {} : { role }),
    ...(name === '' ? {} : { name }),
    text,
    html,
    box: placed,
    sensitive,
  };
  return info;
}

/**
 * Asks the page which element is at a point (`BrowserInspect.elementAt`). The answer is data from a
 * page that may be hostile: it is only checked for its shape here, and the daemon cuts and validates
 * every field again. A page that does not answer in {@link INSPECT_TIMEOUT_MS} is a failure.
 */
export async function inspectAt(
  page: Page,
  point: { readonly x: number; readonly y: number },
  options: BrowserInspectOptions,
): Promise<BrowserElementInfo | undefined> {
  const asking = page.evaluate(describeElementInPage, {
    point,
    limits: { maxText: options.maxTextChars, maxHtml: options.maxHtmlChars },
  });
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error('The page did not answer which element is there.'));
    }, INSPECT_TIMEOUT_MS);
  });
  try {
    const answer: unknown = await Promise.race([asking, late]);
    return shapeOf(answer);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    // A page that answers after the timeout must not become an unhandled rejection.
    asking.catch(() => undefined);
  }
}

/** The answer of the page if it has the shape of an element; `undefined` for `null` and for anything else. */
export function shapeOf(answer: unknown): BrowserElementInfo | undefined {
  if (answer === null || typeof answer !== 'object') return undefined;
  const value = answer as Record<string, unknown>;
  const box = value.box as Record<string, unknown> | null | undefined;
  if (
    typeof value.selector !== 'string' ||
    typeof value.tag !== 'string' ||
    typeof value.text !== 'string' ||
    typeof value.html !== 'string' ||
    typeof value.sensitive !== 'boolean' ||
    box === null ||
    box === undefined ||
    typeof box !== 'object'
  ) {
    return undefined;
  }
  const kind = value.selectorKind;
  return {
    selector: value.selector,
    selectorKind: kind === 'role' || kind === 'testid' ? kind : 'css',
    tag: value.tag,
    ...(typeof value.role === 'string' ? { role: value.role } : {}),
    ...(typeof value.name === 'string' ? { name: value.name } : {}),
    text: value.text,
    html: value.html,
    box: {
      x: Number(box.x),
      y: Number(box.y),
      width: Number(box.width),
      height: Number(box.height),
    },
    sensitive: value.sensitive,
  };
}
