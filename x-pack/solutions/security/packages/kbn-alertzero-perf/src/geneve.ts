/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mkdir, writeFile } from 'fs/promises';
import { dirname } from 'path';
import execa from 'execa';
import { stringify } from 'yaml';
import type { ToolingLog } from '@kbn/tooling-log';
import type { ProjectCredentials } from './cloud_projects';

export const DEFAULT_GENEVE_CHART =
  'oci://us-central1-docker.pkg.dev/sec-eng-prod/geneve/obvious-tool-geneve:0.6.0-alpha';

export interface GeneveSpecOptions {
  chart: string;
  triggersPerSecond: number;
  esUrl: string;
  kibanaUrl: string;
  apiKeySecret: string;
  finishWithin: string;
}

/** Elastic Cloud endpoints come without a port; Geneve expects it spelled out. */
const withPort = (url: string): string => {
  const { protocol, hostname, port, pathname } = new URL(url);
  const explicitPort = port || (protocol === 'https:' ? '443' : '80');
  return `${protocol}//${hostname}:${explicitPort}${pathname.replace(/\/$/, '')}`;
};

/** The obvious-controller spec that starts Geneve against a project, in the format `obc` reads. */
export const renderGeneveSpec = ({
  chart,
  triggersPerSecond,
  esUrl,
  kibanaUrl,
  apiKeySecret,
  finishWithin,
}: GeneveSpecOptions): string =>
  stringify({
    chart,
    action: 'alerts',
    inputs: {
      triggers_per_second: triggersPerSecond,
      target_es_url: withPort(esUrl),
      target_kibana_url: withPort(kibanaUrl),
      target_api_key: apiKeySecret,
    },
    finish_within: finishWithin,
  });

/** Creates the Elasticsearch API key Geneve writes source events with. */
export const createGeneveApiKey = async ({
  esUrl,
  credentials,
  runId,
}: {
  esUrl: string;
  credentials: ProjectCredentials;
  runId: string;
}): Promise<string> => {
  const response = await fetch(`${esUrl.replace(/\/$/, '')}/_security/api_key`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(
        `${credentials.username}:${credentials.password}`
      ).toString('base64')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ name: `geneve-${runId}`, metadata: { alertzero_perf_run: runId } }),
  });
  if (!response.ok) {
    throw new Error(`Creating the Geneve API key failed with ${response.status}`);
  }
  const { encoded } = (await response.json()) as { encoded: string };
  return encoded;
};

/**
 * Adds the API key as a new version of a Secret Manager secret that Geneve is already allowed to
 * read, and returns the secret's full resource name. Granting that access is a one-time manual
 * step, so one secret serves one run at a time.
 */
export const storeGeneveApiKey = async ({
  apiKey,
  secret,
  gcpProject,
}: {
  apiKey: string;
  secret: string;
  gcpProject: string;
}): Promise<string> => {
  await execa(
    'gcloud',
    ['secrets', 'versions', 'add', secret, `--project=${gcpProject}`, '--data-file=-'],
    { input: apiKey }
  );
  const { stdout } = await execa('gcloud', [
    'secrets',
    'describe',
    secret,
    `--project=${gcpProject}`,
    '--format=value(name)',
  ]);
  return stdout.trim();
};

export const startGeneve = async ({
  specPath,
  spec,
  log,
}: {
  specPath: string;
  spec: string;
  log: ToolingLog;
}): Promise<void> => {
  await mkdir(dirname(specPath), { recursive: true });
  await writeFile(specPath, spec);
  log.info(`Starting Geneve with ${specPath}`);
  await execa('obc', ['execute', '-f', specPath], { stdio: 'inherit' });
};
