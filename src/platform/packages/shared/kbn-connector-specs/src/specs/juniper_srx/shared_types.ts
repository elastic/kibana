/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

// =============================================================================
// Bounds
// =============================================================================

/** Junos names (address, address set, policy, zone, application) are at most 63 characters. */
export const MAX_NAME_LENGTH = 63;
/** Longest textual IPv4 address. */
const MAX_IPV4_LENGTH = 15;
/** Longest textual IPv6 address, the IPv4-mapped form. */
const MAX_IPV6_LENGTH = 45;
/** The same with a prefix length. */
const MAX_IPV4_PREFIX_LENGTH = 18;
const MAX_IPV6_PREFIX_LENGTH = 49;
/**
 * Connector schema bound on the commit note. Juniper documents no limit for that note, so this is
 * the connector's own bound and never a device limit.
 */
export const MAX_COMMENT_LENGTH = 512;
/**
 * Items a list action returns at most. Juniper documents no paging and no response size limit for
 * these reads, and an agent tool result is cut above roughly 20,000 tokens, so the connector caps
 * the answer and reports that it did.
 */
export const MAX_ITEMS = 1000;
/**
 * The default for a list read, well below MAX_ITEMS. At the maximum, a thousand policies or
 * sessions are far more than the roughly 20,000 tokens an agent tool result holds, so a caller that
 * sets no limit would have its answer cut by the agent framework instead of by the connector, and
 * `truncated` would not say so. A caller that wants more raises `limit` deliberately.
 */
export const DEFAULT_ITEMS = 50;
/** The device keeps at most 49 earlier committed configurations. */
export const MAX_ROLLBACK_INDEX = 49;
/** Minutes a confirmed commit waits before rolling itself back. */
export const MAX_CONFIRM_TIMEOUT_MINUTES = 65535;
/** The device's own default confirmation deadline. */
export const DEFAULT_CONFIRM_TIMEOUT_MINUTES = 10;
/** Parameters the read-only device request action accepts in one request. */
export const MAX_RPC_PARAMETERS = 20;
export const MAX_RPC_PARAMETER_NAME_LENGTH = 64;
export const MAX_RPC_PARAMETER_VALUE_LENGTH = 256;
/** Narrowest prefix a session clear covers by default: anything broader is refused. */
export const MIN_IPV4_CLEAR_PREFIX = 24;
export const MIN_IPV6_CLEAR_PREFIX = 120;

/**
 * Junos accepts these characters in a name without quoting it. Every name the connector writes
 * into a configuration statement passes this, so a name can never carry a space, a quote or a
 * statement separator into the configuration document.
 */
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/;
const NAME_MESSAGE =
  'Must be a Junos name: a letter or digit first, then letters, digits, dots, dashes or underscores, at most 63 characters.';

/** Parameter names of a device request are lower-case words, like the elements they become. */
export const RPC_PARAMETER_NAME_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;

// =============================================================================
// Shared primitives
// =============================================================================

export const JunosNameSchema = lazySchema(() =>
  z.string().max(MAX_NAME_LENGTH).regex(NAME_PATTERN, { message: NAME_MESSAGE })
);

/** A single address or a prefix, in either address family. */
export const IpOrPrefixSchema = lazySchema(() =>
  z.union([
    z.ipv4().max(MAX_IPV4_LENGTH),
    z.ipv6().max(MAX_IPV6_LENGTH),
    z.cidrv4().max(MAX_IPV4_PREFIX_LENGTH),
    z.cidrv6().max(MAX_IPV6_PREFIX_LENGTH),
  ])
);

/** The prefix length of a value, or undefined when it is a single address. */
export const prefixLengthOf = (value: string): number | undefined => {
  const slash = value.indexOf('/');
  if (slash < 0) return undefined;
  const length = Number(value.slice(slash + 1));
  return Number.isInteger(length) ? length : undefined;
};

/** True for a prefix that covers every address, such as 0.0.0.0/0 or ::/0. */
export const coversEveryAddress = (value: string): boolean => prefixLengthOf(value) === 0;

/** True for an IPv6 value; the two families have different prefix-length scales. */
export const isIpv6 = (value: string): boolean => value.includes(':');

/** The prefix length the device gives a single address of each family. */
const HOST_PREFIX_LENGTH = { ipv4: 32, ipv6: 128 } as const;

/**
 * The address in the form the device stores it. Junos keeps every address-book entry as a prefix,
 * so a single address comes back as /32 (/128 for IPv6) and IPv6 hexadecimal comes back in lower
 * case. Comparing a caller value with a stored one is only meaningful in this form: without it a
 * repeat block of a bare address reads as a conflict with the entry the first call created.
 */
const IPV6_GROUPS = 8;

/**
 * An IPv6 address in the shortest form of RFC 5952, which is how Junos stores and returns one:
 * lower case, no leading zeros in a group, and the longest run of two or more zero groups replaced
 * by `::`. Junos answers a blocked `2001:db8:0:0::1` with `2001:db8::1`, so without this an address
 * could not be unblocked with the same value that blocked it. A value this function cannot parse as
 * eight groups is returned lower-cased and otherwise unchanged, so the device's own answer decides.
 */
const compressIpv6 = (value: string): string => {
  const halves = value.split('::');
  if (halves.length > 2) return value;
  const parse = (part: string): string[] => (part === '' ? [] : part.split(':'));
  const head = parse(halves[0]);
  const tail = halves.length === 2 ? parse(halves[1]) : [];
  // An embedded IPv4 tail (::ffff:192.0.2.1) has no single hexadecimal form; leave it to the device.
  if ([...head, ...tail].some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return value;
  const missing = IPV6_GROUPS - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return value;
  const groups = [
    ...head,
    ...Array<string>(halves.length === 2 ? missing : 0).fill('0'),
    ...tail,
  ].map((group) => group.replace(/^0+(?=.)/, ''));

  let runStart = -1;
  let runLength = 0;
  let bestStart = -1;
  let bestLength = 0;
  groups.forEach((group, index) => {
    if (group !== '0') {
      runStart = -1;
      runLength = 0;
      return;
    }
    runStart = runStart === -1 ? index : runStart;
    runLength += 1;
    if (runLength > bestLength) {
      bestStart = runStart;
      bestLength = runLength;
    }
  });
  if (bestLength < 2) return groups.join(':');
  return `${groups.slice(0, bestStart).join(':')}::${groups.slice(bestStart + bestLength).join(':')}`;
};

export const canonicalPrefix = (value: string): string => {
  const slash = value.indexOf('/');
  const address = slash < 0 ? value : value.slice(0, slash);
  const suffix = slash < 0 ? '' : value.slice(slash);
  const normalised = isIpv6(address) ? compressIpv6(address.toLowerCase()) : address;
  if (suffix !== '') return `${normalised}${suffix}`;
  return `${normalised}/${isIpv6(normalised) ? HOST_PREFIX_LENGTH.ipv6 : HOST_PREFIX_LENGTH.ipv4}`;
};
