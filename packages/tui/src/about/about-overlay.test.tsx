// SPDX-License-Identifier: MPL-2.0
import { Box } from 'ink';
import { cleanup, render } from 'ink-testing-library';
import type { i18n as I18nInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { plain, waitFor } from '../ink.test-support.js';
import { createTuiI18n, loadTuiCatalogs } from '../locale.js';
import type { OpenCommand } from '../open-url.js';
import { AboutOverlay, type AboutOverlayProps } from './about-overlay.js';
import { Splash, type SplashProps } from './splash.js';
import { CREDITS, DOCS_URL, REPO_URL } from './info.js';

/**
 * The window "Sobre o OTheater" and the splash of the start (N404) over `ink-testing-library`: what
 * they show, and the keys `r`, `d` and `c` of the window. No browser is opened: the opening is a fake.
 */

afterEach(cleanup);

let i18n: I18nInstance;
beforeAll(async () => {
  i18n = await createTuiI18n('en', loadTuiCatalogs());
});

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 30));

function fakeOpen(works = true): {
  commands: OpenCommand[];
  open: NonNullable<AboutOverlayProps['open']>;
} {
  const commands: OpenCommand[] = [];
  return {
    commands,
    open: {
      environment: { platform: 'linux', env: {} },
      run: (command) => {
        commands.push(command);
        return Promise.resolve(works);
      },
    },
  };
}

function mountOverlay(
  screen: { columns: number; rows: number },
  props: Partial<AboutOverlayProps> = {},
) {
  const view = render(
    <I18nextProvider i18n={i18n}>
      <Box width={screen.columns} height={screen.rows}>
        <AboutOverlay
          screen={screen}
          about={{ art: 'auto', color: 'mono' }}
          daemonVersion="0.0.0"
          address="127.0.0.1:7420"
          closeKey="Esc"
          paletteKey="Alt+K"
          {...props}
        />
      </Box>
    </I18nextProvider>,
  );
  const frame = (): string => plain(view.lastFrame() ?? '');
  const wait = (text: string | RegExp) =>
    waitFor(
      () => {
        const current = frame();
        return (typeof text === 'string' ? current.includes(text) : text.test(current))
          ? current
          : undefined;
      },
      `the text ${String(text)} (last frame: ${frame()})`,
    );
  const press = async (keys: string): Promise<void> => {
    await settle();
    view.stdin.write(keys);
    await settle();
  };
  return { frame, wait, press };
}

describe('AboutOverlay', () => {
  it('at 100x42 it shows the wide curtain, the version, the licence, the credits and the links', async () => {
    const { frame, wait } = mountOverlay({ columns: 100, rows: 42 });
    const text = await wait('About OTheater');
    expect(text).toContain('Version and build');
    // The sign of the curtain (the thick OTHEATER) and the line under it.
    expect(frame()).toContain('█');
    expect(frame()).toContain('Orchestration Theater');
    expect(frame()).toContain('127.0.0.1:7420');
    expect(frame()).toContain('MPL-2.0');
    expect(frame()).toContain(
      CREDITS.slice(0, 5)
        .map((c) => `${c.name} ${c.version}`)
        .join(' · '),
    );
    expect(frame()).toContain(REPO_URL);
    expect(frame()).toContain(DOCS_URL);
    expect(frame()).toContain('Esc closes');
    expect(frame()).toContain('r repository');
    expect(frame()).toContain('d documentation');
    expect(frame()).toContain('c full credits');
  });

  it('on a narrow screen it takes the compact curtain and the short footer', async () => {
    const { frame, wait } = mountOverlay({ columns: 70, rows: 42 });
    await wait('About OTheater');
    expect(frame()).toContain('r repo');
    expect(frame()).toContain('c credits');
    expect(frame()).not.toContain(DOCS_URL);
  });

  it('r and d open the repository and the documentation, and say how', async () => {
    const { commands, open } = fakeOpen();
    const { wait, press } = mountOverlay({ columns: 100, rows: 42 }, { open });
    await wait('About OTheater');
    await press('r');
    await wait('Opened with xdg-open.');
    expect(commands.map((c) => c.args)).toEqual([[REPO_URL]]);
    await press('d');
    await waitFor(() => commands.length === 2 || undefined, 'the second opening');
    expect(commands[1]?.args).toEqual([DOCS_URL]);
  });

  it('a link that cannot be opened is told in the window', async () => {
    const { open } = fakeOpen(false);
    const { wait, press } = mountOverlay({ columns: 100, rows: 42 }, { open });
    await wait('About OTheater');
    await press('r');
    await wait('Could not open it (xdg-open).');
  });

  it('over SSH the browser is not opened and the window says so', async () => {
    const { commands, open } = fakeOpen();
    const { wait, press } = mountOverlay(
      { columns: 100, rows: 42 },
      { open: { ...open, environment: { platform: 'linux', env: { SSH_CONNECTION: '1 2 3 4' } } } },
    );
    await wait('About OTheater');
    await press('r');
    await wait('Over SSH the browser would open on the other machine');
    expect(commands).toEqual([]);
  });

  it('c shows every dependency with its licence, and c again goes back', async () => {
    const { frame, wait, press } = mountOverlay({ columns: 100, rows: 42 });
    await wait('About OTheater');
    await press('c');
    await wait('Credits and licenses');
    for (const credit of CREDITS) expect(frame()).toContain(credit.name);
    expect(frame()).toContain('back');
    await press('c');
    await wait('Version and build');
  });
});

describe('Splash', () => {
  function mountSplash(props: Partial<SplashProps> = {}) {
    const done: number[] = [];
    const view = render(
      <I18nextProvider i18n={i18n}>
        <Splash
          columns={100}
          rows={42}
          about={{ art: 'auto', color: 'mono', splashSeconds: 1 }}
          daemon={{ kind: 'online', version: '0.0.0' }}
          onDone={() => {
            done.push(Date.now());
          }}
          {...props}
        />
      </I18nextProvider>,
    );
    const frame = (): string => plain(view.lastFrame() ?? '');
    return { done, frame, stdin: view.stdin };
  }

  it('shows the curtain, the versions, the state of the daemon, the bar and the hint', () => {
    const { frame } = mountSplash();
    const text = frame();
    expect(text).toContain('█');
    expect(text).toContain('OTheater 0.0.0 · daemon 0.0.0 ● connected');
    expect(text).toContain('░');
    expect(text).toContain('closes in 1 s · any key continues');
  });

  it('says it is connecting, or that there is no daemon', () => {
    expect(mountSplash({ daemon: { kind: 'connecting' } }).frame()).toContain('● connecting');
    expect(mountSplash({ daemon: { kind: 'offline' } }).frame()).toContain('● no daemon');
  });

  it('any key ends it', async () => {
    const { done, stdin } = mountSplash({
      about: { art: 'auto', color: 'mono', splashSeconds: 30 },
    });
    await settle();
    stdin.write('x');
    await settle();
    expect(done.length).toBeGreaterThanOrEqual(1);
  });

  it('it ends by itself when the time is up, once', async () => {
    const { done } = mountSplash();
    await waitFor(() => done.length > 0 || undefined, 'the end of the splash', 5000);
    await settle();
    expect(done).toHaveLength(1);
  });
});
