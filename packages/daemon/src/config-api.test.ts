// SPDX-License-Identifier: MPL-2.0
import { InvalidInput } from '@otheater/core';
import { describe, expect, it } from 'vitest';
import {
  API_PAIR_THROTTLE_MODES,
  API_PROXY_LISTENER_MODES,
  API_REMOTE_DEVICE_SCOPES,
  API_REMOTE_MODES,
  API_TOKEN_MODES,
  parseConfig,
} from './config.js';

describe('parseConfig, the api block (P3 of docs/17)', () => {
  it('defaults: auto port, persistent token, remote off, no CORS origin, 1 MiB body', () => {
    expect(parseConfig('').api).toEqual({
      port: 'auto',
      token: 'persistent',
      remote: 'off',
      vpn_interface: 'auto',
      vpn: { port: 7443, hosts: [], cert_validity: 315_360_000_000 },
      proxy: { forwarded_proto: 'require', port: 'auto', listener: 'dedicated' },
      pair: {
        ttl: 120_000,
        max_attempts: 5,
        max_devices: 16,
        throttle: 'window',
        throttle_max: 10,
        throttle_window: 60_000,
      },
      remote_owner_token: 'refuse',
      remote_device_scope: 'use',
      remote_device_idle_expiry: 7_776_000_000,
      cors: { origins: [] },
      max_body_bytes: 1_048_576,
      rejection_events: { every: 10_000 },
      idempotency_ttl: 86_400_000,
      idempotency_max_entries: 10_000,
      max_json_depth: 64,
      sse: {
        buffer_events: 1000,
        heartbeat: 15_000,
        retry: 2000,
        max_streams: 32,
        lagged_events: { every: 10_000 },
      },
      chat: {
        ticket_ttl: 30_000,
        heartbeat: 30_000,
        close_grace: 2000,
        max_message_bytes: 1_048_576,
        max_pending_pongs: 60,
        state_interval: 1000,
        resume_window: 250,
        client_id_dedupe: 'on',
        client_id_window: 600_000,
        client_id_max: 1000,
        max_tickets: 64,
        max_sockets: 32,
        max_queued_messages: 256,
      },
    });
  });

  it('takes a fixed port from 1024 to 65535 or auto, and nothing else', () => {
    expect(parseConfig('api:\n  port: 1024\n').api.port).toBe(1024);
    expect(parseConfig('api:\n  port: 65535\n').api.port).toBe(65535);
    expect(parseConfig('api:\n  port: auto\n').api.port).toBe('auto');
    for (const bad of ['80', '65536', '1.5', 'random', 'null']) {
      expect(() => parseConfig(`api:\n  port: ${bad}\n`)).toThrow(/api\.port/);
    }
  });

  it('lists the token modes and rejects any other word', () => {
    expect(API_TOKEN_MODES).toEqual(['persistent', 'per_start']);
    for (const mode of API_TOKEN_MODES) {
      expect(parseConfig(`api:\n  token: ${mode}\n`).api.token).toBe(mode);
    }
    expect(() => parseConfig('api:\n  token: forever\n')).toThrow(/api\.token/);
  });

  it('accepts the remote modes off, vpn and proxy, and rejects any other word', () => {
    expect(API_REMOTE_MODES).toEqual(['off', 'vpn', 'proxy']);
    expect(parseConfig('api:\n  remote: off\n').api.remote).toBe('off');
    expect(parseConfig('api:\n  remote: vpn\n').api.remote).toBe('vpn');
    expect(() => parseConfig('api:\n  remote: public\n')).toThrow(/api\.remote/);
  });

  it('asks for api.proxy.public_url when the mode is proxy, and takes only an https origin', () => {
    expect(() => parseConfig('api:\n  remote: proxy\n')).toThrow(/public_url/);
    const ok = parseConfig(
      'api:\n  remote: proxy\n  proxy:\n    public_url: https://ot.example.com\n',
    ).api;
    expect(ok.proxy).toEqual({
      public_url: 'https://ot.example.com',
      forwarded_proto: 'require',
      port: 'auto',
      listener: 'dedicated',
    });
    for (const bad of [
      'http://ot.example.com',
      'https://ot.example.com/path',
      'ot.example.com',
      '"https://ot.example.com/"',
    ]) {
      expect(() => parseConfig(`api:\n  proxy:\n    public_url: ${bad}\n`)).toThrow(/public_url/);
    }
    expect(
      parseConfig('api:\n  proxy:\n    forwarded_proto: ignore\n').api.proxy.forwarded_proto,
    ).toBe('ignore');
    expect(() => parseConfig('api:\n  proxy:\n    forwarded_proto: maybe\n')).toThrow(
      /forwarded_proto/,
    );
  });

  it('takes api.vpn_interface as auto or a name, and refuses an empty or a path-like one', () => {
    expect(parseConfig('api:\n  vpn_interface: tailscale0\n').api.vpn_interface).toBe('tailscale0');
    expect(parseConfig('api:\n  vpn_interface: "Wi-Fi 2"\n').api.vpn_interface).toBe('Wi-Fi 2');
    for (const bad of ['""', '"a/b"', '"a\\\\b"']) {
      expect(() => parseConfig(`api:\n  vpn_interface: ${bad}\n`)).toThrow(/vpn_interface/);
    }
  });

  it('takes the api.vpn keys: a fixed or auto port, extra hosts and the validity of the certificate', () => {
    const vpn = parseConfig(
      'api:\n  vpn:\n    port: auto\n    hosts: [host.tailnet.ts.net, 100.64.0.7]\n    cert_validity: 30d\n',
    ).api.vpn;
    expect(vpn).toEqual({
      port: 'auto',
      hosts: ['host.tailnet.ts.net', '100.64.0.7'],
      cert_validity: 2_592_000_000,
    });
    expect(() => parseConfig('api:\n  vpn:\n    port: 80\n')).toThrow(/port/);
    for (const bad of ['"host:7443"', '"https://host"', '"a b"', '""']) {
      expect(() => parseConfig(`api:\n  vpn:\n    hosts: [${bad}]\n`)).toThrow(/hosts/);
    }
    expect(() => parseConfig('api:\n  vpn:\n    cert_validity: 0s\n')).toThrow(/cert_validity/);
  });

  it('takes the api.pair keys and api.remote_owner_token', () => {
    expect(
      parseConfig('api:\n  pair:\n    ttl: 30s\n    max_attempts: 3\n    max_devices: 2\n').api
        .pair,
    ).toEqual({
      ttl: 30_000,
      max_attempts: 3,
      max_devices: 2,
      throttle: 'window',
      throttle_max: 10,
      throttle_window: 60_000,
    });
    for (const bad of ['ttl: 0s', 'max_attempts: 0', 'max_attempts: 21', 'max_devices: 0']) {
      expect(() => parseConfig(`api:\n  pair:\n    ${bad}\n`)).toThrow(/pair/);
    }
    expect(parseConfig('api:\n  remote_owner_token: accept\n').api.remote_owner_token).toBe(
      'accept',
    );
    expect(() => parseConfig('api:\n  remote_owner_token: maybe\n')).toThrow(/remote_owner_token/);
  });

  it('takes api.pair.throttle as window or off, with a max and a window (P21c)', () => {
    expect(API_PAIR_THROTTLE_MODES).toEqual(['window', 'off']);
    const pair = parseConfig(
      'api:\n  pair:\n    throttle: off\n    throttle_max: 3\n    throttle_window: 5m\n',
    ).api.pair;
    expect(pair).toMatchObject({ throttle: 'off', throttle_max: 3, throttle_window: 300_000 });
    for (const bad of [
      'throttle: always',
      'throttle_max: 0',
      'throttle_max: 1001',
      'throttle_window: 0s',
      'throttle_window: soon',
    ]) {
      expect(() => parseConfig(`api:\n  pair:\n    ${bad}\n`), bad).toThrow(/pair/);
    }
  });

  it('takes api.remote_device_idle_expiry as a duration or off (P21c)', () => {
    expect(parseConfig('api:\n  remote_device_idle_expiry: 30d\n').api).toMatchObject({
      remote_device_idle_expiry: 2_592_000_000,
    });
    expect(parseConfig('api:\n  remote_device_idle_expiry: off\n').api).toMatchObject({
      remote_device_idle_expiry: null,
    });
    for (const bad of ['0', '0s', 'never', '-1d']) {
      expect(() => parseConfig(`api:\n  remote_device_idle_expiry: ${bad}\n`), bad).toThrow(
        /remote_device_idle_expiry/,
      );
    }
  });

  it('takes api.remote_device_scope as use, operate or full, and nothing else (P21a)', () => {
    expect(API_REMOTE_DEVICE_SCOPES).toEqual(['use', 'operate', 'full']);
    for (const scope of API_REMOTE_DEVICE_SCOPES) {
      expect(parseConfig(`api:\n  remote_device_scope: ${scope}\n`).api.remote_device_scope).toBe(
        scope,
      );
    }
    expect(() => parseConfig('api:\n  remote_device_scope: owner\n')).toThrow(
      /remote_device_scope/,
    );
  });

  it('takes api.proxy.listener and api.proxy.port: dedicated or shared, auto or a port from 1024 (P21a)', () => {
    expect(API_PROXY_LISTENER_MODES).toEqual(['dedicated', 'shared']);
    const proxy = parseConfig('api:\n  proxy:\n    listener: shared\n    port: 8443\n').api.proxy;
    expect(proxy.listener).toBe('shared');
    expect(proxy.port).toBe(8443);
    expect(() => parseConfig('api:\n  proxy:\n    listener: both\n')).toThrow(/listener/);
    for (const bad of ['80', '70000', 'any']) {
      expect(() => parseConfig(`api:\n  proxy:\n    port: ${bad}\n`)).toThrow(/port/);
    }
  });

  it('takes a list of origins, and rejects a path, a wildcard or a bare host', () => {
    expect(
      parseConfig(
        'api:\n  cors:\n    origins:\n      - https://app.example\n      - http://localhost:5173\n',
      ).api.cors.origins,
    ).toEqual(['https://app.example', 'http://localhost:5173']);
    for (const bad of [
      '"*"',
      'https://app.example/path',
      'app.example',
      '"https://app.example/"',
    ]) {
      expect(() => parseConfig(`api:\n  cors:\n    origins: [${bad}]\n`)).toThrow(InvalidInput);
    }
  });

  it('takes max_body_bytes as a positive integer', () => {
    expect(parseConfig('api:\n  max_body_bytes: 4096\n').api.max_body_bytes).toBe(4096);
    for (const bad of ['0', '-1', '1.5', '"1MB"']) {
      expect(() => parseConfig(`api:\n  max_body_bytes: ${bad}\n`)).toThrow(/max_body_bytes/);
    }
  });

  it('takes the window of the rejection events as a duration and rejects zero or a bare number', () => {
    expect(parseConfig('api:\n  rejection_events:\n    every: 30s\n').api.rejection_events).toEqual(
      {
        every: 30_000,
      },
    );
    for (const bad of ['0s', '"soon"', '5']) {
      expect(() => parseConfig(`api:\n  rejection_events:\n    every: ${bad}\n`)).toThrow(
        /rejection_events/,
      );
    }
  });

  it('keeps sse.buffer_events and rejects unknown keys of the block', () => {
    expect(parseConfig('api:\n  sse:\n    buffer_events: 5\n').api.sse.buffer_events).toBe(5);
    expect(() => parseConfig('api:\n  host: 0.0.0.0\n')).toThrow(/host/);
    expect(() => parseConfig('api:\n  cors:\n    allow_all: true\n')).toThrow(/allow_all/);
  });

  it('takes the api.chat keys: durations for ticket_ttl, heartbeat, close_grace, state_interval and resume_window, integers for the rest', () => {
    const yaml =
      'api:\n  chat:\n    ticket_ttl: 10s\n    heartbeat: 5s\n    close_grace: 500ms\n    max_message_bytes: 4096\n    max_pending_pongs: 3\n    state_interval: 250ms\n    resume_window: 100ms\n';
    expect(parseConfig(yaml).api.chat).toEqual({
      ticket_ttl: 10_000,
      heartbeat: 5000,
      close_grace: 500,
      max_message_bytes: 4096,
      max_pending_pongs: 3,
      state_interval: 250,
      resume_window: 100,
      client_id_dedupe: 'on',
      client_id_window: 600_000,
      client_id_max: 1000,
      max_tickets: 64,
      max_sockets: 32,
      max_queued_messages: 256,
    });
    for (const bad of [
      'ticket_ttl: 0s',
      'heartbeat: 5',
      'max_message_bytes: 0',
      'max_pending_pongs: 1.5',
      'state_interval: 0s',
      'resume_window: 0s',
    ]) {
      expect(() => parseConfig(`api:\n  chat:\n    ${bad}\n`)).toThrow(/chat/);
    }
    expect(() => parseConfig('api:\n  chat:\n    token: x\n')).toThrow(/token/);
  });

  it('takes the clientId keys of the chat (N461): a mode, a window and a size, and nothing else', () => {
    const yaml =
      'api:\n  chat:\n    client_id_dedupe: off\n    client_id_window: 30s\n    client_id_max: 5\n';
    expect(parseConfig(yaml).api.chat).toMatchObject({
      client_id_dedupe: 'off',
      client_id_window: 30_000,
      client_id_max: 5,
    });
    for (const bad of [
      'client_id_dedupe: maybe',
      'client_id_dedupe: true',
      'client_id_window: 0s',
      'client_id_window: 30',
      'client_id_max: 0',
      'client_id_max: 1.5',
    ]) {
      expect(() => parseConfig(`api:\n  chat:\n    ${bad}\n`)).toThrow(/chat/);
    }
  });
});
