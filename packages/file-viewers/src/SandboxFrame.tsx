// SPDX-License-Identifier: MPL-2.0
import { useLayoutEffect, useRef, useState } from 'react';
import { readTheme, type FrameTheme } from './frame.js';

/**
 * The isolated frame, for a file from outside the worktree. `sandbox=""` takes away everything the attribute can: the
 * document gets an opaque origin, no script, no form, no popup, no plug-in, no navigation of the page that holds it, no
 * access to its cookies or storage. The document itself (`frame.ts`) is static, with a policy that allows no network. No
 * `allow-*` is ever added: a host that wants to trust a file does not use this component (`external: 'inline'`).
 */
export function SandboxFrame({
  title,
  build,
}: {
  /** The accessible name of the frame. */
  title: string;
  /** The document, from the page's theme (the tokens of the host, read when the frame mounts). */
  build: (theme: FrameTheme) => string;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const [srcDoc, setSrcDoc] = useState<string | null>(null);
  useLayoutEffect(() => {
    const element = anchor.current;
    setSrcDoc(build(readTheme(element ?? document.documentElement)));
  }, [build]);
  return (
    <div ref={anchor} className="fv-frame-host">
      {srcDoc === null ? null : (
        <iframe
          className="fv-frame"
          title={title}
          sandbox=""
          referrerPolicy="no-referrer"
          srcDoc={srcDoc}
        />
      )}
    </div>
  );
}
