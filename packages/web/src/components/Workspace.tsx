// SPDX-License-Identifier: MPL-2.0
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useLayout, useTabRegistry } from '../context.js';
import { PlusIcon, WorkCloseIcon } from './icons.js';

export interface WorkspaceProps {
  /** The id of the tab that shows, or `undefined` when there is none. */
  readonly active: string | undefined;
  readonly onActivate: (id: string) => void;
  readonly onClose: (id: string) => void;
  readonly onOpen: (id: string) => void;
  readonly onRestoreDefaults: () => void;
  /** The button that hides the whole panel (Ctrl+\). */
  readonly onHide: () => void;
}

/** The work area of the mockup (`section.work`): the tab strip, the "open tab" menu and the panes. */
export function Workspace(props: WorkspaceProps) {
  const { t } = useTranslation();
  const layout = useLayout();
  const registry = useTabRegistry();
  const [menuOpen, setMenuOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);

  // Only the tabs the registry knows are drawn; an id kept in the layout that nobody registers is
  // left alone in the record (a plugin that is not installed today may be tomorrow).
  const open = layout.openTabs.flatMap((id) => {
    const definition = registry.get(id);
    return definition === undefined ? [] : [definition];
  });

  useEffect(() => {
    if (!menuOpen) return undefined;
    const close = (event: Event) => {
      if (
        menu.current !== null &&
        event.target instanceof Node &&
        menu.current.contains(event.target)
      ) {
        return;
      }
      setMenuOpen(false);
    };
    document.addEventListener('click', close);
    return () => {
      document.removeEventListener('click', close);
    };
  }, [menuOpen]);

  const onTabClick = (id: string) => (event: MouseEvent<HTMLButtonElement>) => {
    if ((event.target as Element).classList.contains('x')) props.onClose(id);
    else props.onActivate(id);
  };
  const onTabAux = (id: string) => (event: MouseEvent<HTMLButtonElement>) => {
    if (event.button === 1) props.onClose(id);
  };

  return (
    <section className="work">
      <nav className="wtabs" id="wtabs">
        <div className="wtl" id="wtl">
          {open.map((tab) => (
            <button
              key={tab.id}
              className={tab.id === props.active ? 'wtab on' : 'wtab'}
              data-tab={tab.id}
              onClick={onTabClick(tab.id)}
              onAuxClick={onTabAux(tab.id)}
            >
              <span>{t(tab.labelKey)}</span>
              <span className="x" title={t('tabs.close')}>
                ×
              </span>
            </button>
          ))}
        </div>
        <div className={menuOpen ? 'menu open' : 'menu'} id="menu-add" ref={menu}>
          <button
            className="ib"
            title={t('tabs.open')}
            onClick={() => {
              setMenuOpen(!menuOpen);
            }}
          >
            <PlusIcon />
          </button>
          <div className="menu-pop" id="menu-pop">
            <div className="hd">{t('tabs.open')}</div>
            {registry.list().map((tab) => {
              const isOpen = layout.openTabs.includes(tab.id);
              return (
                <button
                  key={tab.id}
                  data-open={tab.id}
                  disabled={isOpen}
                  onClick={() => {
                    setMenuOpen(false);
                    props.onOpen(tab.id);
                  }}
                >
                  {t(tab.labelKey)}
                  {isOpen ? (
                    <span className="faint" style={{ marginLeft: 'auto' }}>
                      {t('tabs.isOpen')}
                    </span>
                  ) : null}
                </button>
              );
            })}
            <div className="hd">{t('tabs.panel')}</div>
            <button
              data-reset
              onClick={() => {
                setMenuOpen(false);
                props.onRestoreDefaults();
              }}
            >
              {t('tabs.restoreDefaults')}
            </button>
          </div>
        </div>
        <button className="ib" id="work-close" title={t('tabs.hidePanel')} onClick={props.onHide}>
          <WorkCloseIcon />
        </button>
      </nav>

      <div className="wbody">
        <div className={open.length === 0 ? 'empty on' : 'empty'} id="empty">
          <div>
            <b>{t('tabs.emptyTitle')}</b>
            <div className="faint" style={{ fontSize: '12.5px' }}>
              {t('tabs.emptyHint')}
            </div>
            <div className="opts" id="empty-opts">
              {registry.list().map((tab) => (
                <button
                  key={tab.id}
                  className="btn sm"
                  data-open={tab.id}
                  onClick={() => {
                    props.onOpen(tab.id);
                  }}
                >
                  {t(tab.labelKey)}
                </button>
              ))}
            </div>
          </div>
        </div>
        {open.map(({ id, Pane }) => (
          <div key={id} className={id === props.active ? 'pane on' : 'pane'} data-pane={id}>
            <Pane />
          </div>
        ))}
      </div>
    </section>
  );
}
