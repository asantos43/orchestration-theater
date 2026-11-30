// SPDX-License-Identifier: MPL-2.0
// Step `build_html`: the report as one HTML file, with no model. Argument 1: the answer of the model
// (JSON: `{title, sections: [{heading, summary, links}]}`). Reads `items.json`, writes `report.html`.
//
// What the model wrote is data, never markup: every text goes through escapeHtml, and a link stays
// only if it is one of the links `normalize` found (the model cannot add an address of its own).
import { answer, escapeHtml, jsonArg, main, readRunJson, writeRunFile } from './lib.mjs';

const STYLE =
  'body{font-family:sans-serif;max-width:42rem;margin:2rem auto;padding:0 1rem;line-height:1.5}' +
  'h1{font-size:1.5rem}h2{font-size:1.15rem;margin-top:1.5rem}small{color:#555}';

function linkItems(section, titleOf) {
  const links = Array.isArray(section.links) ? section.links : [];
  const kept = links.filter((link) => titleOf.has(link));
  const dropped = links.length - kept.length;
  const html = kept
    .map(
      (link) =>
        `<li><a href="${escapeHtml(link)}" rel="noopener noreferrer">${escapeHtml(titleOf.get(link))}</a></li>`,
    )
    .join('');
  return { html: html === '' ? '' : `<ul>${html}</ul>`, dropped };
}

await main(async () => {
  const summary = jsonArg(1, 'summary');
  if (summary === null || typeof summary !== 'object' || !Array.isArray(summary.sections)) {
    throw new Error('the summary has no sections');
  }
  const items = await readRunJson('items.json');
  const titleOf = new Map(items.map((item) => [item.link, item.title]));
  let dropped = 0;
  const sections = summary.sections.map((section) => {
    const links = linkItems(section, titleOf);
    dropped += links.dropped;
    return (
      `<section><h2>${escapeHtml(section.heading)}</h2>` +
      `<p>${escapeHtml(section.summary)}</p>${links.html}</section>`
    );
  });
  const title = escapeHtml(summary.title);
  const html =
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<title>${title}</title><style>${STYLE}</style></head><body>` +
    `<h1>${title}</h1>${sections.join('')}` +
    `<p><small>${String(items.length)} headlines from ${String(new Set(items.map((item) => item.portal)).size)} sources.</small></p>` +
    `</body></html>\n`;
  const path = await writeRunFile('report.html', html);
  answer({ path, bytes: Buffer.byteLength(html), dropped_links: dropped });
});
