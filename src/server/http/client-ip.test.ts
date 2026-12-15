import { describe, expect, it } from 'vitest';
import { ipPrefix, isLoopback, resolveClientIp } from './client-ip';

describe('ipPrefix', () => {
  it.each([
    ['203.0.113.57', '203.0.113.0/24'],
    ['::ffff:203.0.113.57', '203.0.113.0/24'],
    ['2001:db8:abcd:1234:5678::1', '2001:db8:abcd::/48'],
    ['2001:0db8:0000:0001::', '2001:db8:0::/48'],
    ['::1', '0:0:0::/48'],
    ['fe80::1', 'fe80:0:0::/48'],
    ['not-an-ip', null],
    [null, null],
  ])('%s -> %s', (input, expected) => {
    expect(ipPrefix(input)).toBe(expected);
  });
});

describe('resolveClientIp', () => {
  const xff = '198.51.100.9, 203.0.113.7';
  it('none: always the socket peer, ignoring headers', () => {
    expect(
      resolveClientIp({ trustProxy: 'none', peer: '192.0.2.1', xForwardedFor: xff, cfConnectingIp: '1.1.1.1' }),
    ).toBe('192.0.2.1');
    expect(resolveClientIp({ trustProxy: 'none', peer: null })).toBeNull();
  });
  it('loopback: last X-Forwarded-For hop, only from a loopback peer', () => {
    expect(resolveClientIp({ trustProxy: 'loopback', peer: '127.0.0.1', xForwardedFor: xff })).toBe('203.0.113.7');
    expect(resolveClientIp({ trustProxy: 'loopback', peer: '::ffff:127.0.0.1', xForwardedFor: xff })).toBe(
      '203.0.113.7',
    );
    expect(resolveClientIp({ trustProxy: 'loopback', peer: '192.0.2.50', xForwardedFor: xff })).toBe('192.0.2.50');
    expect(resolveClientIp({ trustProxy: 'loopback', peer: '127.0.0.1' })).toBe('127.0.0.1');
    expect(resolveClientIp({ trustProxy: 'loopback', peer: '127.0.0.1', xForwardedFor: 'garbage' })).toBe('127.0.0.1');
  });
  it('cloudflare: CF-Connecting-IP only from a loopback peer', () => {
    expect(
      resolveClientIp({ trustProxy: 'cloudflare', peer: '::1', cfConnectingIp: '203.0.113.9', xForwardedFor: xff }),
    ).toBe('203.0.113.9');
    expect(resolveClientIp({ trustProxy: 'cloudflare', peer: '192.0.2.50', cfConnectingIp: '203.0.113.9' })).toBe(
      '192.0.2.50',
    );
  });
  it('detects loopback addresses', () => {
    expect(isLoopback('127.5.5.5')).toBe(true);
    expect(isLoopback('::1')).toBe(true);
    expect(isLoopback('10.0.0.1')).toBe(false);
    expect(isLoopback(null)).toBe(false);
  });
});
