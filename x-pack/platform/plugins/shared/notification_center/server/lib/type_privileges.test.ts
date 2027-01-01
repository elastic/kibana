/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { NotificationNamespaceDefinition } from '../../common/notification_registry_types';
import {
  collectLeafPrivileges,
  findUnregisteredPrivileges,
  isSatisfiedBy,
  resolveDeniedTypes,
} from './type_privileges';

const type = (
  visible_with_privilege?: NotificationNamespaceDefinition['types'][string]['visible_with_privilege']
) => ({
  display_name: 'x',
  description: 'x',
  ...(visible_with_privilege !== undefined && { visible_with_privilege }),
});

const registry: Record<string, NotificationNamespaceDefinition> = {
  inference: {
    pretty_name: 'Inference',
    icon: 'machineLearningApp',
    types: {
      open: type(),
      gated: type('manage_inference'),
      either: type({ anyRequired: ['manage_inference', { allOf: ['read_ml', 'read_inference'] }] }),
    },
  },
  cases: {
    pretty_name: 'Cases',
    icon: 'casesApp',
    types: { both: type({ allRequired: ['read_cases', { anyOf: ['manage_a', 'manage_b'] }] }) },
  },
};

describe('collectLeafPrivileges', () => {
  it('returns each leaf once and ignores ungated types', () => {
    expect(collectLeafPrivileges(registry).sort()).toEqual([
      'manage_a',
      'manage_b',
      'manage_inference',
      'read_cases',
      'read_inference',
      'read_ml',
    ]);
  });
});

describe('isSatisfiedBy', () => {
  it('requires a scalar privilege to be held', () => {
    expect(isSatisfiedBy('p', { p: true })).toBe(true);
    expect(isSatisfiedBy('p', { p: false })).toBe(false);
  });

  it('fails closed on an unknown name or a missing result', () => {
    expect(isSatisfiedBy('p', {})).toBe(false);
    expect(isSatisfiedBy('p', undefined)).toBe(false);
  });

  it('resolves anyRequired with a nested allOf', () => {
    const decl = { anyRequired: ['a', { allOf: ['b', 'c'] }] };
    expect(isSatisfiedBy(decl, { a: true })).toBe(true);
    expect(isSatisfiedBy(decl, { b: true, c: true })).toBe(true);
    expect(isSatisfiedBy(decl, { b: true })).toBe(false);
  });

  it('resolves allRequired with a nested anyOf', () => {
    const decl = { allRequired: ['a', { anyOf: ['b', 'c'] }] };
    expect(isSatisfiedBy(decl, { a: true, c: true })).toBe(true);
    expect(isSatisfiedBy(decl, { a: true })).toBe(false);
    expect(isSatisfiedBy(decl, { b: true })).toBe(false);
  });

  it('needs both sections of a set and denies an empty set', () => {
    const decl = { anyRequired: ['a'], allRequired: ['b'] };
    expect(isSatisfiedBy(decl, { a: true, b: true })).toBe(true);
    expect(isSatisfiedBy(decl, { a: true })).toBe(false);
    expect(isSatisfiedBy({}, { a: true })).toBe(false);
  });
});

describe('resolveDeniedTypes', () => {
  it('denies every gated type for a caller with no privileges and never an ungated one', () => {
    expect(resolveDeniedTypes(registry, {})).toEqual([
      { namespace: 'inference', type: 'gated' },
      { namespace: 'inference', type: 'either' },
      { namespace: 'cases', type: 'both' },
    ]);
  });

  it('lets a holder through', () => {
    expect(resolveDeniedTypes(registry, { manage_inference: true, read_cases: true })).toEqual([
      { namespace: 'cases', type: 'both' },
    ]);
  });
});

describe('findUnregisteredPrivileges', () => {
  it('reports names no feature registers', () => {
    const registered = new Set(['manage_inference', 'read_ml']);
    expect(findUnregisteredPrivileges(registry, registered).sort()).toEqual([
      'manage_a',
      'manage_b',
      'read_cases',
      'read_inference',
    ]);
  });
});
