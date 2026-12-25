/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SOURCE_TYPES_WITH_STATS } from './source_stats_status';

describe('SOURCE_TYPES_WITH_STATS', () => {
  it('holds the managed source types, and not the direct ones', () => {
    expect([...SOURCE_TYPES_WITH_STATS].sort()).toEqual([
      'async_bulk',
      'otlp',
      'prometheus_remote_write',
    ]);
  });
});
