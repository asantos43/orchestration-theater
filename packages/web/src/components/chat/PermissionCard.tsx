// SPDX-License-Identifier: MPL-2.0
import { deadlineText, type PermissionCardView, type PermissionChoice } from '@otheater/client';
import { useTranslation } from 'react-i18next';

export interface PermissionCardProps {
  readonly card: PermissionCardView;
  /** The answer was sent and the daemon has not confirmed it yet. */
  readonly busy: boolean;
  /** The last answer failed: the card stays and the Producer tries again. */
  readonly failed: boolean;
  /** What the Producer chose, once the card is answered (the example thread; a real card just goes away). */
  readonly chosen?: PermissionChoice | undefined;
  readonly onAnswer: (choice: PermissionChoice) => void;
}

/**
 * The card of a permission an Actor asks for (`.decision.perm` of the mockup, Phase 12, P15, parte 2):
 * what is asked, the paths, the time left and the two answers the API has (approve once, deny).
 * [proposta] The answers "always in this domain" and "for the session" of the mockup are left out:
 * the daemon takes only allow once and reject. The model is the client's `PermissionCardView`, the
 * one the TUI draws; the text of the model is already cleaned of control characters there.
 */
export function PermissionCard(props: PermissionCardProps) {
  const { t } = useTranslation();
  const { card } = props;
  const who =
    card.source === 'direct' || card.demandId === undefined
      ? t('chat.permission.direct')
      : card.demandId;
  const done = props.chosen !== undefined;
  return (
    <div
      className={done ? 'decision perm done' : 'decision perm'}
      data-permission={card.id}
      role="group"
      aria-label={t('chat.permission.label')}
    >
      <h4>
        {t(done ? 'chat.permission.doneTitle' : 'chat.permission.title', {
          who,
          kind: card.kind,
        })}
      </h4>
      <p>
        {card.title === '' ? (
          <span className="faint">{t('chat.permission.reading')}</span>
        ) : (
          card.title
        )}
      </p>
      {card.paths.length === 0 && card.morePaths === 0 ? null : (
        <div className="perm-paths">
          {card.paths.map((path) => (
            <code key={path}>{path}</code>
          ))}
          {card.morePaths === 0 ? null : (
            <span className="faint">{t('chat.permission.more', { count: card.morePaths })}</span>
          )}
        </div>
      )}
      {card.host === undefined ? null : (
        <div className="meta">
          {t('chat.permission.host')} <code>{card.host}</code>
        </div>
      )}
      {done ? (
        <div className="opts">
          <span className="muted">
            {t('chat.permission.chose')}{' '}
            <b>
              {t(props.chosen === 'approve' ? 'chat.permission.approve' : 'chat.permission.deny')}
            </b>
          </span>
        </div>
      ) : (
        <div className="opts">
          <button
            type="button"
            className="btn pri"
            disabled={props.busy}
            onClick={() => {
              props.onAnswer('approve');
            }}
          >
            {t('chat.permission.approve')}
          </button>
          <button
            type="button"
            className="btn"
            disabled={props.busy}
            onClick={() => {
              props.onAnswer('deny');
            }}
          >
            {t('chat.permission.deny')}
          </button>
        </div>
      )}
      {done ? null : (
        <div className="meta">
          <span className="perm-time">
            {card.remainingMs === null
              ? t('chat.permission.noDeadline')
              : t('chat.permission.deadline', { time: deadlineText(card.remainingMs) })}
          </span>
          {card.total > 1
            ? ` · ${t('chat.permission.position', { n: card.position, total: card.total })}`
            : ''}
        </div>
      )}
      {props.failed ? (
        <div className="chat-err" role="alert">
          {t('chat.permission.failed')}
        </div>
      ) : null}
    </div>
  );
}
