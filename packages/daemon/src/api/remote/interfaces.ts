// SPDX-License-Identifier: MPL-2.0
import { networkInterfaces } from 'node:os';

/**
 * The network interfaces, as the daemon sees them to find the VPN (Phase 12, P18a). [proposta] The
 * source is a port (`InterfaceLister`) so a test hands in a table and never touches the real network
 * of the machine; the real one reads `os.networkInterfaces()`.
 */

export interface InterfaceAddress {
  readonly address: string;
  readonly family: 4 | 6;
}

export interface InterfaceInfo {
  readonly name: string;
  readonly addresses: readonly InterfaceAddress[];
}

export type InterfaceLister = () => readonly InterfaceInfo[];

/** The interfaces of this machine, without the loopback ones and without the link-local IPv6 addresses. */
export const systemInterfaces: InterfaceLister = () => {
  const out: InterfaceInfo[] = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    const addresses: InterfaceAddress[] = [];
    for (const entry of list ?? []) {
      if (entry.internal) continue;
      const family = entry.family === 'IPv4' ? 4 : 6;
      if (family === 6 && /^fe80:/i.test(entry.address)) continue;
      addresses.push({ address: entry.address, family });
    }
    if (addresses.length > 0) out.push({ name, addresses });
  }
  return out;
};

/**
 * The names `api.vpn_interface: auto` recognizes: Tailscale (`tailscale0`, `Tailscale` on Windows),
 * WireGuard (`wg0`, `WireGuard ...`), ZeroTier (`zt...`), NordLynx, and the generic `tun`/`utun`.
 * [proposta] A closed list: anything else needs `api.vpn_interface` to say the name.
 */
const VPN_NAME = /^(tailscale|wg\d|wireguard|zt|nordlynx|u?tun\d)/i;

/** `100.64.0.0/10` (carrier-grade NAT), the range Tailscale hands out. */
function isCarrierGradeNat(address: string): boolean {
  const [a, b] = address.split('.').map(Number);
  return a === 100 && b !== undefined && b >= 64 && b <= 127;
}

export interface VpnChoice {
  readonly name: string;
  /** The address the daemon listens on: one address of the interface, never a wildcard. */
  readonly address: string;
}

function addressOf(info: InterfaceInfo): string | undefined {
  const four = info.addresses.find((entry) => entry.family === 4);
  return (four ?? info.addresses[0])?.address;
}

/**
 * The interface the VPN listener binds to, or `undefined` (the caller says `no_interface`).
 * `configured` is `api.vpn_interface`: a name (case-insensitive) is taken as it is; `auto` looks for a
 * VPN interface by name. [proposta] When `auto` finds more than one candidate the answer is none (an
 * ambiguous choice of where to listen is refused, the safe side), unless exactly one has an address in
 * `100.64.0.0/10`.
 */
export function pickVpnInterface(
  list: readonly InterfaceInfo[],
  configured: string,
): VpnChoice | undefined {
  if (configured !== 'auto') {
    const wanted = configured.toLowerCase();
    const found = list.find((entry) => entry.name.toLowerCase() === wanted);
    const address = found === undefined ? undefined : addressOf(found);
    return found === undefined || address === undefined ? undefined : { name: found.name, address };
  }
  const candidates = list.filter((entry) => VPN_NAME.test(entry.name));
  const withAddress = candidates.flatMap((entry) => {
    const address = addressOf(entry);
    return address === undefined ? [] : [{ name: entry.name, address }];
  });
  if (withAddress.length === 1) return withAddress[0];
  const tailscale = withAddress.filter((entry) => isCarrierGradeNat(entry.address));
  return tailscale.length === 1 ? tailscale[0] : undefined;
}

/** `host:port` as the `Host` header writes it: an IPv6 address goes in brackets. */
export function hostWithPort(host: string, port: number): string {
  return `${host.includes(':') ? `[${host}]` : host}:${String(port)}`;
}
