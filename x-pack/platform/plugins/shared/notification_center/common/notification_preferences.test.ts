/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NOTIFICATION_NAMESPACES } from './notification_registry_utils';
import { MAX_DISABLED_NAMESPACES, disabledNamespacesSchema } from './notification_preferences';

describe('disabledNamespacesSchema', () => {
  it('accepts an empty list', () => {
    expect(disabledNamespacesSchema.parse([])).toEqual([]);
  });

  it('keeps registered namespaces and drops unknown ids and duplicates', () => {
    expect(
      disabledNamespacesSchema.parse(['workflows', 'not-registered', 'workflows', 'alerts'])
    ).toEqual(['workflows', 'alerts']);
  });

  it('rejects a value that is not an array', () => {
    expect(disabledNamespacesSchema.safeParse('workflows').success).toBe(false);
    expect(disabledNamespacesSchema.safeParse(null).success).toBe(false);
    expect(disabledNamespacesSchema.safeParse(undefined).success).toBe(false);
  });

  it('rejects an id longer than 64 characters', () => {
    expect(disabledNamespacesSchema.safeParse(['x'.repeat(65)]).success).toBe(false);
  });

  it('rejects a list past the safety ceiling', () => {
    const overCeiling = Array.from({ length: MAX_DISABLED_NAMESPACES + 1 }, () => 'workflows');
    expect(disabledNamespacesSchema.safeParse(overCeiling).success).toBe(false);
  });

  it('can store every registered namespace', () => {
    expect(MAX_DISABLED_NAMESPACES).toBeGreaterThanOrEqual(NOTIFICATION_NAMESPACES.length);
    expect(disabledNamespacesSchema.parse([...NOTIFICATION_NAMESPACES])).toEqual([
      ...NOTIFICATION_NAMESPACES,
    ]);
  });
});
