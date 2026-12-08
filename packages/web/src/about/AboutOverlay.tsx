// SPDX-License-Identifier: MPL-2.0
import { readSurface } from '../surface.js';
import { AboutScreen } from './AboutScreen.js';

/**
 * The About screen as an overlay of the web app (Phase 13, P12): the palette (`help.about`) and the
 * link in the footer of the Help open it. A click outside the screen closes it, as in the palette.
 * It mounts when it opens, so the curtain runs (or not, by `web.about.curtain`) each time.
 */
export function AboutOverlay(props: { readonly onClose: () => void }) {
  const surface = readSurface(window.location.search);
  return (
    <div
      className="sob-ovl"
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
    >
      <AboutScreen layout="overlay" surface={surface} onClose={props.onClose} />
    </div>
  );
}
