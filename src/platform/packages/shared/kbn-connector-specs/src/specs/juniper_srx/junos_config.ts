/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Reads a configuration answer. The device answers a configuration read in JSON when it is asked
 * to, and the names below are the element names of that answer. Both the JSON and the XML form are
 * read through the shared value helpers in `client.ts`, so one reader serves both.
 */

import { RPC } from './constants';
import { buildXml, isInactive, junosText, toArray, type RpcAnswer, type XmlNode } from './client';

export interface GetConfigurationOptions {
  database?: 'candidate' | 'committed';
  /** Ask for the applications Junos OS ships, which live in a hidden group. */
  inheritDefaults?: boolean;
  /** Return the difference against an earlier committed configuration instead of the tree. */
  compare?: 'rollback';
  rollbackIndex?: number;
  /** json for a tree the connector reads, text for a difference a person reads. */
  format?: 'json' | 'text';
  /** The subtree to read, as the elements below `<configuration>`. */
  subtree?: XmlNode[];
}

/**
 * A configuration read. A subtree filter has to travel in an XML body, so every read is a POST
 * even though the device also offers a simpler read address.
 */
export const getConfigurationBody = (options: GetConfigurationOptions): string =>
  buildXml({
    name: 'get-configuration',
    attributes: {
      database: options.database,
      format: options.format,
      inherit: options.inheritDefaults === true ? 'defaults' : undefined,
      compare: options.compare,
      rollback: options.rollbackIndex === undefined ? undefined : String(options.rollbackIndex),
    },
    children:
      options.subtree === undefined ? [] : [{ name: 'configuration', children: options.subtree }],
  });

/** Nests a subtree path, for example security then policies, into the elements of one filter. */
export const subtreePath = (path: readonly string[], leaf?: XmlNode[]): XmlNode[] => {
  const build = (index: number): XmlNode[] =>
    index === path.length ? (leaf ?? []) : [{ name: path[index], children: build(index + 1) }];
  return build(0);
};

export const configurationRoot = (answer: RpcAnswer): Record<string, unknown> => {
  const body = answer.body;
  if (body === null || typeof body !== 'object') return {};
  const configuration = (body as Record<string, unknown>).configuration;
  return configuration !== null && typeof configuration === 'object'
    ? (configuration as Record<string, unknown>)
    : {};
};

const securityRoot = (answer: RpcAnswer): Record<string, unknown> => {
  const [security] = toArray(configurationRoot(answer).security);
  return security ?? {};
};

/** The text values of a member that holds one value or a list of them. */
export const junosTextList = (value: unknown): string[] => {
  if (value === undefined || value === null) return [];
  const items = Array.isArray(value) ? value : [value];
  return items.map((item) => junosText(item)).filter((item): item is string => item !== undefined);
};

// =============================================================================
// Address book
// =============================================================================

export interface AddressBookView {
  /** Address entry name to the prefix it carries. */
  addresses: Map<string, string | undefined>;
  /** Address set name to the entry names it holds. */
  sets: Map<string, Set<string>>;
}

/** The named address book out of a configuration answer, or undefined when it is not there. */
export const readAddressBook = (
  answer: RpcAnswer,
  bookName: string
): AddressBookView | undefined => {
  const book = toArray(securityRoot(answer)['address-book']).find(
    (entry) => junosText(entry.name) === bookName
  );
  if (book === undefined) return undefined;

  const addresses = new Map<string, string | undefined>();
  for (const address of toArray(book.address)) {
    const name = junosText(address.name);
    if (name !== undefined) {
      addresses.set(name, junosText(address['ip-prefix']) ?? junosText(address['ip-address']));
    }
  }

  const sets = new Map<string, Set<string>>();
  for (const addressSet of toArray(book['address-set'])) {
    const name = junosText(addressSet.name);
    if (name === undefined) continue;
    const members = new Set<string>();
    for (const member of toArray(addressSet.address)) {
      const memberName = junosText(member.name);
      if (memberName !== undefined) members.add(memberName);
    }
    sets.set(name, members);
  }

  return { addresses, sets };
};

/** The address sets, other than the ones named, that still reference an address entry. */
export const otherSetsReferencing = (
  book: AddressBookView,
  addressName: string,
  excluding: string[]
): string[] =>
  [...book.sets.entries()]
    .filter(([name, members]) => !excluding.includes(name) && members.has(addressName))
    .map(([name]) => name);

// =============================================================================
// Applications
// =============================================================================

/**
 * The names a policy match may reference: the applications and the application sets of a
 * configuration answer. Both are valid in `match application`, so both belong in one set.
 */
export const readApplicationNames = (answer: RpcAnswer): Set<string> => {
  const [section] = toArray(configurationRoot(answer).applications);
  const names = new Set<string>();
  for (const key of ['application', 'application-set'] as const) {
    for (const entry of toArray(section?.[key])) {
      const name = junosText(entry.name);
      if (name !== undefined) names.add(name);
    }
  }
  return names;
};

// =============================================================================
// Security policies
// =============================================================================

export interface PolicyView {
  name: string;
  fromZone?: string;
  toZone?: string;
  inactive: boolean;
  /** The applications the policy matches. The catch-all value `any` appears here as it is. */
  applications: string[];
  match?: Record<string, unknown>;
  /** permit, deny or reject, as the device recorded it. */
  action?: string;
}

const POLICY_ACTIONS = ['permit', 'deny', 'reject'] as const;

const actionOf = (policy: Record<string, unknown>): string | undefined => {
  const then = policy.then;
  if (then === null || typeof then !== 'object') return undefined;
  const keys = Object.keys(then as Record<string, unknown>);
  return POLICY_ACTIONS.find((candidate) => keys.includes(candidate));
};

const toPolicyView = (
  policy: Record<string, unknown>,
  fromZone?: string,
  toZone?: string
): PolicyView | undefined => {
  const name = junosText(policy.name);
  if (name === undefined) return undefined;
  const [match] = toArray(policy.match);
  return {
    name,
    fromZone,
    toZone,
    inactive: isInactive(policy),
    applications: junosTextList(match?.application),
    match,
    action: actionOf(policy),
  };
};

/**
 * Every security policy in a configuration answer. The device groups policies under a zone pair,
 * so an entry that carries an inner policy list is a zone pair and its children are the policies;
 * an entry without one is read as a policy itself, which is the shape a narrowed read can return.
 */
export const readPolicies = (answer: RpcAnswer): PolicyView[] => {
  const [policies] = toArray(securityRoot(answer)[RPC.policiesSubtree]);
  const views: PolicyView[] = [];
  for (const entry of toArray(policies?.policy)) {
    const inner = toArray(entry.policy);
    if (inner.length > 0) {
      const fromZone = junosText(entry['from-zone-name']);
      const toZone = junosText(entry['to-zone-name']);
      for (const policy of inner) {
        const view = toPolicyView(policy, fromZone, toZone);
        if (view !== undefined) views.push(view);
      }
      continue;
    }
    const view = toPolicyView(
      entry,
      junosText(entry['from-zone-name']),
      junosText(entry['to-zone-name'])
    );
    if (view !== undefined) views.push(view);
  }
  return views;
};

/** The one policy a change action names, or undefined when the device does not have it. */
export const findPolicy = (
  policies: PolicyView[],
  target: { policyName: string; fromZone: string; toZone: string }
): PolicyView | undefined =>
  policies.find(
    (policy) =>
      policy.name === target.policyName &&
      (policy.fromZone === undefined || policy.fromZone === target.fromZone) &&
      (policy.toZone === undefined || policy.toZone === target.toZone)
  );
