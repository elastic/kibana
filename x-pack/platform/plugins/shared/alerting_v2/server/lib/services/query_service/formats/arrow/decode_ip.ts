/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { IPv6, fromByteArray } from 'ipaddr.js';

/**
 * Formats the bytes of an Arrow `ip` value as the ES|QL JSON format does
 * (`InetAddresses.toAddrString`): dotted IPv4, IPv4-mapped IPv6 as IPv4, and
 * RFC 5952 IPv6 otherwise.
 */
export const decodeIp = (value: unknown): string => {
  if (!(value instanceof Uint8Array)) {
    throw new Error(`expected bytes, got ${typeof value}`);
  }

  const address = fromByteArray(Array.from(value));

  return address instanceof IPv6 && address.isIPv4MappedAddress()
    ? address.toIPv4Address().toString()
    : address.toString();
};
