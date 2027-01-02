/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { buildReportSpecs } from './report_documents';
import { loadManifest, loadSamples } from './load_corpus';

// The product's own report filter and Tier 1 predicate, loaded at test time: the
// plugin is not a dependency of this package.
const HUNT = '../../../../../plugins/alertzero/server/services/watches/hunt';
const { loadReportHuntContext } = jest.requireActual(`${HUNT}/common/load_report_context`);
const { isTier1SearchableIoc } = jest.requireActual(`${HUNT}/tier1/attribute_hits`);

const samples = loadSamples();
const specs = buildReportSpecs(loadManifest(), samples, 'A');

/** The indicators a hunt searches for, read from the report as the product reads it. */
const searchedIocs = async (document: Record<string, unknown>) => {
  const esClient = {
    search: async () => ({
      hits: { hits: [{ _source: { extracted: { iocs: document['extracted.iocs'] } } }] },
    }),
  } as unknown as ElasticsearchClient;
  const context = await loadReportHuntContext({ esClient, spaceId: 'default', reportId: 'r' });
  return context.iocs.filter(isTier1SearchableIoc) as Array<{ type: string; value: string }>;
};

describe('report indicators, as the hunt reads them', () => {
  const iocReports = specs.filter((spec) => spec.reportClass === 'R-ioc');

  it('gives each of the five indicator reports something to search for', async () => {
    expect(iocReports).toHaveLength(5);
    for (const spec of iocReports) {
      expect((await searchedIocs(spec.document)).length).toBeGreaterThan(0);
    }
  });

  it.each(specs.filter((spec) => spec.document['extracted.iocs']).map((s) => [s.runKey, s]))(
    '%s keeps every indicator it carries',
    async (_runKey, spec) => {
      const written = spec.document['extracted.iocs'] as Array<{ value: string }>;
      expect((await searchedIocs(spec.document)).map((i) => i.value)).toEqual(
        written.map((i) => i.value)
      );
    }
  );

  it('carries no hash that any seeded document contains', async () => {
    const hashes = (await Promise.all(specs.map((s) => searchedIocs(s.document))))
      .flat()
      .filter((i) => i.type === 'hash')
      .map((i) => i.value);
    expect(hashes.length).toBeGreaterThan(0);
    const corpus = JSON.stringify(samples).toLowerCase();
    expect(hashes.filter((hash) => corpus.includes(hash.toLowerCase()))).toEqual([]);
  });
});
