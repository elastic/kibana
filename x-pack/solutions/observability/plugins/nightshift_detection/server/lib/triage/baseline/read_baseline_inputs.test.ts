/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { HOUR_MS, MINUTE_MS } from '../../../../common/time';
import { wrapReading } from '../../signals/wrap_reading';
import { InMemorySignalStore } from '../../../test_utils/in_memory_signal_store';
import { readBaselineInputs } from './read_baseline_inputs';

const currentBucket = Date.UTC(2026, 11, 30, 12);

function signalAt(bucketStart: number, version = 1) {
  const wrapped = wrapReading({
    reading: {
      status: 'breached',
      fingerprint: 'checkout',
      entity: { type: 'service', name: 'checkout' },
      bucket_start: bucketStart,
      bucket_end: bucketStart + MINUTE_MS,
      value: 10,
      unit: 'percent',
      title: 'Checkout failures',
      description: '',
      importance: 50,
      evidence_esql: 'FROM logs-*',
      role: 'primary',
      compare_with_normal: true,
      details: {},
    },
    strategyId: 'test',
    strategyVersion: version,
    spaceId: 'default',
    scheduledMinute: currentBucket,
  });
  if (wrapped.dropped) {
    throw new Error(wrapped.note);
  }
  return wrapped.signal;
}

it('uses only same-version publications in the baseline window', async () => {
  const { history } = await readBaselineInputs({
    signal: signalAt(currentBucket),
    spaceId: 'default',
    store: new InMemorySignalStore(),
    esClient: elasticsearchServiceMock.createElasticsearchClient(),
    publishedInTick: [
      signalAt(currentBucket - HOUR_MS - MINUTE_MS),
      signalAt(currentBucket - HOUR_MS),
      signalAt(currentBucket - MINUTE_MS, 2),
      signalAt(currentBucket),
    ],
  });

  expect(history.map(({ bucket_start: bucketStart }) => bucketStart)).toEqual([
    currentBucket - HOUR_MS,
  ]);
});
