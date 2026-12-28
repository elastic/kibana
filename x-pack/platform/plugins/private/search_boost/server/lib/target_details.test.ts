/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IndicesDataStream } from '@elastic/elasticsearch/lib/api/types';
import { getTargetDetails, toRetention } from './target_details';

const dataStream = (name: string, lifecycle?: IndicesDataStream['lifecycle']) =>
  ({ name, lifecycle }) as IndicesDataStream;

const DATA_STREAMS = [dataStream('logs', { enabled: true, effective_retention: '30d' })];

describe('toRetention', () => {
  it.each([
    ['no lifecycle', undefined, { type: 'disabled' }],
    ['a disabled lifecycle', { enabled: false }, { type: 'disabled' }],
    ['no retention', { enabled: true }, { type: 'infinite' }],
    [
      'a retention',
      { effective_retention: '7d' },
      { type: 'value', value: '7d', inMilliseconds: 604_800_000 },
    ],
    [
      'a retention in hours',
      { effective_retention: '12h' },
      { type: 'value', value: '12h', inMilliseconds: 43_200_000 },
    ],
    [
      'a retention in seconds',
      { effective_retention: '60s' },
      { type: 'value', value: '60s', inMilliseconds: 60_000 },
    ],
    // Elasticsearch accepts "-1" and "0", and returns them as "-1" and "0ms".
    [
      'a negative retention',
      { effective_retention: '-1' },
      { type: 'value', value: '-1', inMilliseconds: -1 },
    ],
    [
      'a zero retention',
      { effective_retention: '0ms' },
      { type: 'value', value: '0ms', inMilliseconds: 0 },
    ],
  ])('reads %s', (_, lifecycle, expected) => {
    expect(toRetention(lifecycle as IndicesDataStream['lifecycle'])).toEqual(expected);
  });
});

describe('getTargetDetails', () => {
  it('keys the retention of each data stream by name', () => {
    expect(Object.fromEntries(getTargetDetails(DATA_STREAMS))).toEqual({
      logs: { retention: { type: 'value', value: '30d', inMilliseconds: 2_592_000_000 } },
    });
  });
});
