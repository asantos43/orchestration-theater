// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { PromptFallbackPayloadSchema, PromptLayerAppliedPayloadSchema } from './prompt-events.js';

describe('prompt.layer_applied', () => {
  const ok = {
    role: 'acme/legal',
    layer: 'bundle',
    source: 'acme',
    mode: 'extend',
    parent: 'actor',
  };

  it('accepts a role with its layer, source, mode and parent', () => {
    expect(PromptLayerAppliedPayloadSchema.parse(ok)).toEqual(ok);
    expect(
      PromptLayerAppliedPayloadSchema.parse({ ...ok, mode: 'own', parent: null }).parent,
    ).toBeNull();
  });

  it('refuses an unknown layer, an unknown mode, a missing field and an extra one', () => {
    expect(PromptLayerAppliedPayloadSchema.safeParse({ ...ok, layer: 'remote' }).success).toBe(
      false,
    );
    expect(PromptLayerAppliedPayloadSchema.safeParse({ ...ok, mode: 'merge' }).success).toBe(false);
    expect(PromptLayerAppliedPayloadSchema.safeParse({ ...ok, parent: undefined }).success).toBe(
      false,
    );
    expect(
      PromptLayerAppliedPayloadSchema.safeParse({ ...ok, text: 'secret prompt' }).success,
    ).toBe(false);
  });
});

describe('prompt.fallback', () => {
  const ok = { role: 'acme/legal', parent: 'actor', layer: 'builtin', source: 'builtin' };

  it('accepts the role that fell back, its parent and where the parent prompt came from', () => {
    expect(PromptFallbackPayloadSchema.parse(ok)).toEqual(ok);
  });

  it('needs a parent and refuses extra fields', () => {
    expect(PromptFallbackPayloadSchema.safeParse({ ...ok, parent: null }).success).toBe(false);
    expect(PromptFallbackPayloadSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
  });
});
