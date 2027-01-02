/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import ipaddr from 'ipaddr.js';
import { every } from 'lodash';
import { parse } from 'url';

interface NetworkPolicyRule {
  allow: boolean;
  protocol?: string;
  host?: string;
}

export interface NetworkPolicy {
  enabled: boolean;
  rules: NetworkPolicyRule[];
}

const isHostMatch = (actualHost: string, ruleHost: string) => {
  const hostParts = actualHost.split('.').reverse();
  const ruleParts = ruleHost.split('.').reverse();

  return every(ruleParts, (part, idx) => part === hostParts[idx]);
};

export function allowRequest(url: string, rules: NetworkPolicyRule[]): boolean {
  const parsed = parse(url);

  if (!rules.length) {
    return true;
  }

  // Accumulator has three potential values here:
  // True => allow request, don't check other rules
  // False => reject request, don't check other rules
  // Undefined => Not yet known, proceed to next rule
  const allowed = rules.reduce((result: boolean | undefined, rule) => {
    if (typeof result === 'boolean') {
      return result;
    }

    const hostMatch = rule.host ? isHostMatch(parsed.hostname || '', rule.host) : true;

    const protocolMatch = rule.protocol ? parsed.protocol === rule.protocol : true;

    const isRuleMatch = hostMatch && protocolMatch;

    return isRuleMatch ? rule.allow : undefined;
  }, undefined);

  return typeof allowed !== 'undefined' ? allowed : false;
}

// The one text form of an IP address, so that every way of writing it compares equal. An IPv4-mapped IPv6 address,
// in dotted or hexadecimal notation, is the IPv4 address it reaches.
const canonicalAddress = (address: string): string | undefined => {
  if (!ipaddr.isValid(address)) return undefined;
  const parsed = ipaddr.parse(address);
  return 'isIPv4MappedAddress' in parsed && parsed.isIPv4MappedAddress()
    ? parsed.toIPv4Address().toString()
    : parsed.toString();
};

// Only IPv6 rule hosts are rewritten: a hostname label such as `10` also parses as an IPv4 address.
const canonicalRuleHost = (host: string) =>
  ipaddr.IPv6.isValid(host) ? (canonicalAddress(host) ?? host) : host;

/**
 * Checks an address a hostname resolved to against the host rules, for a connection that carries one of `protocols`.
 * Only rules with a `host` apply: the hostname itself was already checked with `allowRequest`, so catch-all and
 * protocol-only rules must not deny the address of a name that an allow rule let through. For each protocol the first
 * host rule that matches the address and the protocol decides, and an address no such rule matches is allowed. When
 * the protocol is not known, pass every protocol it could be: the address is allowed only if it is allowed for all of
 * them.
 */
export function allowResolvedAddress(
  address: string,
  protocols: readonly string[],
  rules: NetworkPolicyRule[]
): boolean {
  const canonical = canonicalAddress(address);
  if (canonical === undefined) return false;

  return protocols.every((protocol) => {
    const matchingRule = rules.find(
      (rule) =>
        rule.host !== undefined &&
        isHostMatch(canonical, canonicalRuleHost(rule.host)) &&
        (rule.protocol === undefined || rule.protocol === protocol)
    );
    return matchingRule ? matchingRule.allow : true;
  });
}
