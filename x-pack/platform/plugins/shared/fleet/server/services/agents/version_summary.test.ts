/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getVersionSummaryAggregations,
  parseVersionSummaryAggregation,
  VERSION_SUMMARY_AGGREGATION_NAME,
  VERSION_SUMMARY_MAX_POLICIES,
  VERSION_SUMMARY_MAX_VERSIONS,
  VERSION_SUMMARY_POLICIES_AGGREGATION_NAME,
  VERSION_SUMMARY_UNKNOWN_VERSION,
} from './version_summary';

describe('version summary', () => {
  describe('getVersionSummaryAggregations', () => {
    it('counts agents per version, with a status breakdown nested in each version', () => {
      expect(getVersionSummaryAggregations()).toEqual({
        [VERSION_SUMMARY_AGGREGATION_NAME]: {
          terms: {
            field: 'local_metadata.elastic.agent.version.keyword',
            size: VERSION_SUMMARY_MAX_VERSIONS,
            missing: VERSION_SUMMARY_UNKNOWN_VERSION,
          },
          aggs: { status: { terms: { field: 'status' } } },
        },
        [VERSION_SUMMARY_POLICIES_AGGREGATION_NAME]: {
          terms: { field: 'policy_id', size: VERSION_SUMMARY_MAX_POLICIES },
        },
      });
    });
  });

  describe('parseVersionSummaryAggregation', () => {
    it('returns an empty summary when the aggregation is missing', () => {
      expect(parseVersionSummaryAggregation(undefined)).toEqual({
        versionSummary: [],
        otherAgents: 0,
        policyIds: [],
      });
    });

    it('maps the buckets and fills the statuses that have no bucket with zero', () => {
      const { versionSummary, otherAgents } = parseVersionSummaryAggregation({
        [VERSION_SUMMARY_AGGREGATION_NAME]: {
          sum_other_doc_count: 0,
          buckets: [
            {
              key: '9.2.1',
              doc_count: 10,
              status: {
                buckets: [
                  { key: 'online', doc_count: 8 },
                  { key: 'offline', doc_count: 2 },
                ],
              },
            },
            { key: VERSION_SUMMARY_UNKNOWN_VERSION, doc_count: 1 },
          ],
        },
      } as any);

      expect(otherAgents).toBe(0);
      expect(versionSummary).toHaveLength(2);
      expect(versionSummary[0]).toMatchObject({
        version: '9.2.1',
        total: 10,
        statusSummary: { online: 8, offline: 2, error: 0, updating: 0, degraded: 0, inactive: 0 },
      });
      expect(versionSummary[1]).toMatchObject({
        version: VERSION_SUMMARY_UNKNOWN_VERSION,
        total: 1,
        statusSummary: { online: 0, offline: 0 },
      });
    });

    it('ignores statuses it does not know', () => {
      const { versionSummary } = parseVersionSummaryAggregation({
        [VERSION_SUMMARY_AGGREGATION_NAME]: {
          buckets: [
            { key: '9.2.1', doc_count: 1, status: { buckets: [{ key: 'unknown', doc_count: 1 }] } },
          ],
        },
      } as any);

      expect(versionSummary[0].statusSummary).not.toHaveProperty('unknown');
    });

    it('returns the ids of the policies that have agents', () => {
      const { policyIds } = parseVersionSummaryAggregation({
        [VERSION_SUMMARY_POLICIES_AGGREGATION_NAME]: {
          buckets: [
            { key: 'policy-a', doc_count: 10 },
            { key: 'policy-b#9.2', doc_count: 2 },
          ],
        },
      } as any);

      expect(policyIds).toEqual(['policy-a', 'policy-b#9.2']);
    });

    it('returns the number of agents on versions beyond the aggregation size', () => {
      const { otherAgents } = parseVersionSummaryAggregation({
        [VERSION_SUMMARY_AGGREGATION_NAME]: { sum_other_doc_count: 130, buckets: [] },
      } as any);

      expect(otherAgents).toBe(130);
    });
  });
});
