// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { hostWithPort, pickVpnInterface, type InterfaceInfo } from './interfaces.js';

const four = (address: string) => ({ address, family: 4 as const });
const six = (address: string) => ({ address, family: 6 as const });

const ETH: InterfaceInfo = { name: 'eth0', addresses: [four('192.168.1.20')] };
const TAILSCALE: InterfaceInfo = {
  name: 'tailscale0',
  addresses: [six('fd7a::1'), four('100.64.0.7')],
};
const WG: InterfaceInfo = { name: 'wg0', addresses: [four('10.8.0.2')] };

describe('pickVpnInterface', () => {
  it('auto: takes the one VPN interface, with its IPv4 address first', () => {
    expect(pickVpnInterface([ETH, TAILSCALE], 'auto')).toEqual({
      name: 'tailscale0',
      address: '100.64.0.7',
    });
  });

  it('auto: never takes a plain interface (an unknown name needs to be configured)', () => {
    expect(pickVpnInterface([ETH], 'auto')).toBeUndefined();
    expect(pickVpnInterface([], 'auto')).toBeUndefined();
  });

  it('auto: more than one candidate is refused, unless exactly one is in 100.64.0.0/10', () => {
    const second: InterfaceInfo = { name: 'wg1', addresses: [four('10.9.0.2')] };
    expect(pickVpnInterface([WG, second], 'auto')).toBeUndefined();
    expect(pickVpnInterface([WG, TAILSCALE], 'auto')).toEqual({
      name: 'tailscale0',
      address: '100.64.0.7',
    });
  });

  it.each([
    'tailscale0',
    'Tailscale',
    'wg0',
    'WireGuard Tunnel',
    'zt5u4abcde',
    'nordlynx',
    'utun3',
    'tun0',
  ])('auto: recognizes the name %s', (name) => {
    expect(pickVpnInterface([{ name, addresses: [four('10.1.1.1')] }], 'auto')?.name).toBe(name);
  });

  it('a configured name is taken as it is, case-insensitively, even if it is not a VPN name', () => {
    expect(pickVpnInterface([ETH, TAILSCALE], 'ETH0')).toEqual({
      name: 'eth0',
      address: '192.168.1.20',
    });
    expect(pickVpnInterface([ETH], 'tailscale0')).toBeUndefined();
  });

  it('an interface without addresses is no choice', () => {
    expect(pickVpnInterface([{ name: 'wg0', addresses: [] }], 'auto')).toBeUndefined();
    expect(pickVpnInterface([{ name: 'wg0', addresses: [] }], 'wg0')).toBeUndefined();
  });
});

describe('hostWithPort', () => {
  it('brackets an IPv6 address', () => {
    expect(hostWithPort('100.64.0.7', 7443)).toBe('100.64.0.7:7443');
    expect(hostWithPort('fd7a::1', 7443)).toBe('[fd7a::1]:7443');
  });
});
