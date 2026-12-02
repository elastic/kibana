/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ServiceGroupingStrategy } from '@kbn/apm-types';
import { MAX_GROUP_SIZE, READABLE_MAX_LARGEST_GROUP_SHARE } from './constants';
import { groupServicesByAttribute } from './group_services_by_attribute';

/** Characters that aren't separators, then the run of separators after them, if any. */
const SEGMENT = /[^-_.:/]*(?:[-_.:/]+|$)/g;
/** The run of separators a segment ends with. */
const TRAILING_SEPARATORS = /[-_.:/]+$/;

/** A node of the trie of name segments. */
interface PrefixNode {
  /** The segments from the root to this node, joined: the prefix as written. */
  prefix: string;
  children: Map<string, PrefixNode>;
  /** Services whose name ends at this node, or that joined it as the family's exact name. */
  endingServices: string[];
  /** The number of services in this node's subtree, its own included. */
  count: number;
}

/**
 * Splits a service name into segments, each keeping the run of separators after it, so joining
 * them gives back the name: `com.acme.cart-api` gives `com.`, `acme.`, `cart-` and `api`. Matching
 * is case sensitive
 */
export function splitServiceName(name: string): string[] {
  return (name.match(SEGMENT) ?? []).filter(Boolean);
}

/**
 * A group for every service by a prefix of its name, as written, found with a trie of name
 * segments so each family of names picks its own depth: `acme-cart-` and `acme-pay-` can be groups
 * of their own under an organisation prefix `acme-`.
 *
 * A family that fits in a group, of at most `MAX_GROUP_SIZE` services and
 * `READABLE_MAX_LARGEST_GROUP_SHARE` of the map, becomes one, named after the longest prefix its
 * services share. A larger family splits: each branch of at least 2 services is judged the same
 * way, and the rest of the family stays in a group named after the family's prefix. The groups
 * overlap as globs, `acme-*` and `acme-cart-*`, and the most specific one holds a service. Best
 * effort: what's left of a family no branch splits stays whole, even above the limit. A service
 * named exactly like a family's prefix without its separators, `cart` for `cart-`, joins it when
 * it's the only such family. Services whose first segment no other service shares have no
 * prefix and share one `noValue` group.
 *
 * Groups are listed in the order their first service appears. Whether the grouping reads well,
 * `passes`, is for the caller to add.
 */
export function groupServicesByNamePrefix({
  services,
}: {
  services: readonly string[];
}): Omit<ServiceGroupingStrategy, 'passes'> {
  const root = buildTrie(services);
  attachExactNames(root);
  const prefixOf = assignPrefixes({ root, mapServiceCount: services.length });

  return groupServicesByAttribute({
    source: 'namePrefix',
    services,
    valueOfService: (service) => prefixOf.get(service),
  });
}

function createNode(prefix: string): PrefixNode {
  return { prefix, children: new Map(), endingServices: [], count: 0 };
}

/** The trie of the services' name segments. A name with no segments, an empty one, is left out. */
function buildTrie(services: readonly string[]): PrefixNode {
  const root = createNode('');
  for (const service of services) {
    let node = root;
    for (const segment of splitServiceName(service)) {
      let child = node.children.get(segment);
      if (!child) {
        child = createNode(node.prefix + segment);
        node.children.set(segment, child);
      }
      child.count += 1;
      node = child;
    }
    if (node !== root) {
      node.endingServices.push(service);
      root.count += 1;
    }
  }
  return root;
}

/**
 * Moves each service named exactly like a sibling branch without its trailing separators, `cart`
 * next to `cart-`, into that branch, at every depth. With several such branches, `cart-` and
 * `cart_`, any choice would be a guess, so the service stays where it is.
 *
 * A segment with no trailing separator can only end a name, so its node is a leaf holding exactly
 * one service.
 */
function attachExactNames(node: PrefixNode): void {
  // branches ending in separators, by their segment without them, so a leaf finds its own at once
  const branchesByStem = new Map<string, PrefixNode[]>();
  for (const [segment, child] of node.children) {
    const stem = segment.replace(TRAILING_SEPARATORS, '');
    if (stem !== segment) {
      const branches = branchesByStem.get(stem);
      if (branches) {
        branches.push(child);
      } else {
        branchesByStem.set(stem, [child]);
      }
    }
  }

  for (const [segment, child] of [...node.children]) {
    const branches = branchesByStem.get(segment);
    if (branches?.length === 1) {
      const [branch] = branches;
      branch.endingServices.push(...child.endingServices);
      branch.count += child.count;
      node.children.delete(segment);
    }
  }

  for (const child of node.children.values()) {
    attachExactNames(child);
  }
}

/** Each service's group prefix. Services with none are left out. */
function assignPrefixes({
  root,
  mapServiceCount,
}: {
  root: PrefixNode;
  mapServiceCount: number;
}): Map<string, string> {
  const prefixOf = new Map<string, string>();
  const fits = (count: number) =>
    count <= MAX_GROUP_SIZE && count <= READABLE_MAX_LARGEST_GROUP_SHARE * mapServiceCount;
  const assign = (services: readonly string[], prefix: string) => {
    for (const service of services) {
      prefixOf.set(service, prefix);
    }
  };

  const visit = (node: PrefixNode) => {
    if (fits(node.count)) {
      assign(subtreeServices(node), longestCommonPrefix(node));
      return;
    }
    // too large: branches of at least 2 services are judged on their own, the rest of the
    // family is a remainder group with its prefix
    for (const child of node.children.values()) {
      if (child.count >= 2) {
        visit(child);
      } else {
        assign(subtreeServices(child), node.prefix);
      }
    }
    assign(node.endingServices, node.prefix);
  };

  // the root is never a group, and a first segment no other service shares gives no prefix
  for (const child of root.children.values()) {
    if (child.count >= 2) {
      visit(child);
    }
  }
  return prefixOf;
}

function subtreeServices(node: PrefixNode): string[] {
  return [
    ...node.endingServices,
    ...[...node.children.values()].flatMap((child) => subtreeServices(child)),
  ];
}

/**
 * The prefix every service under `node` shares: down the chain of single children no service
 * ends at.
 */
function longestCommonPrefix(node: PrefixNode): string {
  let current = node;
  while (current.endingServices.length === 0 && current.children.size === 1) {
    const [only] = current.children.values();
    current = only;
  }
  return current.prefix;
}
