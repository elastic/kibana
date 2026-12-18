/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MetricsDocument } from './rebase_recorded_metrics';
import { deleteRecordedMetrics, loadRecordedMetrics } from './load_recorded_metrics';

const DOCUMENT: MetricsDocument = {
  '@timestamp': '2026-12-18T15:20:28.649Z',
  resource: { attributes: { 'unit.id': 'run-1' } },
  metrics: { 'streams.destination.duration': { scale: 10 } },
};
const METRIC_TEMPLATES = { 'streams.destination.duration': 'exponential_histogram' };

describe('loadRecordedMetrics', () => {
  it('bulk-creates every document with the dynamic templates of its metrics', async () => {
    const bulk = jest.fn().mockResolvedValue({ errors: false, items: [] });

    await loadRecordedMetrics({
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

  it('does not call Elasticsearch without documents', async () => {
    const bulk = jest.fn();

    await loadRecordedMetrics({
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
      loadRecordedMetrics({
        esClient: { bulk, deleteByQuery: jest.fn() },
        documents: [DOCUMENT, DOCUMENT],
        metricTemplates: METRIC_TEMPLATES,
      })
    ).rejects.toThrow('illegal_argument_exception: time is too old');
  });
});

describe('deleteRecordedMetrics', () => {
  it('deletes by unit id and swallows a failure', async () => {
    const deleteByQuery = jest.fn().mockRejectedValue(new Error('index_not_found'));

    await expect(
      deleteRecordedMetrics({ esClient: { bulk: jest.fn(), deleteByQuery }, unitId: 'run-1' })
    ).resolves.toBeUndefined();
    expect(deleteByQuery).toHaveBeenCalledWith(
      expect.objectContaining({ query: { term: { 'resource.attributes.unit.id': 'run-1' } } })
    );
  });
});
