/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from 'expect';
import { get, omit } from 'lodash';
import type { MappingTypeMapping } from '@elastic/elasticsearch/lib/api/types';
import type { ThreatMatchRuleCreateProps } from '@kbn/security-solution-plugin/common/api/detection_engine';
import { ENRICHMENT_TYPES } from '@kbn/security-solution-plugin/common/cti/constants';
import {
  deleteAllRules,
  deleteAllAlerts,
  getRuleForAlertTesting,
} from '@kbn/detections-response-ftr-services';
import { getPreviewAlerts, previewRule, dataGeneratorFactory } from '../../../../utils';
import type { FtrProviderContext } from '../../../../../../ftr_provider_context';

const EVENTS_STANDARD = 'test-im-columnar-events-standard';
const EVENTS_COLUMNAR = 'test-im-columnar-events-columnar';
const THREATS_STANDARD = 'test-im-columnar-threats-standard';
const THREATS_COLUMNAR = 'test-im-columnar-threats-columnar';
const ALL_INDICES = [EVENTS_STANDARD, EVENTS_COLUMNAR, THREATS_STANDARD, THREATS_COLUMNAR];
// fixed, just after the fixtures below, so the previews do not depend on the wall clock
const TIMEFRAME_END = new Date('2026-10-07T00:01:00.000Z');

const eventMappings: MappingTypeMapping = {
  properties: {
    '@timestamp': { type: 'date' },
    host: { properties: { name: { type: 'keyword' } } },
    destination: { properties: { domain: { type: 'keyword' } } },
    threat: { properties: { framework: { type: 'keyword' } } },
  },
};

const threatMappings: MappingTypeMapping = {
  properties: {
    '@timestamp': { type: 'date' },
    host: { properties: { name: { type: 'keyword' } } },
    threat: {
      properties: {
        feed: { properties: { name: { type: 'keyword' } } },
        indicator: {
          properties: {
            type: { type: 'keyword' },
            domain: { type: 'keyword' },
            port: { type: 'long' },
            first_seen: { type: 'date' },
            file: { properties: { hash: { properties: { md5: { type: 'keyword' } } } } },
          },
        },
      },
    },
  },
};

// a columnar index rebuilds dates from doc values at millisecond precision, so the
// timestamps below are already written that way to keep both indices byte-identical
const singleIndicatorThreat = {
  '@timestamp': '2026-10-07T00:00:00.000Z',
  host: { name: 'threat-host-1' },
  threat: {
    feed: { name: 'feed-a' },
    indicator: {
      type: 'file',
      domain: 'zeta.example',
      port: 443,
      first_seen: '2026-10-01T00:00:00.000Z',
      file: { hash: { md5: '0cc175b9c0f1b6a831c399e269772661' } },
    },
  },
};

const arrayOfIndicatorsThreat = {
  '@timestamp': '2026-10-07T00:00:01.000Z',
  host: { name: 'threat-host-2' },
  threat: {
    indicator: [
      { type: 'zz-type', domain: 'zz.example', file: { hash: { md5: 'ffff' } } },
      { type: 'aa-type', domain: 'aa.example', file: { hash: { md5: '0000' } } },
    ],
  },
};

// never matches; it only keeps the threat count above the event count so the rule
// takes the event-first path, where multi-valued threat fields can match at all
const unrelatedThreat = {
  '@timestamp': '2026-10-07T00:00:02.000Z',
  host: { name: 'threat-host-3' },
  threat: { indicator: { type: 'domain-name', domain: 'unrelated.example' } },
};

const threats = [singleIndicatorThreat, arrayOfIndicatorsThreat, unrelatedThreat];

const events = [
  {
    '@timestamp': '2026-10-07T00:00:10.000Z',
    host: { name: 'event-host-1' },
    destination: { domain: 'zeta.example' },
    threat: { framework: 'MITRE ATT&CK' },
  },
  {
    '@timestamp': '2026-10-07T00:00:11.000Z',
    host: { name: 'event-host-2' },
    destination: { domain: 'zz.example' },
  },
];

const expectedSingleIndicator = {
  type: 'file',
  domain: 'zeta.example',
  port: 443,
  first_seen: '2026-10-01T00:00:00.000Z',
  file: { hash: { md5: '0cc175b9c0f1b6a831c399e269772661' } },
};

/** `matched.index` and `matched.id` differ between the two threat indices by construction */
const comparableEnrichments = (enrichments: unknown) =>
  (enrichments as Array<Record<string, unknown>>).map((enrichment) =>
    omit(enrichment, ['matched.index', 'matched.id'])
  );

export default ({ getService }: FtrProviderContext) => {
  const supertest = getService('supertest');
  const es = getService('es');
  const log = getService('log');

  const indexInto = (index: string) =>
    dataGeneratorFactory({ es, index, log }).indexListOfDocuments;

  const getRule = (eventIndex: string, threatIndex: string): ThreatMatchRuleCreateProps => ({
    ...getRuleForAlertTesting([eventIndex]),
    from: 'now-10y',
    type: 'threat_match',
    language: 'kuery',
    query: '*:*',
    threat_query: '*:*',
    threat_language: 'kuery',
    threat_index: [threatIndex],
    threat_indicator_path: 'threat.indicator',
    threat_mapping: [
      {
        entries: [
          { field: 'destination.domain', value: 'threat.indicator.domain', type: 'mapping' },
        ],
      },
    ],
  });

  /** alert `_source` keyed by the matched destination domain so the runs line up */
  const getAlertsByDomain = async (previewId: string) => {
    const previewAlerts = await getPreviewAlerts({ es, previewId });
    return Object.fromEntries(
      previewAlerts.map((alert) => {
        const source = alert._source as Record<string, unknown>;
        const domain = get(source, 'destination.domain') ?? source['destination.domain'];
        return [domain as string, source];
      })
    );
  };

  describe('@ess @serverless @serverlessQA Indicator match rule with logsdb_columnar indices', () => {
    before(async () => {
      await es.indices.delete({ index: ALL_INDICES, ignore_unavailable: true });
      await es.indices.create({ index: EVENTS_STANDARD, mappings: eventMappings });
      await es.indices.create({
        index: EVENTS_COLUMNAR,
        settings: { index: { mode: 'logsdb_columnar' } },
        mappings: eventMappings,
      });
      await es.indices.create({ index: THREATS_STANDARD, mappings: threatMappings });
      await es.indices.create({
        index: THREATS_COLUMNAR,
        settings: { index: { mode: 'logsdb_columnar' } },
        mappings: threatMappings,
      });
      await indexInto(EVENTS_STANDARD)(events);
      await indexInto(EVENTS_COLUMNAR)(events);
      await indexInto(THREATS_STANDARD)(threats);
      await indexInto(THREATS_COLUMNAR)(threats);
    });

    after(async () => {
      await es.indices.delete({ index: ALL_INDICES, ignore_unavailable: true });
    });

    beforeEach(async () => {
      await deleteAllAlerts(supertest, log, es);
      await deleteAllRules(supertest, log);
    });

    it('confirms the columnar threat index really returns dotted _source', async () => {
      const response = await es.search({
        index: THREATS_COLUMNAR,
        query: { term: { 'threat.indicator.domain': 'zeta.example' } },
        _source: ['threat.indicator.*', 'threat.feed.*'],
      });
      expect(response.hits.hits).toHaveLength(1);
      expect(response.hits.hits[0]._source).toEqual({
        'threat.feed.name': 'feed-a',
        'threat.indicator.domain': 'zeta.example',
        'threat.indicator.file.hash.md5': '0cc175b9c0f1b6a831c399e269772661',
        'threat.indicator.first_seen': '2026-10-01T00:00:00.000Z',
        'threat.indicator.port': 443,
        'threat.indicator.type': 'file',
      });
    });

    it('enriches alerts from a columnar threat index exactly like a standard threat index', async () => {
      const standard = await previewRule({
        supertest,
        rule: getRule(EVENTS_STANDARD, THREATS_STANDARD),
        timeframeEnd: TIMEFRAME_END,
      });
      const columnar = await previewRule({
        supertest,
        rule: getRule(EVENTS_STANDARD, THREATS_COLUMNAR),
        timeframeEnd: TIMEFRAME_END,
      });
      expect(standard.logs[0].errors).toEqual([]);
      expect(columnar.logs[0].errors).toEqual([]);

      const standardAlerts = await getAlertsByDomain(standard.previewId);
      const columnarAlerts = await getAlertsByDomain(columnar.previewId);

      // the standard run is the oracle for the columnar run
      const standardEnrichments = get(standardAlerts['zeta.example'], 'threat.enrichments');
      const columnarEnrichments = get(columnarAlerts['zeta.example'], 'threat.enrichments');
      expect(comparableEnrichments(columnarEnrichments)).toEqual(
        comparableEnrichments(standardEnrichments)
      );
      // and both carry the full indicator, so the equality above is not two empty objects
      expect(columnarEnrichments).toEqual([
        {
          feed: { name: 'feed-a' },
          indicator: expectedSingleIndicator,
          matched: {
            atomic: 'zeta.example',
            field: 'destination.domain',
            id: expect.any(String),
            index: THREATS_COLUMNAR,
            type: ENRICHMENT_TYPES.IndicatorMatchRule,
          },
        },
      ]);
      expect(get(columnarAlerts['zeta.example'], 'threat.framework')).toEqual('MITRE ATT&CK');
    });

    it('keeps every value of an array of indicator objects from a columnar threat index', async () => {
      // A columnar index returns an array of indicator objects as one array per leaf and the
      // pairing between leaves is lost, so the enrichment carries one indicator with multi-valued
      // leaves rather than a guessed first object. (A standard index does not alert on this
      // document at all on the event-first path, because the matched value is not read through
      // arrays of objects; that is pre-existing and not asserted here.)
      const { previewId, logs } = await previewRule({
        supertest,
        rule: getRule(EVENTS_STANDARD, THREATS_COLUMNAR),
        timeframeEnd: TIMEFRAME_END,
      });
      expect(logs[0].errors).toEqual([]);

      const columnarAlerts = await getAlertsByDomain(previewId);
      // (an empty `feed` object does not survive indexing, as in the standard-index tests)
      expect(get(columnarAlerts['zz.example'], 'threat.enrichments')).toEqual([
        {
          indicator: {
            type: ['zz-type', 'aa-type'],
            domain: ['zz.example', 'aa.example'],
            file: { hash: { md5: ['ffff', '0000'] } },
          },
          matched: {
            atomic: 'zz.example',
            field: 'destination.domain',
            id: expect.any(String),
            index: THREATS_COLUMNAR,
            type: ENRICHMENT_TYPES.IndicatorMatchRule,
          },
        },
      ]);
    });

    it('enriches alerts from a columnar event index without duplicating the threat object', async () => {
      const standard = await previewRule({
        supertest,
        rule: getRule(EVENTS_STANDARD, THREATS_STANDARD),
        timeframeEnd: TIMEFRAME_END,
      });
      const columnar = await previewRule({
        supertest,
        rule: getRule(EVENTS_COLUMNAR, THREATS_STANDARD),
        timeframeEnd: TIMEFRAME_END,
      });
      expect(columnar.logs[0].errors).toEqual([]);

      const standardAlerts = await getAlertsByDomain(standard.previewId);
      const columnarAlerts = await getAlertsByDomain(columnar.previewId);

      const columnarSource = columnarAlerts['zeta.example'];
      // the event's own threat field stays in the notation the index returned it in,
      // and the enrichments are written in that same notation rather than alongside it
      expect(columnarSource['threat.framework']).toEqual('MITRE ATT&CK');
      expect(columnarSource).not.toHaveProperty('threat');
      expect(columnarSource['threat.enrichments']).toEqual(
        get(standardAlerts['zeta.example'], 'threat.enrichments')
      );
      expect(get(columnarSource, ['threat.enrichments', 0, 'matched', 'atomic'])).toEqual(
        'zeta.example'
      );
    });
  });
};
