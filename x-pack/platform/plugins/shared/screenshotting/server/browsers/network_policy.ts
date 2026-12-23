/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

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

const IPV4_MAPPED_IPV6 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;

/**
 * Checks an address a hostname resolved to against the host rules. Only rules with a `host` apply: the hostname
 * itself was already checked with `allowRequest`, so catch-all and protocol-only rules must not deny the address of a
 * name that an allow rule let through. The first matching host rule decides; an address no host rule matches is allowed.
 */
export function allowResolvedAddress(address: string, rules: NetworkPolicyRule[]): boolean {
  const normalized = address.replace(IPV4_MAPPED_IPV6, '$1');
  const matchingRule = rules.find(
    (rule) => rule.host !== undefined && isHostMatch(normalized, rule.host)
  );
  return matchingRule ? matchingRule.allow : true;
}
