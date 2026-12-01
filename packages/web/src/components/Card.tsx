// SPDX-License-Identifier: MPL-2.0
import type { CSSProperties, MouseEvent, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useLayout, useLayoutStore } from '../context.js';

export interface CardProps {
  /** The id kept in `collapsedSections` of the layout (1 to 64 characters). */
  readonly id: string;
  readonly title: ReactNode;
  /** The grey text at the right of the title (`<span class="r">`). */
  readonly aside?: ReactNode;
  /** Extra classes of the card (`dag`). */
  readonly className?: string;
  /** Extra classes of the body (`tw`, the scrolling table). */
  readonly bodyClassName?: string;
  readonly style?: CSSProperties;
  readonly children: ReactNode;
}

/**
 * The collapsible card of the mockup: `.card > h3 + .cb`. Clicking the title flips it, except on
 * a button, a select or a switch inside the title. What is collapsed is kept in the layout.
 */
export function Card(props: CardProps) {
  const layout = useLayout();
  const store = useLayoutStore();
  const closed = layout.collapsedSections.includes(props.id);
  const classes = ['card', props.className, closed ? 'closed' : undefined]
    .filter((c) => c !== undefined)
    .join(' ');
  const body = props.bodyClassName === undefined ? 'cb' : `cb ${props.bodyClassName}`;
  const toggle = (event: MouseEvent<HTMLHeadingElement>) => {
    if ((event.target as Element).closest('button,select,.switch') !== null) return;
    store.setSectionCollapsed(props.id);
  };
  return (
    <div className={classes} {...(props.style === undefined ? {} : { style: props.style })}>
      <h3 onClick={toggle}>
        <span className="chev">▾</span>
        {props.title}
        {props.aside === undefined ? null : <span className="r">{props.aside}</span>}
      </h3>
      <div className={body}>{props.children}</div>
    </div>
  );
}

/** "Expand all" and "Collapse all" of a pane: they act on the cards it lists. */
export function CardsToolbar(props: { readonly ids: readonly string[] }) {
  const { t } = useTranslation();
  const layout = useLayout();
  const store = useLayoutStore();
  const set = (collapse: boolean) => {
    const others = layout.collapsedSections.filter((id) => !props.ids.includes(id));
    store.update({ collapsedSections: collapse ? [...others, ...props.ids] : others });
  };
  return (
    <div className="toolbar">
      <button
        className="btn ghost sm"
        data-cards="open"
        onClick={() => {
          set(false);
        }}
      >
        {t('cards.expandAll')}
      </button>
      <button
        className="btn ghost sm"
        data-cards="close"
        onClick={() => {
          set(true);
        }}
      >
        {t('cards.collapseAll')}
      </button>
    </div>
  );
}
