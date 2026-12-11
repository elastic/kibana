/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CombinedJob } from '@kbn/ml-common-types/anomaly_detection_jobs/combined_job';
import type { DatafeedValidationResponse } from '@kbn/ml-common-types/job_validation';
import type { MlClient } from '../../lib/ml_client';
import type { JobValidationMessage } from '../../../common/constants/messages';
import { isEsqlDatafeed } from '../../../common/util/esql_metric_query';

export async function validateDatafeedPreviewWithMessages(
  mlClient: MlClient,
  job: CombinedJob,
  start: number | undefined,
  end: number | undefined
): Promise<JobValidationMessage[]> {
  const { valid, documentsFound } = await validateDatafeedPreview(mlClient, job, start, end);
  if (valid) {
    return documentsFound ? [] : [{ id: 'datafeed_preview_no_documents' }];
  }
  return [{ id: 'datafeed_preview_failed' }];
}

export async function validateDatafeedPreview(
  mlClient: MlClient,
  job: CombinedJob,
  start: number | undefined,
  end: number | undefined
): Promise<DatafeedValidationResponse> {
  const { datafeed_config: datafeed, ...tempJob } = job;
  try {
    const body = (await mlClient.previewDatafeed(
      {
        job_config: tempJob,
        datafeed_config: getPreviewDatafeedConfig(datafeed),
        start,
        end,
      },
      { maxRetries: 0 }
      // previewDatafeed response type is incorrect
    )) as unknown as { body: unknown[] };

    return {
      valid: true,
      documentsFound: Array.isArray(body) && body.length > 0,
    };
  } catch (error) {
    return {
      valid: false,
      documentsFound: false,
      error: error.body ?? error,
    };
  }
}

/**
 * ES|QL datafeeds read their indices from the query and must not set indices. The validation
 * request includes the query's source indices for the other checks, so they are removed here.
 */
const getPreviewDatafeedConfig = (
  datafeed: CombinedJob['datafeed_config']
): Partial<CombinedJob['datafeed_config']> => {
  if (!isEsqlDatafeed(datafeed)) {
    return datafeed;
  }
  const { indices, ...esqlDatafeed } = datafeed;
  return esqlDatafeed;
};
