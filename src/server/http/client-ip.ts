import { isIP } from 'node:net';
import type { Context } from 'hono';
import type { AppConfig } from '../config';

type TrustProxy = AppConfig['TRUST_PROXY'];

export function isLoopback(ip: string | null): boolean {
  if (!ip) return false;
  const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  return v4 === '::1' || /^127\./.test(v4);
}

export interface IpSources {
  trustProxy: TrustProxy;
  /** Address of the TCP peer, null when unknown (app.request() in tests). */
  peer: string | null;
  xForwardedFor?: string | undefined;
  cfConnectingIp?: string | undefined;
}

/**
 * The proxy headers are only believed when the TCP peer is loopback (the local reverse proxy or
 * cloudflared): anyone else could forge them. With X-Forwarded-For only the LAST hop counts, the one
 * our own proxy appended.
 */
export function resolveClientIp({ trustProxy, peer, xForwardedFor, cfConnectingIp }: IpSources): string | null {
  if (trustProxy !== 'none' && isLoopback(peer)) {
    const candidate = trustProxy === 'cloudflare' ? cfConnectingIp?.trim() : xForwardedFor?.split(',').at(-1)?.trim();
    if (candidate && isIP(candidate)) return candidate;
  }
  return peer && isIP(peer) ? peer : null;
}

type NodeBindings = { incoming?: { socket?: { remoteAddress?: string } } };

export function clientIp(c: Context, trustProxy: TrustProxy): string | null {
  const env = c.env as NodeBindings | undefined;
  return resolveClientIp({
    trustProxy,
    peer: env?.incoming?.socket?.remoteAddress ?? null,
    xForwardedFor: c.req.header('x-forwarded-for'),
    cfConnectingIp: c.req.header('cf-connecting-ip'),
  });
}

function expandIpv6(ip: string): number[] | null {
  const [head = '', tail] = ip.split('::');
  if (ip.split('::').length > 2) return null;
  const parse = (part: string) => (part === '' ? [] : part.split(':'));
  const h = parse(head);
  const t = tail === undefined ? [] : parse(tail);
  const missing = 8 - h.length - t.length;
  if (tail === undefined ? missing !== 0 : missing < 1) return null;
  const groups = [...h, ...Array<string>(tail === undefined ? 0 : missing).fill('0'), ...t].map((g) =>
    Number.parseInt(g, 16),
  );
  return groups.length === 8 && groups.every((g) => Number.isInteger(g)) ? groups : null;
}

/** Privacy-preserving prefix stored in sessions and audit: IPv4 /24, IPv6 /48. Null when not an IP. */
export function ipPrefix(ip: string | null): string | null {
  if (!ip) return null;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  const addr = mapped ? mapped[1]! : ip;
  const kind = isIP(addr);
  if (kind === 4) {
    const [a, b, c] = addr.split('.');
    return `${a}.${b}.${c}.0/24`;
  }
  if (kind === 6) {
    const g = expandIpv6(addr);
    if (!g) return null;
    return `${g[0]!.toString(16)}:${g[1]!.toString(16)}:${g[2]!.toString(16)}::/48`;
  }
  return null;
}
