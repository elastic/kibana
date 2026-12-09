/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** An anomaly detection job whose datafeed reads the indices which were asked for. */
export interface JobForIndices {
  jobId: string;
  description: string;
  /** The indices the job's datafeed reads */
  datafeedIndices: string[];
}

export interface JobsForIndicesResponse {
  jobs: JobForIndices[];
}
