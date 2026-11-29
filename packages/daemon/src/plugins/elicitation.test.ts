// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { APPROVE_LABEL, DENY_LABEL, type AskApproval } from '../browser/approval.js';
import type { SituationSink } from '../situations.js';
import { PluginElicitations } from './elicitation.js';
import type { PluginElicitationRequest } from './mcp-client.js';

interface Asked {
  scenarioId: string;
  question: string;
  labels: string[];
}

function setup(answer: string = APPROVE_LABEL) {
  const asked: Asked[] = [];
  const told: { type: string; payload: unknown }[] = [];
  const askApproval: AskApproval = (scenarioId, input) => {
    const question = input.questions[0];
    asked.push({
      scenarioId,
      question: question?.question ?? '',
      labels: (question?.options ?? []).map((option) => option.label),
    });
    if (answer === 'unavailable') return Promise.resolve(undefined);
    return Promise.resolve({
      decisionId: 'd1',
      answer:
        answer === 'cancelled' ? Promise.reject(new Error('cancelled')) : Promise.resolve(answer),
    });
  };
  const sink: SituationSink = {
    record(type, payload) {
      told.push({ type, payload });
    },
  };
  let ask: AskApproval | undefined = askApproval;
  const elicitations = new PluginElicitations({ ask: () => ask, situations: () => sink });
  return {
    elicitations,
    asked,
    told,
    nobodyToAsk: () => {
      ask = undefined;
    },
  };
}

const consent: PluginElicitationRequest = { mode: 'form', message: 'Proceed?', requiredFields: 0 };

describe('PluginElicitations: the questions of a plugin go to the Producer, not to the client', () => {
  it('an Allow on the card of the project is accept, and the event says approved', async () => {
    const { elicitations, asked, told } = setup();
    const result = await elicitations.handlerFor('demo', 'p1')(consent);
    expect(result).toEqual({ action: 'accept', content: {} });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ scenarioId: 'p1', labels: [APPROVE_LABEL, DENY_LABEL] });
    expect(asked[0]?.question).toContain('demo');
    expect(asked[0]?.question).toContain('Proceed?');
    expect(told).toEqual([
      {
        type: 'mcp.elicitation.answered',
        payload: { plugin: 'demo', outcome: 'accept', reason: 'approved' },
      },
    ]);
  });

  it('a Deny is decline, a card that ends with no answer is cancel, nobody to ask is cancel', async () => {
    const denied = setup(DENY_LABEL);
    expect(await denied.elicitations.handlerFor('demo', 'p1')(consent)).toEqual({
      action: 'decline',
    });
    expect(denied.told[0]?.payload).toMatchObject({ outcome: 'decline', reason: 'denied' });

    const cancelled = setup('cancelled');
    expect(await cancelled.elicitations.handlerFor('demo', 'p1')(consent)).toEqual({
      action: 'cancel',
    });
    expect(cancelled.told[0]?.payload).toMatchObject({ outcome: 'cancel', reason: 'cancelled' });

    const unavailable = setup('unavailable');
    expect(await unavailable.elicitations.handlerFor('demo', 'p1')(consent)).toEqual({
      action: 'cancel',
    });
    expect(unavailable.told[0]?.payload).toMatchObject({
      outcome: 'cancel',
      reason: 'unavailable',
    });

    const none = setup();
    none.nobodyToAsk();
    expect(await none.elicitations.handlerFor('demo', 'p1')(consent)).toEqual({ action: 'cancel' });
    expect(none.asked).toEqual([]);
  });

  it('a form with required fields is declined without a card: a yes or a no cannot fill it', async () => {
    const { elicitations, asked, told } = setup();
    const result = await elicitations.handlerFor(
      'demo',
      'p1',
    )({
      mode: 'form',
      message: 'Your name?',
      requiredFields: 1,
    });
    expect(result).toEqual({ action: 'decline' });
    expect(asked).toEqual([]);
    expect(told[0]?.payload).toEqual({ plugin: 'demo', outcome: 'decline', reason: 'unsupported' });
  });

  it('a url request asks for consent too, and an accept carries no content', async () => {
    const { elicitations, asked } = setup();
    const result = await elicitations.handlerFor(
      'demo',
      'p1',
    )({
      mode: 'url',
      message: 'Sign in',
      requiredFields: 0,
    });
    expect(result).toEqual({ action: 'accept' });
    expect(asked[0]?.question).toContain('does not open');
  });

  it('the event never carries the text of the question', async () => {
    const { elicitations, told } = setup();
    await elicitations.handlerFor('demo', 'p1')({ ...consent, message: 'a very private matter' });
    expect(JSON.stringify(told)).not.toContain('private');
  });

  it('watchers hear asked and answered, only for their plugin and project, until stopped', async () => {
    const { elicitations } = setup();
    const heard: string[] = [];
    const stop = elicitations.watch('demo', 'p1', (state) => heard.push(state));
    elicitations.watch('other', 'p1', (state) => heard.push(`other:${state}`));
    elicitations.watch('demo', 'p2', (state) => heard.push(`p2:${state}`));
    await elicitations.handlerFor('demo', 'p1')(consent);
    expect(heard).toEqual(['asked', 'answered']);
    stop();
    await elicitations.handlerFor('demo', 'p1')(consent);
    expect(heard).toEqual(['asked', 'answered']);
  });

  it('a watcher that throws does not take the question down', async () => {
    const { elicitations } = setup();
    elicitations.watch('demo', 'p1', () => {
      throw new Error('boom');
    });
    expect(await elicitations.handlerFor('demo', 'p1')(consent)).toMatchObject({
      action: 'accept',
    });
  });

  it('tells the watcher answered even when the question fails', async () => {
    const heard: string[] = [];
    const elicitations = new PluginElicitations({
      ask: () => () => Promise.reject(new Error('queue down')),
      situations: () => undefined,
    });
    elicitations.watch('demo', 'p1', (state) => heard.push(state));
    expect(await elicitations.handlerFor('demo', 'p1')(consent)).toEqual({ action: 'cancel' });
    expect(heard).toEqual(['asked', 'answered']);
  });
});
