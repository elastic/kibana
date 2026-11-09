/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { TfUnionMeta } from '@kbn/zod';
import type { OasDocument, Prop, TNode } from './oas_model';
import { compileDashboardRoot } from './oas_model';

export type AttributeKind = 'string' | 'number' | 'bool' | 'object' | 'list' | 'json-string';

export interface AttributeTreeAttribute {
  path: string;
  kind: AttributeKind;
  element?: AttributeKind;
  mode: 'required' | 'optional' | 'computed' | 'optional_computed';
}

export interface AttributeTreeGroup {
  kind: NonNullable<TfUnionMeta['exclusivity']>;
  members: string[];
  discriminator?: { path: string; values: Record<string, readonly string[]> };
}

export interface AttributeTree {
  format: 'attribute-tree/v1';
  resource: 'elasticstack_kibana_dashboard';
  attributes: AttributeTreeAttribute[];
  groups: AttributeTreeGroup[];
}

const kindOf = (n: TNode): { kind: AttributeKind; element?: AttributeKind } => {
  switch (n.k) {
    case 'prim':
      return { kind: n.type };
    case 'json':
      return n.attribute ? { kind: 'object' } : { kind: 'json-string' };
    case 'list':
      return { kind: 'list', element: kindOf(n.items).kind };
    default:
      return { kind: 'object' };
  }
};

/**
 * Describes the Terraform attributes the mapping produces for the dashboard resource, from the published OpenAPI
 * document: each attribute's path and kind, and the groups of variant keys of which a single one may be set.
 */
export const buildAttributeTree = (doc: OasDocument): AttributeTree => {
  const attributes: AttributeTreeAttribute[] = [];
  const groups: AttributeTreeGroup[] = [];

  // Variants written into one object (`flatten_variants`) share attributes: one entry per path, optional unless
  // every occurrence is required, and a path whose variants disagree on its kind is a mapping mistake.
  const byPath = new Map<string, AttributeTreeAttribute>();
  const push = (attribute: AttributeTreeAttribute): void => {
    const existing = byPath.get(attribute.path);
    if (!existing) {
      byPath.set(attribute.path, attribute);
      attributes.push(attribute);
      return;
    }
    if (existing.kind !== attribute.kind || existing.element !== attribute.element) {
      throw new Error(
        `Attribute ${attribute.path} has two kinds: ${existing.kind}, ${attribute.kind}`
      );
    }
    if (existing.mode !== attribute.mode) existing.mode = 'optional';
  };

  // `optional`: the attribute belongs to one of several variants written into the same object.
  const emitProp = (prop: Prop, parent: string, optional: boolean): void => {
    let base = parent;
    if (prop.group !== undefined) {
      base = parent ? `${parent}.${prop.group}` : prop.group;
      push({ path: base, kind: 'object', mode: 'optional' });
    }
    if (prop.flatten) return emitFields(prop.node, base, optional);
    const path = base ? `${base}.${prop.tfName}` : prop.tfName;
    // Required in the API is required in Terraform. Computed-ness is not derivable from the OpenAPI document.
    push({
      path,
      ...kindOf(prop.node),
      mode: prop.required && !optional ? 'required' : 'optional',
    });
    emitFields(prop.node, path);
  };

  const emitFields = (n: TNode, base: string, optional = false): void => {
    const p = (name: string) => (base ? `${base}.${name}` : name);
    if (n.k === 'json' && n.attribute) {
      push({ path: p(n.attribute), kind: 'json-string', mode: 'required' });
    } else if (n.k === 'object') {
      for (const prop of n.props) emitProp(prop, base, optional);
    } else if (n.k === 'list') {
      emitFields(n.items, `${base}[]`);
    } else if (n.k === 'keyed') {
      for (const prop of n.outside) emitProp(prop, base, optional);
      if (n.discOutside && n.disc) push({ path: p(n.disc), kind: 'string', mode: 'required' });
      const { discriminator_attribute: discAttribute, flatten_variants: flattenVariants } = n.m;
      if (discAttribute) push({ path: p(discAttribute.name), kind: 'bool', mode: 'optional' });
      if (flattenVariants) {
        for (const v of n.variants) emitFields(v.content, base, true);
        return;
      }
      const members: string[] = [];
      const values: Record<string, readonly string[]> = {};
      for (const v of n.variants) {
        const variantKind = kindOf(v.content).kind === 'json-string' ? 'json-string' : 'object';
        push({ path: p(v.key), kind: variantKind, mode: 'optional' });
        emitFields(v.content, p(v.key));
        members.push(p(v.key));
        values[p(v.key)] = v.values;
      }
      if (n.m.extra_json_variant) {
        const key = p(n.m.extra_json_variant.key);
        push({ path: key, kind: 'json-string', mode: 'optional' });
        members.push(key);
        values[key] = n.m.extra_json_variant.values;
      }
      groups.push({
        kind: n.m.exclusivity ?? 'exactly_one_of',
        members,
        ...(n.discOutside && n.disc ? { discriminator: { path: p(n.disc), values } } : {}),
      });
    }
  };

  const { root } = compileDashboardRoot(doc);
  emitFields(root, '');

  // Resource identity is provider plumbing, not part of the API.
  push({ path: 'id', kind: 'string', mode: 'computed' });
  push({ path: 'dashboard_id', kind: 'string', mode: 'optional_computed' });
  push({ path: 'space_id', kind: 'string', mode: 'optional_computed' });

  attributes.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const g of groups) g.members.sort();
  groups.sort((a, b) =>
    a.members[0] < b.members[0] ? -1 : a.members[0] > b.members[0] ? 1 : a.kind < b.kind ? -1 : 1
  );

  return {
    format: 'attribute-tree/v1',
    resource: 'elasticstack_kibana_dashboard',
    attributes,
    groups,
  };
};
