/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { createPrebuiltRuleAssetsClient } from '../../../../prebuilt_rules/logic/rule_assets/__mocks__/prebuilt_rule_assets_client';
import { getPrebuiltRuleMock } from '../../../../prebuilt_rules/model/rule_assets/prebuilt_rule_asset.mock';
import type { PrebuiltRuleAsset } from '../../../../prebuilt_rules/model/rule_assets/prebuilt_rule_asset';
import { syncPrebuiltRuleSearch } from './prebuilt_rule_search_sync';
import {
  buildPrebuiltAssetSearchDocument,
  RULE_SEARCH_FORMAT_VERSION,
} from './rule_search_document';
import { prebuiltAssetSearchDocumentId, RULE_SEARCH_INDEX } from './rule_search_index';

const ruleA = getPrebuiltRuleMock({ rule_id: 'a', name: 'Rule A' });
const ruleB = getPrebuiltRuleMock({ rule_id: 'b', name: 'Rule B' });

const setup = (catalog: PrebuiltRuleAsset[], indexed: PrebuiltRuleAsset[] = []) => {
  const ruleAssetsClient = createPrebuiltRuleAssetsClient();
  ruleAssetsClient.fetchLatestVersions.mockResolvedValue(
    catalog.map(({ rule_id, version }) => ({ rule_id, version }))
  );
  ruleAssetsClient.fetchAssetsByVersion.mockResolvedValue({ assets: catalog });
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const documents = new Map(
    indexed.map(
      (rule) =>
        [
          prebuiltAssetSearchDocumentId(rule.rule_id),
          buildPrebuiltAssetSearchDocument(rule),
        ] as const
    )
  );
  esClient.mget.mockImplementation(async (request) => ({
    docs: ((request?.ids ?? []) as string[]).map((_id) => ({
      _index: RULE_SEARCH_INDEX,
      _id,
      found: documents.has(_id),
      _source: documents.get(_id),
    })),
  }));
  esClient.bulk.mockResolvedValue({ errors: false, took: 1, items: [] });
  esClient.deleteByQuery.mockResolvedValue({ deleted: 0 });
  const signal = new AbortController().signal;
  const sync = (previousHash?: string, deadline = Infinity) =>
    syncPrebuiltRuleSearch({ esClient, ruleAssetsClient, signal, deadline, previousHash });
  return { esClient, ruleAssetsClient, sync };
};

describe('syncPrebuiltRuleSearch', () => {
  it('indexes one document per catalog rule on the first copy', async () => {
    const { esClient, sync } = setup([ruleA, ruleB]);

    const result = await sync();

    expect(result.catalogHash).toEqual(expect.any(String));
    expect(esClient.bulk.mock.calls[0][0].operations).toEqual([
      { index: { _id: 'prebuilt_asset:a' } },
      buildPrebuiltAssetSearchDocument(ruleA),
      { index: { _id: 'prebuilt_asset:b' } },
      buildPrebuiltAssetSearchDocument(ruleB),
    ]);
  });

  it('skips comparison when the catalog hash matches', async () => {
    const { esClient, ruleAssetsClient, sync } = setup([ruleA, ruleB]);
    const { catalogHash } = await sync();
    esClient.mget.mockClear();
    ruleAssetsClient.fetchAssetsByVersion.mockClear();

    expect(await sync(catalogHash)).toMatchObject({ catalogHash, rulesCompared: 0 });
    expect(esClient.mget).not.toHaveBeenCalled();
    expect(ruleAssetsClient.fetchAssetsByVersion).not.toHaveBeenCalled();
  });

  it('compares all catalog rules when a full sync has no previous hash', async () => {
    const { esClient, sync } = setup([ruleA, ruleB], [ruleA, ruleB]);

    const result = await sync();

    expect(esClient.mget.mock.calls[0][0]?.ids).toEqual(['prebuilt_asset:a', 'prebuilt_asset:b']);
    expect(result.rulesCompared).toBe(2);
    expect(esClient.bulk).not.toHaveBeenCalled();
  });

  it('updates only the version fields when the text stays the same', async () => {
    const { esClient, sync } = setup([{ ...ruleA, version: 2 }], [ruleA]);

    await sync();

    expect(esClient.bulk.mock.calls[0][0].operations).toEqual([
      { update: { _id: 'prebuilt_asset:a' } },
      { doc: { version: 2, format_version: RULE_SEARCH_FORMAT_VERSION } },
    ]);
  });

  it('indexes the new text when a rule changes', async () => {
    const updated = { ...ruleA, description: 'New description', version: 2 };
    const { esClient, sync } = setup([updated], [ruleA]);

    await sync();

    expect(esClient.bulk.mock.calls[0][0].operations).toEqual([
      { index: { _id: 'prebuilt_asset:a' } },
      expect.objectContaining({ text: expect.stringContaining(updated.description), version: 2 }),
    ]);
  });

  it('deletes only catalog documents for rules that left the catalog', async () => {
    const { esClient, sync } = setup([ruleB], [ruleA, ruleB]);
    esClient.deleteByQuery.mockResolvedValue({ deleted: 1 });

    const result = await sync();

    expect(esClient.deleteByQuery.mock.calls[0][0]).toMatchObject({
      index: RULE_SEARCH_INDEX,
      query: {
        bool: {
          filter: [{ term: { type: 'prebuilt_asset' } }],
          must_not: [{ terms: { rule_id: ['b'] } }],
        },
      },
    });
    expect(result.documentsDeleted).toBe(1);
  });

  it('returns no hash at the deadline and compares again on the next run', async () => {
    const { esClient, sync } = setup([ruleA]);
    const deadline = 100;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(0);
    esClient.bulk.mockImplementationOnce(async () => {
      clock.mockReturnValue(deadline);
      return { errors: false, took: 1, items: [] };
    });
    try {
      const partial = await sync('old-hash', deadline);
      expect(partial.catalogHash).toBeUndefined();
      expect(partial.documentsWritten).toBe(1);
      expect(esClient.deleteByQuery).not.toHaveBeenCalled();
      esClient.mget.mockClear();

      const complete = await sync(partial.catalogHash);
      expect(esClient.mget).toHaveBeenCalledTimes(1);
      expect(complete.catalogHash).toEqual(expect.any(String));
    } finally {
      clock.mockRestore();
    }
  });
});
