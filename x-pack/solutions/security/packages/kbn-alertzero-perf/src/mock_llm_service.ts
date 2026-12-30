/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import execa from 'execa';
import type { ToolingLog } from '@kbn/tooling-log';

const SERVICE_NAME = /^[a-z]([-a-z0-9]{0,47}[a-z0-9])?$/;
const SECRET_VERSION_NAME = /^(projects\/[^/]+\/secrets\/[^/]+)\/versions\/(\d+)$/;

export interface MockLlmLatency {
  p50Ms: number;
  p95Ms: number;
}

export interface MockLlmServiceLocation {
  name: string;
  gcpProject: string;
  region: string;
}

export interface MockLlmDeployOptions extends MockLlmServiceLocation {
  image: string;
  serviceAccount: string;
  apiKeySecretVersion: string;
  labels: Readonly<Record<string, string>>;
  latency: MockLlmLatency;
  /** Fixed seed so mock answers and delays stay comparable across baseline runs. */
  seed?: number;
}

/** Cloud Run service names are DNS labels of at most 49 characters. */
export const getMockLlmServiceName = (runId: string): string => {
  const name = `${runId}-mock-llm`;
  if (!SERVICE_NAME.test(name)) {
    throw new Error(
      `Run id "${runId}" does not make a valid Cloud Run service name ("${name}"): use at most 40 lowercase letters, digits and hyphens`
    );
  }
  return name;
};

/** Cloud Run takes `projects/<p>/secrets/<s>:<version>` rather than the version resource name. */
export const toCloudRunSecretRef = (versionName: string): string => {
  const match = SECRET_VERSION_NAME.exec(versionName);
  if (!match) throw new Error(`"${versionName}" is not a secret version resource name`);
  return `${match[1]}:${match[2]}`;
};

/**
 * One instance caps the cost and keeps the mock's stats and concurrency limit service wide; Node
 * serves thousands of concurrent requests from it because the mock only waits. The service is
 * public because Kibana connectors cannot authenticate to Google, so the API key, required on
 * every route but `/health`, is the access control. Its service account has no project roles.
 */
export const buildDeployArgs = ({
  name,
  gcpProject,
  region,
  image,
  serviceAccount,
  apiKeySecretVersion,
  labels,
  latency,
  seed = 0,
}: MockLlmDeployOptions): string[] => [
  'run',
  'deploy',
  name,
  `--project=${gcpProject}`,
  `--region=${region}`,
  `--image=${image}`,
  `--service-account=${serviceAccount}`,
  '--allow-unauthenticated',
  '--min-instances=0',
  '--max-instances=1',
  '--concurrency=1000',
  '--cpu=1',
  '--memory=512Mi',
  '--timeout=900',
  `--set-secrets=MOCK_LLM_API_KEY=${toCloudRunSecretRef(apiKeySecretVersion)}`,
  `--set-env-vars=MOCK_LLM_LATENCY_P50=${latency.p50Ms},MOCK_LLM_LATENCY_P95=${latency.p95Ms},MOCK_LLM_SEED=${seed}`,
  `--labels=${Object.entries(labels)
    .map(([key, value]) => `${key}=${value}`)
    .join(',')}`,
  '--quiet',
  '--format=value(status.url)',
];

/** Deploys the mock and returns its URL once it answers its health check. */
export const deployMockLlm = async (
  options: MockLlmDeployOptions,
  log: ToolingLog
): Promise<string> => {
  log.info(`Deploying the mock LLM as Cloud Run service ${options.name}`);
  const { stdout } = await execa('gcloud', buildDeployArgs(options));
  const url = stdout.trim();
  if (!URL.canParse(url)) throw new Error(`gcloud returned no service URL: "${url}"`);

  const response = await fetch(new URL('/health', url));
  if (!response.ok) {
    throw new Error(`The mock LLM at ${url} failed its health check with ${response.status}`);
  }
  log.info(`Mock LLM is up at ${url}`);
  return url;
};

/** `up` records the service before deploying it, so a failed deploy leaves one that never existed. */
export const isServiceNotFound = (error: unknown): boolean => {
  if (!(error instanceof Error)) return false;
  const stderr = 'stderr' in error && typeof error.stderr === 'string' ? error.stderr : '';
  return /could not be found|NOT_FOUND/.test(`${error.message}\n${stderr}`);
};

export const deleteMockLlm = async (
  { name, gcpProject, region }: MockLlmServiceLocation,
  log: ToolingLog
): Promise<void> => {
  try {
    await execa('gcloud', [
      'run',
      'services',
      'delete',
      name,
      `--project=${gcpProject}`,
      `--region=${region}`,
      '--quiet',
    ]);
  } catch (error) {
    if (!isServiceNotFound(error)) throw error;
    log.info(`Cloud Run service ${name} does not exist, nothing to delete`);
    return;
  }
  log.info(`Deleted Cloud Run service ${name}`);
};
