/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CombinedJob } from '@kbn/ml-common-types/anomaly_detection_jobs/combined_job';
import type { MlClient } from '../../lib/ml_client';
import { validateDatafeedPreview } from './validate_datafeed_preview';

const createJob = (datafeedConfig: Partial<CombinedJob['datafeed_config']>): CombinedJob =>
  ({
    job_id: 'test-job',
    analysis_config: { bucket_span: '1h', detectors: [{ function: 'count' }] },
    data_description: { time_field: '@timestamp' },
    datafeed_config: { datafeed_id: 'datafeed-test-job', job_id: 'test-job', ...datafeedConfig },
  }) as unknown as CombinedJob;

describe('validateDatafeedPreview', () => {
  const previewDatafeed = jest.fn();
  const mlClient = { previewDatafeed } as unknown as MlClient;

  beforeEach(() => {
    previewDatafeed.mockReset();
    previewDatafeed.mockResolvedValue([{}]);
  });

  it('sends the indices for a DSL datafeed', async () => {
    const job = createJob({ indices: ['logs'], query: { match_all: {} } });

    const result = await validateDatafeedPreview(mlClient, job, 0, 1);

    expect(result).toEqual({ valid: true, documentsFound: true });
    expect(previewDatafeed.mock.calls[0][0].datafeed_config.indices).toEqual(['logs']);
  });

  it('removes the indices for an ES|QL datafeed', async () => {
    const job = createJob({ indices: ['logs'], esql_query: 'FROM logs | STATS c = COUNT(*)' });

    await validateDatafeedPreview(mlClient, job, 0, 1);

    const { datafeed_config: datafeedConfig } = previewDatafeed.mock.calls[0][0];
    expect(datafeedConfig).not.toHaveProperty('indices');
    expect(datafeedConfig.esql_query).toBe('FROM logs | STATS c = COUNT(*)');
    expect(job.datafeed_config.indices).toEqual(['logs']);
  });
});
