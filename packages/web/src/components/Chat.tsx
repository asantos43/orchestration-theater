// SPDX-License-Identifier: MPL-2.0
import { useContext } from 'react';
import { ApiContext } from '../api-context.js';
import { useSelectedScenario } from '../selected-scenario.js';
import { ChatLive } from './chat/ChatLive.js';
import type { ChatLayout } from './chat-layout.js';
import { SampleChat, SampleChat2 } from './SampleChat.js';

export type { ChatLayout } from './chat-layout.js';

export interface ChatProps {
  readonly workOn: boolean;
  readonly onToggleWork: () => void;
  /** The scenario chosen in the sidebar (`api` data mode); none: the chat waits for one. */
  readonly scenarioId?: string | undefined;
  /** The arrangement of the chat (`sample` data mode: the split screen draws the second scenario). */
  readonly layout?: ChatLayout | undefined;
  readonly onLayout?: ((layout: ChatLayout) => void) | undefined;
}

/**
 * The chat (`section.chat`), full height. On the data of the daemon (`api` data mode) it is the real
 * chat of `./chat` (P7 of docs/32); in the `sample` data mode (no session) it is the still picture of
 * the mockup, with the same DOM the fidelity comparison reads.
 */
export function Chat(props: ChatProps) {
  const session = useContext(ApiContext);
  const { selected } = useSelectedScenario();
  if (session !== undefined) {
    return (
      <ChatLive
        client={session.client}
        stores={session.stores}
        scenarioId={props.scenarioId ?? selected}
        workOn={props.workOn}
        onToggleWork={props.onToggleWork}
      />
    );
  }
  const layout = props.layout ?? 'normal';
  const onLayout = props.onLayout ?? (() => undefined);
  return (
    <>
      <SampleChat
        workOn={props.workOn}
        onToggleWork={props.onToggleWork}
        layout={layout}
        onLayout={onLayout}
      />
      <SampleChat2 onLayout={onLayout} />
    </>
  );
}
