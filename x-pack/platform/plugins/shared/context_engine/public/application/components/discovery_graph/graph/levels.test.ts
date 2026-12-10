/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENTITY_TYPE_PREFIX, FACT_TYPE_PREFIX } from '../../../../../common/dreaming';
import { getGroupForType, GROUPS } from './levels';

describe('getGroupForType', () => {
  it('maps fact types to the fact group', () => {
    expect(getGroupForType(`${FACT_TYPE_PREFIX}query`)?.id).toBe('fact');
  });

  it('maps entity types to the entity group', () => {
    expect(getGroupForType(`${ENTITY_TYPE_PREFIX}user`)?.id).toBe('entity');
  });

  it('returns undefined for unknown types', () => {
    expect(getGroupForType('other.something')).toBeUndefined();
  });
});

describe('GROUPS', () => {
  it('exposes non-empty human-readable labels', () => {
    for (const group of GROUPS) {
      expect(group.getLabel().length).toBeGreaterThan(0);
    }
  });
});
