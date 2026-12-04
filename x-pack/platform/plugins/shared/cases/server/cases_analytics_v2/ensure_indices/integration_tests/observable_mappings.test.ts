/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { createEsClientForTesting, createTestEsCluster } from '@kbn/test';
import { ToolingLog } from '@kbn/tooling-log';
import { makeCase } from '../../__test_helpers__';
import { CASE_INDEX_NAME as index } from '../../constants';
import { CASE_INDEX_MAPPING } from '../../mappings/case';
import { buildCaseDoc } from '../../writer/case_doc_builder';
import { ensureCaseIndex } from '../case';

describe('case observable keyword mappings', () => {
  const esServer = createTestEsCluster({
    clusterName: 'cases-observable-mappings',
    log: new ToolingLog({ writeTo: process.stdout, level: 'error' }),
    license: 'trial',
  });
  const esClient = createEsClientForTesting({ esUrl: esServer.getUrl() });

  beforeAll(() => esServer.start(), esServer.getStartTimeout());
  afterAll(async () => {
    await esClient.close();
    await esServer.stop();
  });

  it('keeps oversized values in _source for materialized and new types, without reindexing', async () => {
    await esClient.indices.create({
      index,
      settings: { 'index.mode': 'lookup' },
      mappings: {
        ...CASE_INDEX_MAPPING,
        properties: {
          ...CASE_INDEX_MAPPING.properties,
          'case.observables.explicit': { type: 'keyword', index: false, ignore_above: 32766 },
        },
        dynamic_templates: [
          {
            observables_keyword: {
              path_match: 'case.observables.*',
              mapping: { type: 'keyword', ignore_above: 32766 },
            },
          },
        ],
      },
    });
    const previouslyIndexed = 'a'.repeat(9000);
    await esClient.index({
      index,
      id: 'existing',
      document: { case: { observables: { legacy: [previouslyIndexed] } } },
    });

    const deps = { esClient, logger: loggerMock.create() };
    await Promise.all([ensureCaseIndex(deps), ensureCaseIndex(deps)]);

    // Below the old character limit, but 36,000 UTF-8 bytes: too large for a Lucene term.
    const imported = '界'.repeat(12_000);
    const document = buildCaseDoc(makeCase('imported'), [
      { typeKey: 'legacy', value: imported },
      { typeKey: 'legacy', value: 'old' },
      { typeKey: 'fresh', value: imported },
      { typeKey: 'fresh', value: 'new' },
      { typeKey: 'explicit', value: imported },
    ]);
    await esClient.index({ index, id: 'imported', document, refresh: true });

    const result = await esClient.search({
      index,
      query: { ids: { values: ['imported'] } },
      docvalue_fields: ['case.observables.*'],
    });
    expect(result.hits.hits).toHaveLength(1);
    expect(result.hits.hits[0]._source).toMatchObject({
      case: {
        observables: { legacy: [imported, 'old'], fresh: [imported, 'new'], explicit: [imported] },
      },
    });
    expect(result.hits.hits[0].fields).toEqual({
      'case.observables.legacy': ['old'],
      'case.observables.fresh': ['new'],
    });
    const { count } = await esClient.count({
      index,
      query: { term: { 'case.observables.legacy': previouslyIndexed } },
    });
    expect(count).toBe(1);
  });
});
