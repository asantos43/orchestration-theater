// SPDX-License-Identifier: MPL-2.0
import { useState, type ReactNode } from 'react';

export type BadgeTone = '' | 'ok' | 'warn' | 'err' | 'info' | 'run';

/** `<span class="badge ok">`: the small label of the mockup. */
export function Badge(props: { readonly tone?: BadgeTone; readonly children: ReactNode }) {
  const tone = props.tone ?? '';
  return <span className={tone === '' ? 'badge' : `badge ${tone}`}>{props.children}</span>;
}

/** The switch of the mockup: a button that flips its `on` class. The state is local to the screen. */
export function Switch(props: { readonly initial: boolean; readonly label: string }) {
  const [on, setOn] = useState(props.initial);
  return (
    <button
      className={on ? 'switch on' : 'switch'}
      aria-label={props.label}
      style={{ verticalAlign: 'middle' }}
      onClick={() => {
        setOn(!on);
      }}
    ></button>
  );
}
