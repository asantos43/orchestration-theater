// SPDX-License-Identifier: MPL-2.0
import {
  buildCard,
  CARD_OTHER_ID,
  type CardOption,
  type PendingAsk,
  type StepPick,
  type ChatDecisionClick,
} from '@otheater/client';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cardTextsOf, cardTitle, errorText, type ChatTranslate } from './texts.js';

export interface DecisionCardProps {
  readonly ask: PendingAsk;
  /** What a click on an option with no text to type does (`ui.chat.decisionClick`). */
  readonly click: ChatDecisionClick;
  /** The answer was sent and the daemon has not closed the decision yet. */
  readonly answering: boolean;
  readonly onAnswer: (decisionId: string, answer: Record<string, unknown>, summary: string) => void;
}

function needsText(option: CardOption | undefined): boolean {
  return option !== undefined && option.text !== 'none';
}

/**
 * The card of a decision (`.decision`): the pending `ask` of the Producer as a form, the same
 * questions, menus and idea groups the TUI walks with the keys (the model is the client's
 * `buildCard`). Each step is one list: a click on an option with no text to type answers it
 * (`ui.chat.decisionClick: answer`) or only marks it (`select`, then OK); a multiple choice is a
 * list of boxes; an option with text asks for it. The last step sends the answer through the chat
 * socket, as the TUI does. Keyed by the decision, so a new one starts with no picks.
 */
export function DecisionCard(props: DecisionCardProps) {
  const { t } = useTranslation();
  const translate = t as ChatTranslate;
  const model = useMemo(
    () => buildCard(props.ask, cardTextsOf(translate, props.ask)),
    // The words of the card follow the language; `t` changes with it.
    [props.ask, translate],
  );
  const [picks, setPicks] = useState<readonly StepPick[]>([]);
  const [marked, setMarked] = useState<readonly string[]>([]);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  const step = model.stepAt(picks.length, picks);
  if (step === undefined) return null;

  const options = step.options;
  const optionOf = (id: string): CardOption | undefined => options.find((o) => o.id === id);
  const markedOptions = marked.map(optionOf);
  const textKind = step.freeText
    ? 'required'
    : markedOptions.some((o) => o?.text === 'required')
      ? 'required'
      : markedOptions.some((o) => o?.text === 'optional')
        ? 'optional'
        : undefined;
  const showText = step.freeText || textKind !== undefined;
  const disabled = props.answering;

  const commit = (optionIds: readonly string[], typed: string): void => {
    const next: readonly StepPick[] = [...picks, { optionIds, text: typed.trim() }];
    const following = model.stepAt(next.length, next);
    if (following !== undefined) {
      setPicks(next);
      setMarked([]);
      setText('');
      setError(undefined);
      return;
    }
    const done = model.complete(next);
    if (done === undefined) {
      setError(t('chat.card.incomplete'));
      return;
    }
    try {
      props.onAnswer(props.ask.decisionId, done.answer, done.summary);
    } catch (failure) {
      setError(errorText(failure));
    }
  };

  const submit = (): void => {
    const ids = step.freeText ? [CARD_OTHER_ID] : marked;
    if (ids.length === 0) {
      setError(t('chat.card.pickOne'));
      return;
    }
    if (textKind === 'required' && text.trim() === '') {
      setError(t('chat.card.textRequired'));
      return;
    }
    commit(ids, showText ? text : '');
  };

  const choose = (option: CardOption): void => {
    if (disabled) return;
    setError(undefined);
    if (step.multi) {
      setMarked((now) =>
        now.includes(option.id) ? now.filter((id) => id !== option.id) : [...now, option.id],
      );
      return;
    }
    if (!needsText(option) && props.click === 'answer') {
      commit([option.id], '');
      return;
    }
    setMarked([option.id]);
  };

  const shown = picks.length + 1;
  const total = Math.max(model.total, shown);
  return (
    <div className="decision" data-decision={props.ask.decisionId}>
      <h4>{cardTitle(translate, props.ask)}</h4>
      <p>{step.prompt}</p>
      {step.lines.length === 0 ? null : (
        <div className="chat-ctx">
          {step.lines.map((line, at) => (
            <div key={at}>{line}</div>
          ))}
        </div>
      )}
      {options.length === 0 ? null : (
        <div className="opts col" role={step.multi ? 'group' : 'listbox'}>
          {options.map((option) => {
            const on = marked.includes(option.id);
            return (
              <button
                key={option.id}
                type="button"
                role={step.multi ? 'checkbox' : 'option'}
                aria-checked={step.multi ? on : undefined}
                aria-selected={step.multi ? undefined : on}
                className={on ? 'btn chat-opt on' : 'btn chat-opt'}
                disabled={disabled}
                onClick={() => {
                  choose(option);
                }}
              >
                <span>
                  {step.multi ? (on ? '☑ ' : '☐ ') : ''}
                  {option.label}
                </span>
                {option.description === '' ? null : <small>{option.description}</small>}
              </button>
            );
          })}
        </div>
      )}
      {showText ? (
        <input
          className="chat-in"
          type="text"
          value={text}
          disabled={disabled}
          placeholder={t(textKind === 'optional' ? 'chat.card.textOptional' : 'chat.card.typing')}
          aria-label={t('chat.card.typing')}
          onChange={(event) => {
            setText(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
        />
      ) : null}
      <div className="chat-foot">
        {total > 1 ? (
          <span className="chat-prog">{t('chat.card.progress', { n: shown, total })}</span>
        ) : null}
        {error === undefined ? null : <span className="chat-err">{error}</span>}
        <span className="sp" />
        {props.answering ? <span className="chat-prog">{t('chat.card.answering')}</span> : null}
        {step.multi || showText || (props.click === 'select' && marked.length > 0) ? (
          <button type="button" className="btn pri sm" disabled={disabled} onClick={submit}>
            {t('chat.card.submit')}
          </button>
        ) : null}
      </div>
    </div>
  );
}
