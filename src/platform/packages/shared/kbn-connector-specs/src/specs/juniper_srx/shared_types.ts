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
 * An IPv6 address in the RFC 5952 form Junos stores and returns (lower case, longest zero run
 * compressed), so a block and its unblock name the same entry. The URL parser applies that form.
 */
const compressIpv6 = (value: string): string => new URL(`http://[${value}]`).hostname.slice(1, -1);

/**
 * The address in the form the device stores it: every address-book entry is a prefix, so a single
 * address becomes /32 (/128 for IPv6) and a bare address and its host prefix name one entry.
 */
export const canonicalPrefix = (value: string): string => {
  const slash = value.indexOf('/');
  const address = slash < 0 ? value : value.slice(0, slash);
  const suffix = slash < 0 ? '' : value.slice(slash);
  const normalised = isIpv6(address) ? compressIpv6(address) : address;
  if (suffix !== '') return `${normalised}${suffix}`;
  return `${normalised}/${isIpv6(normalised) ? HOST_PREFIX_LENGTH.ipv6 : HOST_PREFIX_LENGTH.ipv4}`;
};
