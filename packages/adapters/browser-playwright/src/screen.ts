// SPDX-License-Identifier: MPL-2.0
import {
  InvalidInput,
  type BrowserScreenFrame,
  type BrowserScreenInput,
  type BrowserScreenOptions,
} from '@otheater/core';
import type { BrowserContext, CDPSession, Page } from 'playwright-core';

/**
 * One CDP screencast of the page of a scenario (plan of Phase 12, P16). `Page.startScreencast`
 * sends a frame at a time and waits for `Page.screencastFrameAck`: the ack is sent only after
 * `onFrame` returned, so a slow consumer slows the browser down instead of filling a queue.
 * `attach` moves the feed to another page (a popup became the page of the scenario) without the
 * consumer noticing.
 */
export class ScreenFeed {
  readonly #context: BrowserContext;
  readonly #options: BrowserScreenOptions;
  readonly #onFrame: (frame: BrowserScreenFrame) => void | Promise<void>;
  #cdp: CDPSession | undefined;
  #stopped = false;
  /** Frames are handled one after the other, in the order they came. */
  #chain: Promise<void> = Promise.resolve();

  constructor(
    context: BrowserContext,
    options: BrowserScreenOptions,
    onFrame: (frame: BrowserScreenFrame) => void | Promise<void>,
  ) {
    this.#context = context;
    this.#options = options;
    this.#onFrame = onFrame;
  }

  async attach(page: Page): Promise<void> {
    await this.#detach();
    if (this.#stopped) return;
    const cdp = await this.#context.newCDPSession(page);
    if (this.#isStopped()) {
      await cdp.detach().catch(() => undefined);
      return;
    }
    this.#cdp = cdp;
    cdp.on('Page.screencastFrame', (frame) => {
      this.#chain = this.#chain.then(async () => {
        if (this.#cdp !== cdp) return;
        try {
          await this.#onFrame({
            mimeType: 'image/jpeg',
            data: new Uint8Array(Buffer.from(frame.data, 'base64')),
            width: Math.max(1, Math.round(frame.metadata.deviceWidth)),
            height: Math.max(1, Math.round(frame.metadata.deviceHeight)),
          });
        } catch {
          // A consumer that fails loses the frame; the screencast goes on.
        } finally {
          await cdp
            .send('Page.screencastFrameAck', { sessionId: frame.sessionId })
            .catch(() => undefined);
        }
      });
    });
    await cdp.send('Page.startScreencast', {
      format: 'jpeg',
      quality: this.#options.quality,
      maxWidth: this.#options.maxWidth,
      maxHeight: this.#options.maxHeight,
      everyNthFrame: this.#options.everyNthFrame,
    });
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    await this.#detach();
  }

  /** A method, so a check after an `await` is not narrowed by the one before it. */
  #isStopped(): boolean {
    return this.#stopped;
  }

  async #detach(): Promise<void> {
    const cdp = this.#cdp;
    this.#cdp = undefined;
    if (cdp === undefined) return;
    await cdp.send('Page.stopScreencast').catch(() => undefined);
    await cdp.detach().catch(() => undefined);
  }
}

/** Sends one input of the Producer to the page. `InvalidInput` for a key Chromium does not know. */
export async function dispatchScreenInput(page: Page, input: BrowserScreenInput): Promise<void> {
  switch (input.kind) {
    case 'mouse': {
      const button = input.button ?? 'left';
      switch (input.action) {
        case 'move':
          await page.mouse.move(input.x, input.y);
          return;
        case 'down':
          await page.mouse.move(input.x, input.y);
          await page.mouse.down({ button, clickCount: input.clickCount ?? 1 });
          return;
        case 'up':
          await page.mouse.move(input.x, input.y);
          await page.mouse.up({ button, clickCount: input.clickCount ?? 1 });
          return;
        case 'wheel':
          await page.mouse.move(input.x, input.y);
          await page.mouse.wheel(input.deltaX ?? 0, input.deltaY ?? 0);
          return;
      }
      return;
    }
    case 'key':
      try {
        if (input.action === 'down') await page.keyboard.down(input.key);
        else await page.keyboard.up(input.key);
      } catch (error) {
        if (error instanceof Error && /unknown key/i.test(error.message)) {
          throw new InvalidInput(`"${input.key}" is not a key name Chromium knows.`, {
            cause: error,
          });
        }
        throw error;
      }
      return;
    case 'text':
      await page.keyboard.insertText(input.text);
      return;
  }
}
