// SPDX-License-Identifier: MPL-2.0
import {
  directorCommandOf,
  directorFooter as clientDirectorFooter,
  directorPickerModel as clientDirectorPickerModel,
  directorViewOf,
  type CardModel,
  type DirectorPickExecutor,
  type DirectorPickView,
} from '@otheater/client';
import type { Translate } from './lines.js';

/**
 * The footer and the picker of the Director (Phase 9, P14, owner's decision N242). The footer shows
 * the Executor, the model and the effort the Director of the scenario runs with; the picker lists
 * the Executors of the role, the models and the efforts the client announces and the way back to
 * the default. Both read what `/director` answers (`data.director`) and act through the same
 * commands (`/director`, `/model`, `/effort`), so the TUI and the command give the same result.
 * The pure part (the view, the commands, the picker as a card) is in `@otheater/client`, shared
 * with the web; this file scopes the translation to the block `layout.chat` of the catalog `tui`.
 */

export { directorCommandOf, directorViewOf };
export type { DirectorPickExecutor, DirectorPickView };

function scoped(t: Translate): Translate {
  return (key, options) => t(`layout.chat.${key}`, options);
}

/** The line of the footer: what the Director runs with, where it comes from and the key of the picker. */
export function directorFooter(view: DirectorPickView, key: string, t: Translate): string {
  return clientDirectorFooter(view, key, scoped(t));
}

/**
 * The picker as a card of one step (the card engine gives it the keys, the numbers and the clicks of
 * the decision card). The id of an option says what it is: `executor:<id>`, `model:<id>`,
 * `effort:<id>` or `default`.
 */
export function directorPickerModel(view: DirectorPickView, t: Translate): CardModel {
  return clientDirectorPickerModel(view, scoped(t));
}
