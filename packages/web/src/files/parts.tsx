// SPDX-License-Identifier: MPL-2.0
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react';

/*
 * The pieces of the Files tab that the `sample` screen and the `api` screen share, with the DOM of
 * the mockup (docs/framework-ideas/mockup/app.html, "4. ARQUIVOS"): a row of the tree, the `seg`
 * control and the frame of the viewer.
 */

/** `--d` is the depth of the row; the mockup's `style="--d:N"`. */
const depthStyle = (depth: number): CSSProperties => ({ ['--d' as string]: depth });

export function TreeButton(props: {
  readonly depth: number;
  readonly glyph?: string;
  readonly name: string;
  readonly on?: boolean;
  readonly more?: boolean;
  readonly badge?: ReactNode;
  readonly onClick: () => void;
}) {
  const classes = ['tr', props.on === true ? 'on' : '', props.more === true ? 'more' : '']
    .filter((c) => c !== '')
    .join(' ');
  return (
    <button className={classes} style={depthStyle(props.depth)} onClick={props.onClick}>
      <span className="gl">{props.glyph ?? ''}</span>
      <span>{props.name}</span>
      {props.badge}
    </button>
  );
}

/** The `seg` of the mockup: buttons of which one is `on`. */
export function Seg<Value extends string>(props: {
  readonly items: readonly (readonly [Value, string])[];
  readonly current: Value;
  readonly onPick: (value: Value) => void;
}) {
  return (
    <div className="seg">
      {props.items.map(([value, label]) => (
        <button
          key={value}
          className={value === props.current ? 'on' : undefined}
          onClick={() => {
            props.onPick(value);
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/**
 * `.viewer`: the header (path, meta badge, then the controls at the right) and the body. `controls`
 * come after the spacer.
 */
export function ViewerFrame(props: {
  readonly path: string;
  readonly meta: ReactNode;
  readonly controls: ReactNode;
  readonly children: ReactNode;
  /** The body takes the keyboard: the selection shortcut (Ctrl+Shift+L) lives here. */
  readonly onBodyKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
}) {
  return (
    <div className="viewer">
      <div className="viewer-h">
        <b className="mono" style={{ fontSize: '12.5px', overflowWrap: 'anywhere' }}>
          {props.path}
        </b>
        {props.meta}
        <span className="sp"></span>
        {props.controls}
      </div>
      <div
        className="viewer-b"
        {...(props.onBodyKeyDown === undefined
          ? {}
          : { tabIndex: -1, onKeyDownCapture: props.onBodyKeyDown })}
      >
        {props.children}
      </div>
    </div>
  );
}

/** The two columns of the tab: the tree at the left, the viewer at the right. */
export function FilesLayout(props: { readonly tree: ReactNode; readonly view: ReactNode }) {
  return (
    <div className="traj">
      <div
        className="tree card"
        id="f-tree"
        style={{ padding: '8px', margin: 0, alignSelf: 'start' }}
      >
        {props.tree}
      </div>
      <div id="f-view" style={{ minWidth: 0 }}>
        {props.view}
      </div>
    </div>
  );
}
