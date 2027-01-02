/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MlClient } from '../../lib/ml_client';
import type { JobForIndices } from '../../../common/types/jobs_for_indices';

/**
 * Whether a datafeed reads the indices: its indices include them, as one index pattern,
 * or together they make them up, in the same order.
 */
export const datafeedReadsIndices = (
  datafeedIndices: string | string[],
  indices: string[]
): boolean => {
  const datafeedList = Array.isArray(datafeedIndices) ? datafeedIndices : [datafeedIndices];
  const indexPattern = indices.join(',');
  return datafeedList.includes(indexPattern) || datafeedList.join(',') === indexPattern;
};

/** The anomaly detection jobs, in the current space, whose datafeed reads the indices. */
export const jobsForIndices = async (
  mlClient: MlClient,
  indices: string[]
): Promise<JobForIndices[]> => {
  // Only the configs are loaded, without stats. Loading them all, rather than the matching ones
  // by id, means a job deleted in between is left out rather than failing the request.
  const [{ datafeeds }, { jobs }] = await Promise.all([
    mlClient.getDatafeeds(),
    mlClient.getJobs(),
  ]);

  const descriptions = new Map(jobs.map(({ job_id: jobId, description }) => [jobId, description]));

  return datafeeds
    .filter(({ indices: datafeedIndices }) => datafeedReadsIndices(datafeedIndices, indices))
    .filter(({ job_id: jobId }) => descriptions.has(jobId))
    .map(({ job_id: jobId, indices: datafeedIndices }) => ({
      jobId,
      description: descriptions.get(jobId) ?? '',
      datafeedIndices: Array.isArray(datafeedIndices) ? datafeedIndices : [datafeedIndices],
    }));
};
