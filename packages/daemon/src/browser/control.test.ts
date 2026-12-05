// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { BrowserControl, type BrowserControlChange } from './control.js';

/** A clock the test moves by hand. */
function clockAt(start = 1000) {
  let now = start;
  return {
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

function setup() {
  const clock = clockAt();
  const control = new BrowserControl(clock);
  const changes: BrowserControlChange[] = [];
  control.onChange((change) => changes.push(change));
  return { clock, control, changes };
}

describe('BrowserControl', () => {
  it('the agent holds every page until the Producer takes it', () => {
    const { control, changes } = setup();
    expect(control.holder('s1')).toBe('agent');
    expect(control.take('s1')).toBe('taken');
    expect(control.holder('s1')).toBe('producer');
    expect(changes).toEqual([
      { scenarioId: 's1', holder: 'producer', previous: 'agent', reason: 'taken' },
    ]);
    // Another scenario is not touched.
    expect(control.holder('s2')).toBe('agent');
  });

  it('taking it twice is `already`, and says nothing new', () => {
    const { control, changes } = setup();
    control.take('s1');
    expect(control.take('s1')).toBe('already');
    expect(changes).toHaveLength(1);
  });

  it('refuses to take the page from under a write of the agent', () => {
    const { control, changes } = setup();
    control.beginAgent('s1');
    expect(control.take('s1')).toBe('agent_busy');
    expect(control.holder('s1')).toBe('agent');
    expect(changes).toHaveLength(0);
    control.endAgent('s1');
    expect(control.take('s1')).toBe('taken');
  });

  it('release gives the page back with the reason, and is false when the agent already held it', () => {
    const { control, changes } = setup();
    expect(control.release('s1')).toBe(false);
    control.take('s1');
    expect(control.release('s1', 'socket_closed')).toBe(true);
    expect(control.holder('s1')).toBe('agent');
    expect(changes.at(-1)).toEqual({
      scenarioId: 's1',
      holder: 'agent',
      previous: 'producer',
      reason: 'socket_closed',
    });
    expect(control.release('s1')).toBe(false);
  });

  it('sweepIdle gives back the pages the Producer left alone, and only those', () => {
    const { clock, control, changes } = setup();
    control.take('s1');
    control.take('s2');
    clock.advance(60_000);
    control.touch('s2');
    clock.advance(60_000);
    expect(control.sweepIdle(100_000)).toEqual(['s1']);
    expect(control.holder('s1')).toBe('agent');
    expect(control.holder('s2')).toBe('producer');
    expect(changes.at(-1)?.reason).toBe('idle');
  });

  it('sweepIdle with 0 never gives anything back', () => {
    const { clock, control } = setup();
    control.take('s1');
    clock.advance(10_000_000);
    expect(control.sweepIdle(0)).toEqual([]);
    expect(control.holder('s1')).toBe('producer');
  });

  it('waitReleased resolves at once when the agent holds the page', async () => {
    const { control } = setup();
    await expect(control.waitReleased('s1', 5000)).resolves.toBe(true);
  });

  it('waitReleased wakes up when the Producer gives the page back', async () => {
    const { control } = setup();
    control.take('s1');
    const waiting = control.waitReleased('s1', 5000);
    control.release('s1');
    await expect(waiting).resolves.toBe(true);
  });

  it('waitReleased gives up after the time and with a time of 0', async () => {
    const { control } = setup();
    control.take('s1');
    await expect(control.waitReleased('s1', 0)).resolves.toBe(false);
    await expect(control.waitReleased('s1', 10)).resolves.toBe(false);
    expect(control.holder('s1')).toBe('producer');
  });

  it('forget releases a held page, tells who listens for ends and clears the scenario', () => {
    const { control, changes } = setup();
    const ended: string[] = [];
    control.onEnded((id) => ended.push(id));
    control.take('s1');
    control.forget('s1', 'daemon_stop');
    expect(changes.at(-1)?.reason).toBe('daemon_stop');
    expect(ended).toEqual(['s1']);
    expect(control.holder('s1')).toBe('agent');
    control.forget('s9');
    expect(ended).toEqual(['s1', 's9']);
  });

  it('a listener that throws does not stop the others, nor the change', () => {
    const { control } = setup();
    control.onChange(() => {
      throw new Error('broken');
    });
    const seen: string[] = [];
    control.onChange((change) => seen.push(change.holder));
    expect(control.take('s1')).toBe('taken');
    expect(seen).toEqual(['producer']);
  });

  it('the function onChange returns stops the listening', () => {
    const { control } = setup();
    const seen: string[] = [];
    const off = control.onChange((change) => seen.push(change.holder));
    off();
    control.take('s1');
    expect(seen).toEqual([]);
  });
});
