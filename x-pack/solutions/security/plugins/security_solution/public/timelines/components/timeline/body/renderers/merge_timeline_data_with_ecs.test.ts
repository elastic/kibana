/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EcsSecurityExtension as Ecs } from '@kbn/securitysolution-ecs';
import type { TimelineNonEcsData } from '@kbn/securitysolution-timeline-common';
import { mergeTimelineDataWithEcs } from './merge_timeline_data_with_ecs';

describe('mergeTimelineDataWithEcs', () => {
  const data: TimelineNonEcsData[] = [{ field: 'host.name', value: ['from-data'] }];
  const ecs = {
    _id: 'alert-1',
    host: { name: ['from-ecs'], os: { type: ['linux'] } },
    user: { name: ['user-1'] },
  } as Ecs;

  it('returns data when there is no ecs', () => {
    expect(mergeTimelineDataWithEcs(data, undefined)).toBe(data);
    expect(mergeTimelineDataWithEcs(undefined, undefined)).toEqual([]);
  });

  it('adds the ecs fields that data does not have, keeping the data values', () => {
    expect(mergeTimelineDataWithEcs(data, ecs)).toEqual([
      { field: 'host.name', value: ['from-data'] },
      { field: '_id', value: ['alert-1'] },
      { field: 'host.os.type', value: ['linux'] },
      { field: 'user.name', value: ['user-1'] },
    ]);
  });

  it('returns the ecs fields when there is no data', () => {
    expect(mergeTimelineDataWithEcs(undefined, ecs)).toEqual([
      { field: '_id', value: ['alert-1'] },
      { field: 'host.name', value: ['from-ecs'] },
      { field: 'host.os.type', value: ['linux'] },
      { field: 'user.name', value: ['user-1'] },
    ]);
  });

  it('returns the same result when called again with the same data and ecs', () => {
    const first = mergeTimelineDataWithEcs(data, ecs);
    const second = mergeTimelineDataWithEcs(data, ecs);

    expect(second).toEqual(first);
    expect(second).toBe(first);
  });

  it('merges a different ecs for the same data instead of reusing the earlier result', () => {
    mergeTimelineDataWithEcs(data, ecs);
    const otherEcs = { _id: 'alert-2', user: { name: ['user-2'] } } as Ecs;

    expect(mergeTimelineDataWithEcs(data, otherEcs)).toEqual([
      { field: 'host.name', value: ['from-data'] },
      { field: '_id', value: ['alert-2'] },
      { field: 'user.name', value: ['user-2'] },
    ]);
  });
});
