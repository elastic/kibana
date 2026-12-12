/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'ipaddr.js';
import { decodeIp } from './decode_ip';

const bytesOf = (address: string): Uint8Array => Uint8Array.from(parse(address).toByteArray());

describe('decodeIp', () => {
  it('formats 4 bytes as dotted IPv4', () => {
    expect(decodeIp(bytesOf('192.168.1.1'))).toBe('192.168.1.1');
  });

  it('formats an IPv4-mapped IPv6 address as dotted IPv4', () => {
    expect(decodeIp(bytesOf('0:0:0:0:0:ffff:c0a8:0101'))).toBe('192.168.1.1');
  });

  it.each([
    ['compresses the longest zero run', '2001:0db8:0:0:0:0:0:1', '2001:db8::1'],
    ['compresses an all-zero address', '0:0:0:0:0:0:0:0', '::'],
    ['compresses a leading zero run', '0:0:0:0:0:0:0:1', '::1'],
    ['compresses a trailing zero run', '1:0:0:0:0:0:0:0', '1::'],
    ['picks the longer of two zero runs', '1:0:0:2:0:0:0:3', '1:0:0:2::3'],
    ['picks the leftmost of two equal zero runs', '1:0:0:2:0:0:3:4', '1::2:0:0:3:4'],
    ['does not compress a single zero hextet', '1:0:2:3:4:5:6:7', '1:0:2:3:4:5:6:7'],
    ['drops leading zeros and uses lowercase hex', 'FE80:00AB:0:0:0:0:0:00CD', 'fe80:ab::cd'],
    ['keeps an IPv4-compatible address as IPv6', '0:0:0:0:0:0:c0a8:0101', '::c0a8:101'],
  ])('%s', (_, address, expected) => {
    expect(decodeIp(bytesOf(address))).toBe(expected);
  });

  it('throws on a byte length that is neither IPv4 nor IPv6', () => {
    expect(() => decodeIp(Uint8Array.from([1, 2, 3]))).toThrow();
  });

  it('throws on a value that is not bytes', () => {
    expect(() => decodeIp('192.168.1.1')).toThrow();
  });
});
