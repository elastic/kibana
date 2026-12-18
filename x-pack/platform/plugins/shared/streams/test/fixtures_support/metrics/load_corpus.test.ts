/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MetricsDocument } from './rebase_corpus';
import { deleteCorpus, loadCorpus } from './load_corpus';

const DOCUMENT: MetricsDocument = {
  '@timestamp': '2026-12-18T15:20:28.649Z',
  resource: { attributes: { 'unit.id': 'run-1' } },
  metrics: { 'streams.destination.duration': { scale: 10 } },
};
const METRIC_TEMPLATES = { 'streams.destination.duration': 'exponential_histogram' };

describe('loadCorpus', () => {
  it('bulk-creates every document with the dynamic templates of its metrics', async () => {
    const bulk = jest.fn().mockResolvedValue({ errors: false, items: [] });

    await loadCorpus({
      esClient: { bulk, deleteByQuery: jest.fn() },
      documents: [DOCUMENT],
      metricTemplates: METRIC_TEMPLATES,
    });

    expect(bulk).toHaveBeenCalledWith({
      index: 'metrics-streams.otel-default',
      operations: [
        {
          create: {
            dynamic_templates: { 'metrics.streams.destination.duration': 'exponential_histogram' },
          },
        },
        DOCUMENT,
      ],
      refresh: 'wait_for',
    });
  });

  it('does not call Elasticsearch for an empty corpus', async () => {
    const bulk = jest.fn();

    await loadCorpus({
      esClient: { bulk, deleteByQuery: jest.fn() },
      documents: [],
      metricTemplates: METRIC_TEMPLATES,
    });

    expect(bulk).not.toHaveBeenCalled();
  });

  it('names the first rejected document reason', async () => {
    const bulk = jest.fn().mockResolvedValue({
      errors: true,
      items: [
        { create: { status: 201 } },
        { create: { error: { type: 'illegal_argument_exception', reason: 'time is too old' } } },
      ],
    });

    await expect(
      loadCorpus({
        esClient: { bulk, deleteByQuery: jest.fn() },
        documents: [DOCUMENT, DOCUMENT],
        metricTemplates: METRIC_TEMPLATES,
      })
    ).rejects.toThrow('illegal_argument_exception: time is too old');
  });
});

describe('deleteCorpus', () => {
  it('deletes by unit id and swallows a failure', async () => {
    const deleteByQuery = jest.fn().mockRejectedValue(new Error('index_not_found'));

    await expect(
      deleteCorpus({ esClient: { bulk: jest.fn(), deleteByQuery }, unitId: 'run-1' })
    ).resolves.toBeUndefined();
    expect(deleteByQuery).toHaveBeenCalledWith(
      expect.objectContaining({ query: { term: { 'resource.attributes.unit.id': 'run-1' } } })
    );
  });
});
