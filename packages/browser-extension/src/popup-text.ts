// SPDX-License-Identifier: MPL-2.0
import type { LinkState } from './link.js';

/**
 * The words of the popup, in the two languages of the product (Phase 12, P17 part a). [proposta] The
 * popup is plain HTML, outside the i18n of the web app, so it carries its own small table: Brazilian
 * Portuguese when the browser's language is Portuguese, English otherwise.
 */
export type Language = 'en' | 'pt-BR';

export function languageOf(browserLanguage: string): Language {
  return browserLanguage.toLowerCase().startsWith('pt') ? 'pt-BR' : 'en';
}

export interface Words {
  readonly address: string;
  readonly code: string;
  readonly codeHint: string;
  readonly pair: string;
  readonly stop: string;
  readonly resume: string;
  readonly unpair: string;
  readonly share: string;
  readonly unshare: string;
  readonly indicate: string;
  readonly indicateOff: string;
  readonly stoppedHint: string;
  readonly runningHint: string;
  readonly state: Readonly<Record<LinkState, string>>;
}

const EN: Words = {
  address: 'Daemon address',
  code: 'Pairing code (six digits)',
  codeHint: 'Get the code with: ot extension pair-code',
  pair: 'Pair',
  stop: 'Stop',
  resume: 'Resume',
  unpair: 'Unpair',
  share: 'Share this tab with the agent',
  unshare: 'Stop sharing this tab',
  indicate: 'Indicate an element to the agent',
  indicateOff: 'Cancel indicating',
  stoppedHint: 'The agent is stopped: it has no tab in this browser.',
  runningHint: 'Press Stop (or the shortcut) to take the browser back at once.',
  state: {
    unpaired: 'Not paired',
    connecting: 'Connecting to the daemon...',
    connected: 'Connected to the daemon',
    waiting: 'Waiting for the daemon (trying again)',
    revoked: 'The daemon revoked this extension',
    unverified: 'Daemon not verified: the token was not sent. Pair again if the daemon changed.',
  },
};

const PT: Words = {
  address: 'Endereço do daemon',
  code: 'Código de pareamento (seis dígitos)',
  codeHint: 'Peça o código com: ot extension pair-code',
  pair: 'Parear',
  stop: 'Parar',
  resume: 'Retomar',
  unpair: 'Desparear',
  share: 'Compartilhar esta aba com o agente',
  unshare: 'Parar de compartilhar esta aba',
  indicate: 'Indicar um elemento ao agente',
  indicateOff: 'Cancelar a indicação',
  stoppedHint: 'O agente está parado: não tem nenhuma aba neste navegador.',
  runningHint: 'Aperte Parar (ou o atalho) para retomar o navegador na hora.',
  state: {
    unpaired: 'Não pareado',
    connecting: 'Conectando ao daemon...',
    connected: 'Conectado ao daemon',
    waiting: 'Esperando o daemon (tentando de novo)',
    revoked: 'O daemon revogou esta extensão',
    unverified: 'Daemon não verificado: o token não foi enviado. Pareie de novo se o daemon mudou.',
  },
};

export function wordsFor(language: Language): Words {
  return language === 'pt-BR' ? PT : EN;
}
