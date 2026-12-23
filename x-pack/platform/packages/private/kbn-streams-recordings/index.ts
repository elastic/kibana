/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export {
  SEALED_PLACEHOLDER,
  findExchange,
  findSealedValues,
  getRequestKey,
  normalizeRequestBody,
  redactRecording,
  redactSealedValues,
  toPathTemplate,
} from './src/distributor/recording';
export type {
  DistributorRecording,
  ExchangeLookup,
  RecordedExchange,
} from './src/distributor/recording';
export { RECORDINGS_DIR, loadDistributorRecording } from './src/distributor/load_recording';
export {
  DISTRIBUTOR_MOCK_PORT,
  startDistributorMock,
  stopDistributorMock,
} from './src/distributor/distributor_mock';

export {
  UNIT_METRICS_STREAM,
  deleteRecordedMetrics,
  loadRecordedMetrics,
} from './src/metrics/load_recorded_metrics';
export type { MetricsEsClient } from './src/metrics/load_recorded_metrics';
export { parseArchiveDocuments, readArchiveDocuments } from './src/metrics/read_archive';
export type { MetricsDocument } from './src/metrics/rebase_recorded_metrics';
export { collectSeriesChecks, flattenStats, shiftSeriesStarts } from './src/metrics/stats_paths';
export type { SeriesCheck } from './src/metrics/stats_paths';

export { loadRecordingFiles } from './src/recordings';
export type { RecordingFiles } from './src/recordings';
export { replayRecordedMetrics } from './src/replay_metrics';
export type { ReplayedMetrics } from './src/replay_metrics';
export { componentsWithAllIncludes } from './src/stats_requests';
export { credentialNamesOf, dummySecretsFor } from './src/unit_secrets';
