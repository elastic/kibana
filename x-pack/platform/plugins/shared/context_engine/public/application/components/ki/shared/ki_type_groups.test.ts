/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_KI_TYPE_FILTER_LENGTH } from '../../../../../common/constants';
import {
  buildKiTypeGroups,
  getKiTypeGroupId,
  getKiTypeLabel,
  getKiTypePath,
  UNTYPED_KI_TREE_TYPE,
} from './ki_type_groups';

describe('getKiTypeGroupId', () => {
  it('puts entity and fact types in their groups and everything else in Other types', () => {
    expect(getKiTypeGroupId('entity.service')).toBe('entity');
    expect(getKiTypeGroupId('fact.component_behavior')).toBe('fact');
    expect(getKiTypeGroupId('runbook')).toBe('other');
    expect(getKiTypeGroupId('memory.session')).toBe('other');
  });

  it('leaves relationships out of the tree', () => {
    expect(getKiTypeGroupId('memory.relationship')).toBeUndefined();
  });
});

describe('getKiTypeLabel', () => {
  it('drops the group prefix and writes the name in sentence case', () => {
    expect(getKiTypeLabel('entity.service')).toBe('Service');
    expect(getKiTypeLabel('fact.component_behavior')).toBe('Component behavior');
    expect(getKiTypeLabel('fact.telemetry_location')).toBe('Telemetry location');
  });

  it('keeps the whole type for other types', () => {
    expect(getKiTypeLabel('runbook')).toBe('Runbook');
    expect(getKiTypeLabel('memory.session_fact')).toBe('Memory session fact');
  });

  it('keeps a prefix-only type readable', () => {
    expect(getKiTypeLabel('fact.')).toBe('Fact');
  });
});

describe('getKiTypePath', () => {
  it('names the group and the type', () => {
    expect(getKiTypePath('entity.service')).toEqual({
      groupLabel: 'Entities',
      typeLabel: 'Service',
    });
    expect(getKiTypePath('fact.glossary')).toEqual({ groupLabel: 'Facts', typeLabel: 'Glossary' });
    expect(getKiTypePath('runbook')).toEqual({ groupLabel: 'Other types', typeLabel: 'Runbook' });
  });

  it('has no path for relationships', () => {
    expect(getKiTypePath('memory.relationship')).toBeUndefined();
  });

  it('puts documents without a type under Other types / No type', () => {
    const untyped = { groupLabel: 'Other types', typeLabel: 'No type' };
    expect(getKiTypePath(undefined)).toEqual(untyped);
    expect(getKiTypePath('')).toEqual(untyped);
  });

  it('reads a stored type the way the list does', () => {
    const untyped = { groupLabel: 'Other types', typeLabel: 'No type' };
    // A document opened on its own comes back as stored: its type can be a list.
    expect(getKiTypePath(['fact.glossary', 'entity.service'])).toEqual({
      groupLabel: 'Entities',
      typeLabel: 'Service',
    });
    expect(getKiTypePath(['fact.glossary', 42])).toEqual({
      groupLabel: 'Facts',
      typeLabel: 'Glossary',
    });
    expect(getKiTypePath(null)).toEqual(untyped);
    expect(getKiTypePath([])).toEqual(untyped);
    expect(getKiTypePath(42)).toEqual(untyped);
    expect(getKiTypePath('x'.repeat(MAX_KI_TYPE_FILTER_LENGTH + 1))).toEqual(untyped);
  });
});

describe('buildKiTypeGroups', () => {
  const typeCounts = [
    { type: 'fact.telemetry_location', count: 37 },
    { type: 'entity.alert', count: 35 },
    { type: 'fact.component_behavior', count: 66 },
    { type: 'entity.service', count: 18 },
    { type: 'memory.relationship', count: 120 },
    { type: 'runbook', count: 4 },
    { type: 'entity.team', count: 0 },
  ];

  it('lists Entities, Facts and Other types with every type that has documents', () => {
    const groups = buildKiTypeGroups({ typeCounts });

    expect(groups.map(({ id, label }) => [id, label])).toEqual([
      ['entity', 'Entities'],
      ['fact', 'Facts'],
      ['other', 'Other types'],
    ]);
    expect(groups[0].types).toEqual([
      { type: 'entity.alert', label: 'Alert', count: 35 },
      { type: 'entity.service', label: 'Service', count: 18 },
    ]);
    expect(groups[1].types.map(({ type }) => type)).toEqual([
      'fact.component_behavior',
      'fact.telemetry_location',
    ]);
    expect(groups[2].types).toEqual([{ type: 'runbook', label: 'Runbook', count: 4 }]);
  });

  it('never lists relationships or types without documents', () => {
    const types = buildKiTypeGroups({ typeCounts }).flatMap((group) =>
      group.types.map(({ type }) => type)
    );

    expect(types).not.toContain('memory.relationship');
    expect(types).not.toContain('entity.team');
  });

  it('leaves out groups without types', () => {
    const groups = buildKiTypeGroups({
      typeCounts: [{ type: 'fact.glossary', count: 3 }],
    });

    expect(groups.map(({ id }) => id)).toEqual(['fact']);
    expect(buildKiTypeGroups({ typeCounts: [] })).toEqual([]);
  });

  it('lists documents without a type last in Other types, in its count', () => {
    const groups = buildKiTypeGroups({
      typeCounts: [
        { type: 'runbook', count: 4 },
        { type: 'fact.glossary', count: 1 },
      ],
      untypedCount: 2,
    });

    expect(groups.map(({ id }) => id)).toEqual(['fact', 'other']);
    expect(groups[1].count).toBe(6);
    expect(groups[1].types).toEqual([
      { type: 'runbook', label: 'Runbook', count: 4 },
      { type: UNTYPED_KI_TREE_TYPE, label: 'No type', count: 2 },
    ]);
    expect(
      buildKiTypeGroups({ typeCounts: [], untypedCount: 3 }).map(({ id, count }) => [id, count])
    ).toEqual([['other', 3]]);
  });

  it('follows the dreaming config order, then lists unknown types A to Z', () => {
    const groups = buildKiTypeGroups({
      typeCounts: [
        { type: 'entity.alert', count: 35 },
        { type: 'entity.zebra', count: 1 },
        { type: 'entity.service', count: 18 },
        { type: 'entity.dashboard', count: 2 },
      ],
      typeOrder: ['entity.service', 'entity.alert'],
    });

    expect(groups[0].types.map(({ type }) => type)).toEqual([
      'entity.service',
      'entity.alert',
      'entity.dashboard',
      'entity.zebra',
    ]);
  });
});
