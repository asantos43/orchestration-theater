// SPDX-License-Identifier: MPL-2.0
import type { PopupReply, PopupRequest } from './agent.js';
import { languageOf, wordsFor } from './popup-text.js';

/**
 * The popup of the extension (Phase 12, P17 part a): pairing (the daemon's address and the code) and
 * the "Parar" button. It holds no state: it asks the service worker (`status`) and shows the answer.
 * It runs only in the browser, so it has no unit test; `popup-text.test.ts` covers its words.
 */
const words = wordsFor(languageOf(navigator.language));
/** The plain words a `data-t` attribute can name (the `state` table is shown by `render`). */
const TEXT_WORDS: ReadonlyMap<string, string> = new Map(
  Object.entries(words).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
);

function element(id: string): HTMLElement;
function element<T extends HTMLElement>(id: string, kind: abstract new () => T): T;
function element(id: string, kind: abstract new () => HTMLElement = HTMLElement): HTMLElement {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`The popup has no #${id}`);
  if (!(found instanceof kind)) throw new Error(`#${id} is not a ${kind.name}`);
  return found;
}

for (const node of document.querySelectorAll<HTMLElement>('[data-t]')) {
  const key = node.dataset.t;
  const text = key === undefined ? undefined : TEXT_WORDS.get(key);
  if (text !== undefined) node.textContent = text;
}

const stateLine = element('state');
const errorLine = element('error');
const pairForm = element('pair', HTMLFormElement);
const pairedBox = element('paired');
const stopButton = element('stop', HTMLButtonElement);
const resumeButton = element('resume', HTMLButtonElement);
const shareButton = element('share', HTMLButtonElement);
const indicateButton = element('indicate', HTMLButtonElement);
const hint = element('hint');

async function ask(request: PopupRequest): Promise<void> {
  const reply = (await chrome.runtime.sendMessage(request)) as PopupReply | undefined;
  if (reply === undefined) {
    errorLine.textContent = 'The extension did not answer';
    return;
  }
  if (!reply.ok) {
    errorLine.textContent = reply.error;
    return;
  }
  errorLine.textContent = '';
  const { status } = reply;
  stateLine.textContent = words.state[status.state];
  pairForm.hidden = status.paired;
  pairedBox.hidden = !status.paired;
  stopButton.hidden = status.stopped;
  resumeButton.hidden = !status.stopped;
  shareButton.hidden = status.activeShared === undefined;
  shareButton.textContent = status.activeShared === true ? words.unshare : words.share;
  indicateButton.hidden = status.indicating === undefined || status.stopped;
  indicateButton.textContent = status.indicating === true ? words.indicateOff : words.indicate;
  hint.textContent = status.stopped ? words.stoppedHint : words.runningHint;
}

pairForm.addEventListener('submit', (event) => {
  event.preventDefault();
  void ask({
    type: 'pair',
    address: element('address', HTMLInputElement).value,
    code: element('code', HTMLInputElement).value,
  });
});
stopButton.addEventListener('click', () => void ask({ type: 'stop' }));
resumeButton.addEventListener('click', () => void ask({ type: 'resume' }));
shareButton.addEventListener('click', () => void ask({ type: 'share' }));
indicateButton.addEventListener('click', () => void ask({ type: 'indicate' }));
element('unpair').addEventListener('click', () => void ask({ type: 'unpair' }));

void ask({ type: 'status' });
