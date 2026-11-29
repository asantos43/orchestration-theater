// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { APPLIED_CHANGE_KEY, appliedChangeDeclaration } from './blackboard-keys.js';

describe('the declaration of the delivery applied_change (P9)', () => {
  it('lives under the key applied_change', () => {
    expect(APPLIED_CHANGE_KEY).toBe('applied_change');
  });

  it('reads a full declaration and fills the args with none', () => {
    expect(
      appliedChangeDeclaration({
        plugin: 'blog',
        applyTool: 'publish',
        undoTool: 'unpublish',
        target: 'site/main',
        args: { title: 'Hello' },
      }),
    ).toEqual({
      plugin: 'blog',
      applyTool: 'publish',
      undoTool: 'unpublish',
      target: 'site/main',
      args: { title: 'Hello' },
    });
    expect(
      appliedChangeDeclaration({ plugin: 'blog', applyTool: 'publish', target: 'site/main' }),
    ).toEqual({ plugin: 'blog', applyTool: 'publish', target: 'site/main', args: {} });
  });

  it('answers undefined for anything that is not a declaration', () => {
    const ok = { plugin: 'blog', applyTool: 'publish', target: 'site/main' };
    expect(appliedChangeDeclaration(undefined)).toBeUndefined();
    expect(appliedChangeDeclaration(null)).toBeUndefined();
    expect(appliedChangeDeclaration('blog')).toBeUndefined();
    expect(appliedChangeDeclaration([ok])).toBeUndefined();
    expect(appliedChangeDeclaration({ ...ok, plugin: '' })).toBeUndefined();
    expect(appliedChangeDeclaration({ ...ok, applyTool: 3 })).toBeUndefined();
    expect(appliedChangeDeclaration({ ...ok, target: undefined })).toBeUndefined();
    expect(appliedChangeDeclaration({ ...ok, undoTool: '' })).toBeUndefined();
    expect(appliedChangeDeclaration({ ...ok, args: 'x' })).toBeUndefined();
    expect(appliedChangeDeclaration({ ...ok, args: [1] })).toBeUndefined();
    expect(appliedChangeDeclaration({ ...ok, args: null })).toBeUndefined();
  });
});
