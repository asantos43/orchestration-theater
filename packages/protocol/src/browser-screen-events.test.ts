// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  BROWSER_ELEMENT_HTML_MAX,
  BROWSER_ELEMENT_TEXT_MAX,
  BrowserClientMessageSchema,
  BrowserElementSchema,
  BrowserServerMessageSchema,
} from './api/browser.js';
import {
  BROWSER_SCREEN_DENIAL_REASONS,
  BrowserAnnotationAddedPayloadSchema,
  BrowserScreenDeniedPayloadSchema,
} from './browser-screen-events.js';
import { buildDaemonEvent } from './events.js';

const ELEMENT = {
  selector: 'role=button[name="Save"]',
  selectorKind: 'role',
  tag: 'button',
  role: 'button',
  name: 'Save',
  text: 'Save',
  html: '<button>Save</button>',
  box: { x: 10, y: 10, width: 80, height: 30 },
  sensitive: false,
} as const;

describe('indicating an element: the socket messages (P16 part 2)', () => {
  it('accepts inspect for a hover and for a pick', () => {
    for (const pick of [false, true]) {
      const message = { type: 'inspect', ref: 4, x: 10.5, y: 20, pick };
      expect(BrowserClientMessageSchema.parse(message)).toEqual(message);
    }
  });

  it('refuses an inspect outside the contract', () => {
    for (const bad of [
      { type: 'inspect', ref: 1, x: -1, y: 0, pick: true },
      { type: 'inspect', ref: -1, x: 0, y: 0, pick: true },
      { type: 'inspect', ref: 1.5, x: 0, y: 0, pick: true },
      { type: 'inspect', ref: 1, x: 0, y: 0 },
      { type: 'inspect', ref: 1, x: 0, y: 0, pick: true, selector: 'a' },
    ]) {
      expect(BrowserClientMessageSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('accepts element with an element, with null and with the page', () => {
    const page = { url: 'http://localhost:4173/app', title: 'App' };
    for (const element of [ELEMENT, null]) {
      const message = { type: 'element', ref: 4, pick: true, element, page };
      expect(BrowserServerMessageSchema.parse(message)).toEqual(message);
    }
    expect(
      BrowserServerMessageSchema.safeParse({ type: 'element', ref: 4, pick: true, element: null })
        .success,
    ).toBe(false);
  });

  it('the element has limits, no extra field, and an empty text for a sensitive one is fine', () => {
    expect(BrowserElementSchema.safeParse(ELEMENT).success).toBe(true);
    expect(BrowserElementSchema.safeParse({ ...ELEMENT, value: 'hunter2' }).success).toBe(false);
    expect(
      BrowserElementSchema.safeParse({ ...ELEMENT, text: 'x'.repeat(BROWSER_ELEMENT_TEXT_MAX + 1) })
        .success,
    ).toBe(false);
    expect(
      BrowserElementSchema.safeParse({ ...ELEMENT, html: 'x'.repeat(BROWSER_ELEMENT_HTML_MAX + 1) })
        .success,
    ).toBe(false);
    expect(BrowserElementSchema.safeParse({ ...ELEMENT, selector: '' }).success).toBe(false);
    expect(BrowserElementSchema.safeParse({ ...ELEMENT, selectorKind: 'xpath' }).success).toBe(
      false,
    );
    expect(
      BrowserElementSchema.safeParse({ ...ELEMENT, text: '', html: '', sensitive: true }).success,
    ).toBe(true);
  });
});

describe('browser.annotation.added', () => {
  const payload = {
    scenarioId: 's1',
    kind: 'web_element' as const,
    host: 'localhost',
    selectorKind: 'role' as const,
    tag: 'button',
    role: 'button',
    textChars: 4,
    sensitive: false,
    ref: 3,
  };

  it('accepts the payload and builds the event', () => {
    expect(BrowserAnnotationAddedPayloadSchema.parse(payload)).toEqual(payload);
    const noRole: Record<string, unknown> = { ...payload };
    delete noRole.role;
    expect(BrowserAnnotationAddedPayloadSchema.safeParse(noRole).success).toBe(true);
    const event = buildDaemonEvent('browser.annotation.added', payload);
    expect(event.type).toBe('browser.annotation.added');
    expect(event.payload).toEqual(payload);
  });

  it('has no place for the selector, the name, the text, the html or the page', () => {
    for (const extra of [
      { selector: 'button' },
      { name: 'Save' },
      { text: 'Save' },
      { html: '<b>' },
      { url: 'http://localhost/app' },
    ]) {
      expect(BrowserAnnotationAddedPayloadSchema.safeParse({ ...payload, ...extra }).success).toBe(
        false,
      );
    }
    expect(
      BrowserAnnotationAddedPayloadSchema.safeParse({ ...payload, kind: 'image' }).success,
    ).toBe(false);
  });
});

describe('browser.screen.denied', () => {
  it('knows indicate_off', () => {
    expect(BROWSER_SCREEN_DENIAL_REASONS).toContain('indicate_off');
    expect(
      BrowserScreenDeniedPayloadSchema.safeParse({
        scenarioId: 's1',
        reason: 'indicate_off',
        request: 'inspect',
      }).success,
    ).toBe(true);
  });
});
