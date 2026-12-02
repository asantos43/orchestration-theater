// SPDX-License-Identifier: MPL-2.0
import { UNREADABLE_BLOCK, cellText, safeText } from '@otheater/client';
import type { ApiPanelBlock } from '@otheater/protocol';
import '../../styles/work.css';
import { useTuiTranslate } from '../../tui-translate.js';

/**
 * Everything a plugin sends is untrusted text: it goes through {@link safeText} or {@link cellText}
 * (the same cleaning the TUI does) and is drawn as plain text, never as markup.
 */

function BlockError(props: {
  readonly source: string;
  readonly error: { readonly code: string; readonly message: string };
}) {
  const tui = useTuiTranslate();
  const code = tui(`plugins.errorCode.${props.error.code}`, { defaultValue: props.error.code });
  return (
    <p className="warn">
      {tui('plugins.block.error', {
        source: safeText(props.source),
        code,
        message: safeText(props.error.message),
      })}
    </p>
  );
}

function Cut(props: {
  readonly truncated: {
    readonly reason: string;
    readonly total: number;
    readonly kept: number;
    readonly limit: number;
  } | null;
}) {
  const tui = useTuiTranslate();
  if (props.truncated === null) return null;
  const { reason, total, kept, limit } = props.truncated;
  return (
    <p className="dim">
      {tui(reason === 'bytes' ? 'plugins.block.cutBytes' : 'plugins.block.cutRows', {
        kept,
        total,
        limit,
      })}
    </p>
  );
}

/**
 * The panel of a plugin as the mockup would draw it: a table, a list and a list of key and value
 * pairs for the data blocks, and a button for an action block. [proposta] The classes live in
 * `styles/work.css`; the mockup has no panel of a plugin.
 */
export function PanelBlock(props: {
  readonly block: ApiPanelBlock;
  readonly busy: boolean;
  readonly onAction: (action: { readonly label: string; readonly tool: string }) => void;
}) {
  const tui = useTuiTranslate();
  const { block } = props;
  if (block === UNREADABLE_BLOCK) return <p className="warn">{tui('plugins.block.unreadable')}</p>;
  switch (block.type) {
    case 'action':
      return (
        <div>
          <button
            className="btn sm"
            disabled={props.busy}
            onClick={() => {
              props.onAction({ label: block.label, tool: block.tool });
            }}
          >
            {safeText(block.label)}
          </button>{' '}
          {block.approval === 'none' ? null : (
            <small className="faint">{tui(`plugins.action.approval.${block.approval}`)}</small>
          )}
        </div>
      );
    case 'table':
      return (
        <div>
          <h4>{safeText(block.title)}</h4>
          {block.error === null ? (
            block.columns.length === 0 ? (
              <p className="dim">{tui('plugins.block.noColumns')}</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    {block.columns.map((column) => (
                      <th key={column.key}>{safeText(column.label)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.length === 0 ? (
                    <tr>
                      <td colSpan={block.columns.length} className="dim">
                        {tui('plugins.block.empty')}
                      </td>
                    </tr>
                  ) : null}
                  {block.rows.map((row, index) => (
                    <tr key={index}>
                      {block.columns.map((column) => (
                        <td key={column.key}>{cellText(row[column.key])}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          ) : (
            <BlockError source={block.source} error={block.error} />
          )}
          <Cut truncated={block.truncated} />
        </div>
      );
    case 'list':
      return (
        <div>
          <h4>{safeText(block.title)}</h4>
          {block.error === null ? (
            block.items.length === 0 ? (
              <p className="dim">{tui('plugins.block.empty')}</p>
            ) : (
              <ul>
                {block.items.map((item, index) => (
                  <li key={index}>{cellText(item)}</li>
                ))}
              </ul>
            )
          ) : (
            <BlockError source={block.source} error={block.error} />
          )}
          <Cut truncated={block.truncated} />
        </div>
      );
    case 'metrics':
      return (
        <div>
          <h4>{safeText(block.title)}</h4>
          {block.error === null ? (
            block.metrics.length === 0 ? (
              <p className="dim">{tui('plugins.block.empty')}</p>
            ) : (
              <div className="kvs">
                {block.metrics.map((metric) => (
                  <MetricRow key={metric.key} name={metric.key} value={metric.value} />
                ))}
              </div>
            )
          ) : (
            <BlockError source={block.source} error={block.error} />
          )}
          <Cut truncated={block.truncated} />
        </div>
      );
    default:
      return <p className="warn">{tui('plugins.block.unreadable')}</p>;
  }
}

function MetricRow(props: { readonly name: string; readonly value: unknown }) {
  return (
    <>
      <span className="faint">{safeText(props.name)}</span>
      <span>{cellText(props.value)}</span>
    </>
  );
}
