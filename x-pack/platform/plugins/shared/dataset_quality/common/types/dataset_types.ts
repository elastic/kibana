/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// https://github.com/gcanti/io-ts/blob/master/index.md#union-of-string-literals
import * as t from 'io-ts';
import { DATA_SELECTOR, FAILURE_STORE_SELECTOR } from '../constants';

export const DATA_STREAM_TYPES = ['logs', 'metrics', 'traces', 'synthetics', 'profiling'] as const;

export type DataStreamType = (typeof DATA_STREAM_TYPES)[number];

export const dataStreamTypesRt = t.keyof(
  Object.fromEntries(DATA_STREAM_TYPES.map((type) => [type, null])) as Record<DataStreamType, null>
);

export const dataStreamSelectorsRt = t.keyof({
  [FAILURE_STORE_SELECTOR]: null,
  [DATA_SELECTOR]: null,
});

export type DataStreamSelector = t.TypeOf<typeof dataStreamSelectorsRt>;
