// SPDX-License-Identifier: MPL-2.0
// Step `normalize`: turns what `fetch` read into one list of items (title, link, time, portal), with
// no model. Argument 1: the most items kept. Reads `raw.json`, writes `items.json`.
import { answer, arg, main, readRunJson, webLink, writeRunFile } from './lib.mjs';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Plain text of a piece of markup: CDATA opened, tags dropped, entities decoded, spaces folded. */
function plain(markup) {
  return markup
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
      if (name.startsWith('#x')) return String.fromCodePoint(Number.parseInt(name.slice(2), 16));
      if (name.startsWith('#')) return String.fromCodePoint(Number.parseInt(name.slice(1), 10));
      return ENTITIES[name.toLowerCase()] ?? whole;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function tagText(block, name) {
  const found = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(block);
  return found === null ? '' : plain(found[1]);
}

function timeOf(text) {
  const ms = Date.parse(text);
  return Number.isNaN(ms) ? '' : new Date(ms).toISOString();
}

/** The items of an RSS 2.0 or Atom feed. */
function feedItems(body, source) {
  const items = [];
  for (const block of body.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) ?? []) {
    const atom = /<link[^>]*\shref\s*=\s*["']([^"']+)["']/i.exec(block);
    const link = webLink(atom === null ? tagText(block, 'link') : atom[1], source);
    const title = tagText(block, 'title');
    if (link === null || title === '') continue;
    items.push({
      title,
      link,
      published: timeOf(tagText(block, 'pubDate') || tagText(block, 'updated')),
    });
  }
  return items;
}

/** The items of a page: the links inside its headings (h1 to h3). */
function pageItems(body, source) {
  const items = [];
  const heading = /<h[1-3][^>]*>\s*<a\s[^>]*?href\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi;
  for (const [, , href, inner] of body.matchAll(heading)) {
    const link = webLink(plain(href), source);
    const title = plain(inner);
    if (link !== null && title !== '') items.push({ title, link, published: '' });
  }
  return items;
}

function itemsOf(result) {
  const body = result.body;
  const isFeed = /<(rss|feed)[\s>]/i.test(body.slice(0, 2000));
  const portal = new URL(result.source).hostname;
  return (isFeed ? feedItems(body, result.source) : pageItems(body, result.source)).map((item) => ({
    ...item,
    portal,
  }));
}

await main(async () => {
  const limit = Math.min(Math.max(Number.parseInt(arg(1, '10'), 10) || 10, 1), 50);
  const raw = await readRunJson('raw.json');
  const seen = new Set();
  const items = [];
  for (const result of raw) {
    if (result.ok !== true) continue;
    for (const item of itemsOf(result)) {
      if (seen.has(item.link)) continue;
      seen.add(item.link);
      items.push(item);
    }
  }
  // The newest first; with no time, after the ones that have it; the title breaks a tie.
  items.sort((a, b) => b.published.localeCompare(a.published) || a.title.localeCompare(b.title));
  const kept = items.slice(0, limit);
  if (kept.length === 0) throw new Error('the sources have no headline');
  await writeRunFile('items.json', JSON.stringify(kept));
  answer({ count: kept.length, items: kept });
});
