/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ResultsStore } from './collect/collect';
import type { RunManifest } from './manifest';

/** Secrets and endpoints come from the environment so the same commands run locally and in CI. */
export const ENV = {
  cloudApiUrl: 'ALERTZERO_PERF_CLOUD_API_URL',
  cloudApiKey: 'ALERTZERO_PERF_CLOUD_API_KEY',
  mockLlmUrl: 'ALERTZERO_PERF_MOCK_LLM_URL',
  mockLlmApiKey: 'ALERTZERO_PERF_MOCK_LLM_API_KEY',
  mockLlmImage: 'ALERTZERO_PERF_MOCK_LLM_IMAGE',
  mockLlmSecret: 'ALERTZERO_PERF_MOCK_LLM_SECRET',
  mockLlmServiceAccount: 'ALERTZERO_PERF_MOCK_LLM_SERVICE_ACCOUNT',
  geneveSecret: 'ALERTZERO_PERF_GENEVE_SECRET',
  obcRemote: 'ALERTZERO_PERF_OBC_REMOTE',
  obcLabels: 'ALERTZERO_PERF_OBC_LABELS',
  gcpProject: 'ALERTZERO_PERF_GCP_PROJECT',
  resultsUrl: 'ALERTZERO_PERF_RESULTS_ES_URL',
  resultsApiKey: 'ALERTZERO_PERF_RESULTS_API_KEY',
  resultsIndex: 'ALERTZERO_PERF_RESULTS_INDEX',
  targetUsername: 'ALERTZERO_PERF_TARGET_USERNAME',
  targetPassword: 'ALERTZERO_PERF_TARGET_PASSWORD',
  targetApiKey: 'ALERTZERO_PERF_TARGET_API_KEY',
} as const;

type EnvName = (typeof ENV)[keyof typeof ENV];

export const DEFAULTS = {
  cloudApiUrl: 'https://console.qa.cld.elstc.co',
  region: 'gcp-us-central1',
  gcpProject: 'sec-eng-prod',
  obcRemote: 'obc',
  obcLabels: 'division=engineering,org=security,team=alertzero-common-layer,project=alertzero-perf',
  resultsIndex: 'alertzero-perf-results',
  stateDir: 'target/alertzero_perf',
  triggersPerSecond: 1,
  finishWithin: '24h',
  mockLlmRegion: 'us-central1',
  mockLlmSecret: 'alertzero-perf-mock-llm-api-key',
  mockLatencyP50Ms: 2000,
  mockLatencyP95Ms: 8000,
} as const;

/** The mock's runtime service account, which has no project roles, lives next to its secret. */
export const getDefaultMockLlmServiceAccount = (gcpProject: string): string =>
  `alertzero-mock-llm@${gcpProject}.iam.gserviceaccount.com`;

export const optionalEnv = (
  name: EnvName,
  env: NodeJS.ProcessEnv = process.env
): string | undefined => {
  const value = env[name]?.trim();
  return value ? value : undefined;
};

export const requireEnv = (name: EnvName, env: NodeJS.ProcessEnv = process.env): string => {
  const value = optionalEnv(name, env);
  if (!value) throw new Error(`${name} must be set`);
  return value;
};

type ExistingTarget = Extract<RunManifest['project'], { kind: 'existing' }>;

/** Reads the `--kibana-url` and `--es-url` pair that points `up` at a stack it did not create. */
export const readExistingTarget = (
  kibanaUrl: string | undefined,
  esUrl: string | undefined
): ExistingTarget | undefined => {
  if (!kibanaUrl && !esUrl) return undefined;
  if (!kibanaUrl || !esUrl) throw new Error('--kibana-url and --es-url must be set together');
  for (const url of [kibanaUrl, esUrl]) {
    if (!URL.canParse(url)) throw new Error(`"${url}" is not a URL`);
  }
  return { kind: 'existing', kibanaUrl, esUrl };
};

/** The results store is optional: without it, results are only written to the state dir. */
export const readResultsStore = (
  env: NodeJS.ProcessEnv = process.env
): ResultsStore | undefined => {
  const url = optionalEnv(ENV.resultsUrl, env);
  if (!url) return undefined;
  return {
    url,
    apiKey: requireEnv(ENV.resultsApiKey, env),
    index: optionalEnv(ENV.resultsIndex, env) ?? DEFAULTS.resultsIndex,
  };
};
