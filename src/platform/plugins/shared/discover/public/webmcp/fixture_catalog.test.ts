/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readFileSync } from 'fs';
import { resolve } from 'path';
import { REPO_ROOT } from '@kbn/repo-info';
import {
  FIXTURE_CATALOG_VERSION,
  FIXTURE_QUERIES,
  FIXTURE_QUERY_IDS,
  FIXTURE_TIME_RANGE,
} from './fixture_catalog';

const frozen = JSON.parse(
  readFileSync(
    resolve(REPO_ROOT, 'src/platform/plugins/shared/webmcp/research/protocol/catalog.json'),
    'utf8'
  )
) as {
  version: string;
  timeRange: { from: string; to: string };
  queries: Array<{ id: string; esql: string; expectedRows: number }>;
};

describe('fixture catalog', () => {
  it('matches the frozen research catalog exactly', () => {
    expect(FIXTURE_CATALOG_VERSION).toBe(frozen.version);
    expect(FIXTURE_TIME_RANGE).toEqual(frozen.timeRange);
    expect([...FIXTURE_QUERY_IDS]).toEqual(frozen.queries.map((q) => q.id));
    for (const query of frozen.queries) {
      expect(FIXTURE_QUERIES[query.id as keyof typeof FIXTURE_QUERIES]).toEqual({
        esql: query.esql,
        expectedRows: query.expectedRows,
      });
    }
  });
});
