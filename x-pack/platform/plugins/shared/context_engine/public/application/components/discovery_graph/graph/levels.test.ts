/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENTITY_TYPE_PREFIX, FACT_TYPE_PREFIX } from '../../../../../common/dreaming';
import { getGroupForType, GROUPS, LEVELS } from './levels';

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
  it('lists fact before entity with expected prefixes', () => {
    expect(GROUPS.map(({ id }) => id)).toEqual(['fact', 'entity']);
    expect(GROUPS[0]?.prefix).toBe(FACT_TYPE_PREFIX);
    expect(GROUPS[1]?.prefix).toBe(ENTITY_TYPE_PREFIX);
  });

  it('exposes human-readable labels', () => {
    expect(GROUPS[0]?.getLabel()).toBe('Facts');
    expect(GROUPS[1]?.getLabel()).toBe('Entities');
  });
});

describe('LEVELS', () => {
  it('marks group and type as focusable, not ki', () => {
    expect(LEVELS.group.isFocusable).toBe(true);
    expect(LEVELS.type.isFocusable).toBe(true);
    expect(LEVELS.ki.isFocusable).toBe(false);
  });

  it('orders zIndex group < type < ki', () => {
    expect(LEVELS.group.zIndex).toBeLessThan(LEVELS.type.zIndex);
    expect(LEVELS.type.zIndex).toBeLessThan(LEVELS.ki.zIndex);
  });
});
