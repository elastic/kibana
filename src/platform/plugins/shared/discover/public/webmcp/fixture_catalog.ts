/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Fixture catalog v1, frozen on Nov 3, 2026. The source of truth is
 * `webmcp/research/protocol/catalog.json`; `fixture_catalog.test.ts` fails if
 * this copy drifts from it. The query tool accepts only these IDs (PRD R3).
 */

export const FIXTURE_CATALOG_VERSION = '1';

export const FIXTURE_TIME_RANGE = {
  from: '2026-01-01T00:00:00.000Z',
  to: '2026-01-02T00:00:00.000Z',
} as const;

export const FIXTURE_QUERY_IDS = [
  'fx_all',
  'fx_errors',
  'fx_by_host',
  'fx_api_large',
  'fx_none',
] as const;

export type FixtureQueryId = (typeof FIXTURE_QUERY_IDS)[number];

export const FIXTURE_QUERIES: Record<FixtureQueryId, { esql: string; expectedRows: number }> = {
  fx_all: { esql: 'FROM webmcp_fixture', expectedRows: 200 },
  fx_errors: { esql: 'FROM webmcp_fixture | WHERE status >= 500', expectedRows: 33 },
  fx_by_host: {
    esql: 'FROM webmcp_fixture | STATS c = COUNT(*) BY host | SORT host',
    expectedRows: 5,
  },
  fx_api_large: {
    esql: 'FROM webmcp_fixture | WHERE path LIKE "/api/*" AND bytes > 5000',
    expectedRows: 39,
  },
  fx_none: { esql: 'FROM webmcp_fixture | WHERE status == 418', expectedRows: 0 },
};
