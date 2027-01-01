/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildSlo } from '../data/slo/slo';
import { mergeWithExistingSlo } from './merge_with_existing_slo';
import { sloDefinition } from './mocks';

describe('mergeWithExistingSlo', () => {
  const existingSlo = buildSlo({
    groupBy: ['service.name'],
    tags: ['production'],
    settings: { syncDelay: '5m', frequency: '2m', preventInitialBackfill: true },
    artifacts: { dashboards: [{ id: 'dashboard-1' }] },
  });

  it('keeps the stored values the proposal leaves out', () => {
    const { tags, ...withoutTags } = sloDefinition;

    expect(mergeWithExistingSlo(withoutTags, existingSlo)).toEqual({
      ...withoutTags,
      groupBy: ['service.name'],
      tags: ['production'],
      settings: { syncDelay: '5m', frequency: '2m', preventInitialBackfill: true },
      artifacts: { dashboards: [{ id: 'dashboard-1' }] },
    });
  });

  it('keeps the stored groupBy when the proposal has an empty one', () => {
    expect(mergeWithExistingSlo({ ...sloDefinition, groupBy: '' }, existingSlo).groupBy).toEqual([
      'service.name',
    ]);
  });

  it('uses the proposed values, and merges the settings one by one', () => {
    const merged = mergeWithExistingSlo(
      {
        ...sloDefinition,
        groupBy: '*',
        tags: [],
        settings: { frequency: '10m' },
        artifacts: { dashboards: [] },
      },
      existingSlo
    );

    expect(merged.groupBy).toBe('*');
    expect(merged.tags).toEqual([]);
    expect(merged.settings).toEqual({
      syncDelay: '5m',
      frequency: '10m',
      preventInitialBackfill: true,
    });
    expect(merged.artifacts).toEqual({ dashboards: [] });
  });
});
