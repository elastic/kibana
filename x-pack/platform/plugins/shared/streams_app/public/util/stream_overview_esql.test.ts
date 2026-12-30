/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser } from '@elastic/esql';

import {
  buildDataQualityTotalDocCountEsql,
  buildDataQualityDegradedDocCountEsql,
  buildDataQualityIgnoredFieldsCountEsql,
  buildTopFailureReasonsEsql,
  buildStreamIngestHistogramEsql,
  getMeaningfulBucketMs,
} from './stream_overview_esql';

const SPECIAL_STREAM =
  'logs-cloud_asset_inventory.asset_inventory-orchestrator_gcp_kubernetes_engine_(gke)_cluster-default';

// #306971 was `esql.from` throwing in Kibana while the page rendered, so every generated query is
// parsed here instead of only being checked for substrings.
const expectParses = (query: string) => {
  expect(Parser.parse(query).errors).toEqual([]);
};

describe('stream_overview_esql', () => {
  describe('stream names with special characters', () => {
    it('quotes the stream name in the total doc count query', () => {
      const query = buildDataQualityTotalDocCountEsql(SPECIAL_STREAM);
      expect(query).toContain(`"${SPECIAL_STREAM}"`);
      expectParses(query);
    });

    it('quotes the stream name in the ingest histogram query', () => {
      const query = buildStreamIngestHistogramEsql(SPECIAL_STREAM, 300000);
      expect(query).toContain(`FROM "${SPECIAL_STREAM}"`);
      expectParses(query);
    });

    it('quotes the stream name in the degraded and ignored fields queries', () => {
      // The degraded query uses the default pretty printer, which wraps long
      // source names across lines, so the parts are checked separately.
      const degradedQuery = buildDataQualityDegradedDocCountEsql(SPECIAL_STREAM);
      expect(degradedQuery).toContain(`"${SPECIAL_STREAM}"`);
      expect(degradedQuery).toContain('METADATA _ignored');
      expectParses(degradedQuery);

      const ignoredFieldsQuery = buildDataQualityIgnoredFieldsCountEsql(SPECIAL_STREAM);
      expect(ignoredFieldsQuery).toContain(`"${SPECIAL_STREAM}" METADATA _ignored`);
      expectParses(ignoredFieldsQuery);
    });

    it('quotes the failure store selector in the top failure reasons query', () => {
      const query = buildTopFailureReasonsEsql(SPECIAL_STREAM);
      expect(query).toContain(`FROM "${SPECIAL_STREAM}::failures"`);
      expectParses(query);
    });

    it('quotes every index of a comma-separated source list', () => {
      const source = `${SPECIAL_STREAM},${SPECIAL_STREAM}::failures`;
      const query = buildStreamIngestHistogramEsql(source, 300000);
      expect(query).toContain(`FROM "${SPECIAL_STREAM}", "${SPECIAL_STREAM}::failures"`);
      expectParses(query);
    });
  });

  describe('plain index patterns', () => {
    it('keeps wildcard patterns working', () => {
      const query = buildDataQualityTotalDocCountEsql('logs-*');
      expect(query).toBe('FROM "logs-*" | STATS doc_count = COUNT(*)');
      expectParses(query);
    });
  });

  describe('getMeaningfulBucketMs', () => {
    it('snaps to meaningful intervals', () => {
      expect(getMeaningfulBucketMs(30 * 60 * 1000, 25)).toBe(60 * 1000);
      expect(getMeaningfulBucketMs(2 * 24 * 60 * 60 * 1000, 25)).toBe(60 * 60 * 1000);
    });
  });
});
