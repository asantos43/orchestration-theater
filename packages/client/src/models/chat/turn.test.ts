// SPDX-License-Identifier: MPL-2.0
import type { ChatServerMessage } from '@otheater/protocol';
import { describe, expect, it } from 'vitest';
import { entryTextOf, turnFooterText, turnRows, type EntryTranslate } from './entry-text.js';
import {
  createChatState,
  reduceChat,
  turnItemsWith,
  type ChatEvent,
  type ChatState,
  type EntryBody,
  type TurnUpdate,
} from './model.js';

/*
 * The live turn of the Director (issue #570): the `turn_update` and `turn_finished` frames build
 * an entry of the kind `turn`, its rows follow `ui.chat.tools`, and the footer of the reply follows
 * `ui.chat.turnFooter`.
 */

function run(events: readonly ChatEvent[], from: ChatState = createChatState()): ChatState {
  return events.reduce(reduceChat, from);
}

const frame = (message: ChatServerMessage, at = 0): ChatEvent => ({
  type: 'frame',
  frame: message,
  at,
});

const update = (eventId: number, value: TurnUpdate, sessionId = 'S1'): ChatEvent =>
  frame({ type: 'turn_update', eventId, sessionId, update: value });

const chunk = (text: string): TurnUpdate => ({
  kind: 'agent_message_chunk',
  content: { type: 'text', text },
});

const thought = (text: string): TurnUpdate => ({
  kind: 'agent_thought_chunk',
  content: { type: 'text', text },
});

const toolCall = (toolCallId: string, title: string, path?: string): TurnUpdate => ({
  kind: 'tool_call',
  toolCallId,
  title,
  toolKind: 'read',
  status: 'in_progress',
  ...(path === undefined ? {} : { locations: [{ path }] }),
});

/** A translation that shows the key and the options, to see which words were asked for. */
const t: EntryTranslate = (key, options) =>
  options === undefined || Object.keys(options).length === 0
    ? key
    : `${key} ${JSON.stringify(options)}`;

type TurnBody = Extract<EntryBody, { kind: 'turn' }>;

function turnOf(state: ChatState): TurnBody {
  const body = state.entries.find((entry) => entry.body.kind === 'turn')?.body;
  if (body?.kind !== 'turn') throw new Error('no turn');
  return body;
}

describe('turnItemsWith', () => {
  it('joins the chunks of one text and starts another after anything else', () => {
    let items = turnItemsWith([], chunk('Hel'));
    items = turnItemsWith(items, chunk('lo'));
    items = turnItemsWith(items, thought('hmm'));
    items = turnItemsWith(items, chunk('again'));
    expect(items).toEqual([
      { kind: 'text', text: 'Hello' },
      { kind: 'thought', text: 'hmm' },
      { kind: 'text', text: 'again' },
    ]);
  });

  it('keeps the items as they were for an empty chunk or a kind that is not a line', () => {
    const items = turnItemsWith([], chunk('a'));
    expect(turnItemsWith(items, chunk(''))).toBe(items);
    expect(turnItemsWith(items, { kind: 'usage', inputTokens: 3 })).toBe(items);
  });

  it('updates a tool call in place with only what changed', () => {
    let items = turnItemsWith([], toolCall('T1', 'Read a.ts', 'a.ts'));
    items = turnItemsWith(items, {
      kind: 'tool_call_update',
      toolCallId: 'T1',
      status: 'completed',
    });
    expect(items).toEqual([
      {
        kind: 'tool',
        toolCallId: 'T1',
        title: 'Read a.ts',
        toolKind: 'read',
        status: 'completed',
        locations: ['a.ts'],
      },
    ]);
  });

  it('starts a call it did not see start (a resume in the middle)', () => {
    const items = turnItemsWith([], {
      kind: 'tool_call_update',
      toolCallId: 'T9',
      status: 'failed',
    });
    expect(items).toEqual([
      {
        kind: 'tool',
        toolCallId: 'T9',
        title: '',
        toolKind: 'other',
        status: 'failed',
        locations: [],
      },
    ]);
  });

  it('keeps one plan, the last one', () => {
    let items = turnItemsWith([], {
      kind: 'plan',
      entries: [{ content: 'one', priority: 'medium', status: 'pending' }],
    });
    items = turnItemsWith(items, {
      kind: 'plan',
      entries: [{ content: 'one', priority: 'medium', status: 'completed' }],
    });
    expect(items).toEqual([
      { kind: 'plan', entries: [{ content: 'one', priority: 'medium', status: 'completed' }] },
    ]);
  });
});

describe('the live turn in the chat', () => {
  it('opens a turn with the first update and adds to it', () => {
    const state = run([update(1, chunk('a')), update(2, toolCall('T1', 'Read'))]);
    expect(state.entries).toHaveLength(1);
    expect(state.entries[0]?.who).toBe('director');
    expect(turnOf(state).items.map((item) => item.kind)).toEqual(['text', 'tool']);
  });

  it('applies a frame once: a frame sent again after a resume is skipped', () => {
    const first = run([update(1, chunk('a')), update(2, chunk('b'))]);
    const again = run([update(1, chunk('a')), update(2, chunk('b')), update(3, chunk('c'))], first);
    expect(turnOf(again).items).toEqual([{ kind: 'text', text: 'abc' }]);
  });

  it('keeps the turns of two sessions apart', () => {
    const state = run([update(1, chunk('a'), 'S1'), update(2, chunk('b'), 'S2')]);
    expect(state.entries).toHaveLength(2);
  });

  it('does not open a turn for an update that is not a line', () => {
    const state = run([update(1, { kind: 'usage', inputTokens: 1 })]);
    expect(state.entries).toHaveLength(0);
  });

  it('records how the turn ended', () => {
    const state = run([
      update(1, chunk('a')),
      frame({ type: 'turn_finished', eventId: 2, sessionId: 'S1', stopReason: 'cancelled' }),
    ]);
    expect(turnOf(state).ended).toEqual({ stopReason: 'cancelled', durationMs: undefined });
  });

  it('closes the turn at the final reply: the text goes, the tools stay', () => {
    const state = run([
      update(1, chunk('the answer')),
      update(2, toolCall('T1', 'Read')),
      frame({ type: 'director_reply', eventId: 3, replyId: 1, text: 'the answer', final: true }),
    ]);
    const body = turnOf(state);
    expect(body.closed).toBe(true);
    expect(body.items.map((item) => item.kind)).toEqual(['tool']);
    // A later update of the same session opens a new turn.
    const next = run([update(4, chunk('more'))], state);
    expect(next.entries.filter((entry) => entry.body.kind === 'turn')).toHaveLength(2);
  });

  it('drops a turn that had only text when the reply came', () => {
    const state = run([
      update(1, chunk('the answer')),
      frame({ type: 'director_reply', eventId: 2, replyId: 1, text: 'the answer', final: true }),
    ]);
    expect(state.entries.map((entry) => entry.body.kind)).toEqual(['text']);
  });

  it('keeps the figures of the turn on the reply, for its footer', () => {
    const state = run([
      frame({
        type: 'director_reply',
        eventId: 1,
        replyId: 1,
        text: 'ok',
        final: true,
        turn: { at: 1000, durationMs: 6000, inputTokens: 10, outputTokens: 5 },
      }),
    ]);
    expect(state.entries[0]?.turn).toEqual({
      at: 1000,
      durationMs: 6000,
      inputTokens: 10,
      outputTokens: 5,
    });
  });
});

describe('turnRows', () => {
  const body = (items: TurnBody['items'], ended?: TurnBody['ended']): TurnBody => ({
    kind: 'turn',
    sessionId: 'S1',
    items,
    ended,
    closed: false,
  });
  const tool = {
    kind: 'tool',
    toolCallId: 'T1',
    title: 'Read a.ts',
    toolKind: 'read',
    status: 'completed',
    locations: ['a.ts'],
  } as const;
  const plan: TurnBody['items'][number] = {
    kind: 'plan',
    entries: [
      { content: 'first', priority: 'medium', status: 'completed' },
      { content: 'second', priority: 'medium', status: 'in_progress' },
      { content: 'third', priority: 'medium', status: 'pending' },
    ],
  };

  it('shows a tool in one line when collapsed, with its places when expanded, none when hidden', () => {
    expect(turnRows(t, body([tool]), 'collapsed')).toEqual([
      { mark: '✓', tone: 'ok', depth: 0, text: 'Read a.ts' },
    ]);
    expect(turnRows(t, body([tool]), 'expanded')).toEqual([
      { mark: '✓', tone: 'ok', depth: 0, text: 'Read a.ts' },
      { mark: '→', tone: 'dim', depth: 1, text: 'a.ts' },
    ]);
    expect(turnRows(t, body([tool]), 'hidden')).toEqual([]);
  });

  it('gives each state of a tool its mark and tone', () => {
    const marks = (['in_progress', 'pending', 'failed'] as const).map((status) => {
      const [row] = turnRows(t, body([{ ...tool, status }]));
      return [row?.mark, row?.tone];
    });
    expect(marks).toEqual([
      ['⠹', 'run'],
      ['○', 'wait'],
      ['✗', 'fail'],
    ]);
  });

  it('names a tool by its kind when it has no title', () => {
    const [row] = turnRows(t, body([{ ...tool, title: '' }]));
    expect(row?.text).toBe('read');
  });

  it('shows only the step in progress of the plan when collapsed, all of them otherwise', () => {
    const collapsed = turnRows(t, body([plan]), 'collapsed');
    expect(collapsed.map((row) => row.text)).toEqual(['turn.plan {"done":1,"count":3}', 'second']);
    expect(turnRows(t, body([plan]), 'hidden')).toHaveLength(4);
  });

  it('shows a long thought in one line when collapsed and whole when expanded', () => {
    const long = `${'word '.repeat(40)}\nend`;
    const [short] = turnRows(t, body([{ kind: 'thought', text: long }]), 'collapsed');
    const [whole] = turnRows(t, body([{ kind: 'thought', text: long }]), 'expanded');
    expect(short?.mark).toBe('∴');
    expect(short?.text).not.toContain('\n');
    expect(whole?.text).toContain('end');
  });

  it('says how the turn ended when it did not end with its reply', () => {
    const rows = turnRows(t, body([], { stopReason: 'refusal', durationMs: undefined }));
    expect(rows).toEqual([
      {
        mark: '✗',
        tone: 'fail',
        depth: 0,
        text: 'turn.stopped.refusal {"defaultValue":"refusal"}',
      },
    ]);
    expect(turnRows(t, body([], { stopReason: 'end_turn', durationMs: 1 }))).toEqual([]);
  });

  it('is what entryTextOf gives for an entry of the kind turn', () => {
    const text = entryTextOf(
      t,
      { id: 'e1', who: 'director', at: 0, body: body([tool]) },
      {
        tools: 'hidden',
      },
    );
    expect(text.turn).toEqual([]);
  });
});

describe('turnFooterText', () => {
  const figures = {
    at: Date.UTC(2026, 11, 3, 12, 0, 0),
    durationMs: 92_000,
    inputTokens: 1200,
    outputTokens: 300,
    costUsd: 0.25,
  };

  it('says nothing in the mode off', () => {
    expect(turnFooterText(t, figures, 'off')).toBeUndefined();
  });

  it('says the duration, the time, the tokens and the cost in the mode full', () => {
    const text = turnFooterText(t, figures, 'full') ?? '';
    expect(text.startsWith('✓ turn.took')).toBe(true);
    expect(text).toContain('turn.minutes {\\"minutes\\":1,\\"seconds\\":32}');
    expect(text).toContain('turn.ended');
    expect(text).toContain('turn.tokens');
    expect(text).toContain('0.25');
  });

  it('says only the duration and the time in the mode time', () => {
    const text = turnFooterText(t, figures, 'time') ?? '';
    expect(text).toContain('turn.took');
    expect(text).not.toContain('turn.tokens');
    expect(text).not.toContain('0.25');
  });

  it('leaves out what it does not know', () => {
    const text = turnFooterText(t, { at: figures.at }, 'full') ?? '';
    expect(text).not.toContain('turn.took');
    expect(text).not.toContain('turn.tokens');
    expect(text).toContain('turn.ended');
  });

  it('says that the cost of a subscription is what the API would charge', () => {
    const text = turnFooterText(t, { ...figures, costKind: 'api_equivalent' }, 'full') ?? '';
    expect(text).toContain('turn.costEquivalent');
  });

  it('is the footer entryTextOf gives to a reply with figures', () => {
    const entry = {
      id: 'e1',
      who: 'director' as const,
      at: 0,
      body: { kind: 'text' as const, text: 'ok' },
      turn: figures,
    };
    expect(entryTextOf(t, entry, { turnFooter: 'off' }).footer).toBeUndefined();
    expect(entryTextOf(t, entry).footer).toContain('turn.took');
  });
});
