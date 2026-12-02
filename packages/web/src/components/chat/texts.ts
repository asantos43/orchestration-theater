// SPDX-License-Identifier: MPL-2.0
import {
  oneLine,
  SHELL_COMMAND_SHOWN,
  type CardTexts,
  type EntryTranslate,
  type PendingAsk,
} from '@otheater/client';

/** `t` of react-i18next as the chat uses it: any key, a few options. */
export type ChatTranslate = (key: string, options?: Record<string, unknown>) => string;

/**
 * The same words as the TUI's chat: the client models read the block `entry` of the catalog, here
 * `chat.entry` (the TUI has them in `layout.chat.entry`). The key is built at run time, so the
 * catalog test does not check it; the catalogs of the two languages have the same keys.
 */
export function entryTranslate(t: ChatTranslate): EntryTranslate {
  return (key, options) => t(`chat.entry.${key}`, options);
}

/** The block `chat` of the catalog, for the models that take their own prefix (`directorFooter`...). */
export function chatTranslate(t: ChatTranslate): EntryTranslate {
  return (key, options) => t(`chat.${key}`, options);
}

/** The title of the card for the kind of the question (`producer_question`...). */
export function cardTitle(t: ChatTranslate, ask: Pick<PendingAsk, 'kind'>): string {
  return t(`chat.card.title.${ask.kind.replaceAll('.', '_')}`, {
    defaultValue: t('chat.card.title.default'),
  });
}

/** What the card model needs from the catalog (the same mapping the TUI makes). */
export function cardTextsOf(t: ChatTranslate, ask: PendingAsk): CardTexts {
  return {
    title: cardTitle(t, ask),
    other: t('chat.card.other'),
    keepPrompt: t('chat.card.keepPrompt'),
    option: (id) => t(`chat.card.option.${id}`, { defaultValue: id }),
    idea: (id, text) => t('chat.card.idea', { id, text }),
    leftOut: (id, reason, question) =>
      t('chat.card.leftOut', {
        id,
        reason,
        question: question === '' ? '' : ` - ${question}`,
      }),
    need: (need) => t('chat.card.need', { need }),
    shell: (shell) => ({
      prompt: t('chat.card.shell.prompt', {
        command: oneLine(shell.command, SHELL_COMMAND_SHOWN),
      }),
      lines: [
        t(shell.lines === 1 ? 'chat.card.shell.resultOne' : 'chat.card.shell.resultMany', {
          code: shell.exitCode ?? '?',
          n: shell.lines,
        }),
      ],
      send: t('chat.card.shell.send'),
      sendDescription: t('chat.card.shell.sendDescription'),
      keep: t('chat.card.shell.keep'),
      keepDescription: t('chat.card.shell.keepDescription'),
    }),
  };
}

/** The message of a failure, for a line of the box. */
export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
