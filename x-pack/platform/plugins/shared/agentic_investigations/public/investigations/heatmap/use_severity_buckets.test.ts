/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { severityBucketsQuerySchema } from '../../../common/investigations/investigation';
import { type InvestigationsHeatmapFilters, toSeverityBucketsQuery } from './use_severity_buckets';

const END = '2026-12-23T10:17:00.000Z';
const before = (seconds: number) => new Date(Date.parse(END) - seconds * 1000).toISOString();

const noFilters = (rangeSeconds: number): InvestigationsHeatmapFilters => ({
  query: '',
  statuses: [],
  severities: [],
  assignees: [],
  createdAfter: before(rangeSeconds),
  createdBefore: END,
});

describe('toSeverityBucketsQuery', () => {
  it('maps every set filter and the range', () => {
    expect(
      toSeverityBucketsQuery(
        {
          ...noFilters(7200),
          query: 'disk',
          statuses: ['open'],
          severities: ['critical', 'none'],
          assignees: ['u1', 'u2'],
          entity: 'host-1',
        },
        60
      )
    ).toEqual({
      created_after: before(7200),
      created_before: END,
      bucket_size_seconds: 120,
      query: 'disk',
      status: ['open'],
      severity: ['critical', 'none'],
      assignee: ['u1', 'u2'],
      entity: 'host-1',
    });
  });

  it('omits empty filters', () => {
    expect(Object.keys(toSeverityBucketsQuery(noFilters(3600), 60)).sort()).toEqual([
      'bucket_size_seconds',
      'created_after',
      'created_before',
    ]);
  });

  it.each([
    ['15 minutes', 15 * 60],
    ['30 days', 30 * 86400],
  ])('builds a query the endpoint accepts for %s', (_label, rangeSeconds) => {
    expect(
      severityBucketsQuerySchema.safeParse(toSeverityBucketsQuery(noFilters(rangeSeconds), 60))
        .success
    ).toBe(true);
  });
});
