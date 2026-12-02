// SPDX-License-Identifier: MPL-2.0
import type { ApiFileContent } from '@otheater/protocol';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '../components/ui.js';
import type { WorktreeFileSource } from './file-source.js';
import { saveFailureOf, type SaveFailure } from './save-failure.js';

/**
 * The editor of the Files tab (P12c of docs/32): a text area over the text of the file, saved with
 * `expectedVersion` (the version of the read the edit started from). The daemon decides (`app.files.edit`):
 * with an Actor at work and `idle_only` the area is locked, as the mockup shows it; if the file
 * changed on disk since it was read, the save is refused and the person chooses to reload the new
 * text or to overwrite it.
 */
export function FileEditor(props: {
  readonly source: WorktreeFileSource;
  readonly path: string;
  /** The last read of the file (a `reload` gives a new one). */
  readonly content: ApiFileContent;
  readonly reload: () => Promise<ApiFileContent>;
  /** Back to the viewer; `saved` is true when the text was written. */
  readonly onDone: (saved: boolean) => void;
}) {
  const { t } = useTranslation();
  const { source, path, content } = props;
  const [draft, setDraft] = useState(content.content);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<SaveFailure | undefined>(undefined);

  const locked = !content.editable;
  const reason = content.readOnlyReason;
  const lockedText =
    reason === 'actor_active'
      ? t('files.edit.locked')
      : reason === 'off'
        ? t('files.notice.off')
        : reason === 'too_large'
          ? t('files.notice.tooLarge')
          : reason === 'not_text'
            ? t('files.notice.notText')
            : t('files.notice.readOnly');
  const freeText = content.target.active ? t('files.edit.freeActive') : t('files.edit.free');

  const save = async (overwrite: boolean): Promise<void> => {
    setSaving(true);
    setFailure(undefined);
    try {
      await source.save(path, draft, { expectedVersion: content.version, overwrite });
      await props.reload();
      props.onDone(true);
    } catch (error) {
      const found = saveFailureOf(error);
      if (found.reason !== 'changed_on_disk' && found.reason !== 'other') {
        // The Actor came back, or the edit was turned off: read again so the area locks.
        await props.reload().catch(() => undefined);
      }
      setFailure(found);
    } finally {
      setSaving(false);
    }
  };

  const reloadText = async (): Promise<void> => {
    try {
      const fresh = await props.reload();
      setDraft(fresh.content);
      setFailure(undefined);
    } catch (error) {
      setFailure(saveFailureOf(error));
    }
  };

  const failureText =
    failure === undefined
      ? undefined
      : failure.reason === 'changed_on_disk'
        ? t('files.notice.changedOnDisk')
        : failure.reason === 'actor_active'
          ? t('files.notice.actorActive')
          : failure.reason === 'off'
            ? t('files.notice.off')
            : failure.reason === 'too_large'
              ? t('files.notice.tooLarge')
              : t('files.notice.saveFailed', { message: failure.message });

  return (
    <>
      <div className={locked ? 'note warn' : 'note ok'} style={{ margin: '10px 10px 0' }}>
        {locked ? lockedText : freeText}
        <span className="sp"></span>
        <Badge>{`app.files.edit: ${content.target.editMode}`}</Badge>
      </div>
      {failureText === undefined ? null : (
        <div className={failure?.reason === 'other' ? 'note err' : 'note warn'} role="alert">
          {failureText}
          {failure?.reason === 'changed_on_disk' ? (
            <>
              <span className="sp"></span>
              <button
                className="btn sm"
                disabled={saving}
                onClick={() => {
                  void reloadText();
                }}
              >
                {t('files.notice.reload')}
              </button>
              <button
                className="btn sm"
                disabled={saving}
                onClick={() => {
                  void save(true);
                }}
              >
                {t('files.notice.overwrite')}
              </button>
            </>
          ) : null}
        </div>
      )}
      <textarea
        className="in editor"
        id="f-ed"
        spellCheck={false}
        disabled={locked}
        aria-label={t('files.edit.label', { path })}
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value);
        }}
      />
      <div
        className="actions end"
        style={{ padding: '8px 10px', borderTop: '1px solid var(--line)' }}
      >
        <button
          className="btn ghost sm"
          onClick={() => {
            props.onDone(false);
          }}
        >
          {t('files.edit.discard')}
        </button>
        <button
          className="btn pri sm"
          disabled={locked || saving}
          onClick={() => {
            void save(false);
          }}
        >
          {saving ? t('files.edit.saving') : t('files.edit.save')}
        </button>
      </div>
    </>
  );
}
