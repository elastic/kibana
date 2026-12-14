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
import type { AuthHeaders } from './auth';

export const DEFAULT_GENEVE_CHART =
  'oci://us-central1-docker.pkg.dev/sec-eng-prod/geneve/obvious-tool-geneve:0.6.0-alpha';

export const OBC_LABEL_KEYS = ['division', 'org', 'team', 'project'] as const;
export type ObcLabels = Record<(typeof OBC_LABEL_KEYS)[number], string>;

const OBC_LABEL_VALUE = /^[a-z0-9]([a-z0-9_-]{0,61}[a-z0-9])?$/;
const FINISH_WITHIN = /^(never|(\d+(\.\d+)?(ns|us|µs|ms|s|m|h|d))+)$/;

/** Parses `division=…,org=…,team=…,project=…`; obc refuses executions without all four. */
export const parseObcLabels = (value: string): ObcLabels => {
  const entries = new Map(
    value.split(',').map((pair) => {
      const [key = '', label = ''] = pair.split('=').map((part) => part.trim());
      return [key, label] as const;
    })
  );
  const labels = Object.fromEntries(
    OBC_LABEL_KEYS.map((key) => {
      const label = entries.get(key) ?? '';
      if (!OBC_LABEL_VALUE.test(label)) {
        throw new Error(
          `obc label "${key}" must be 1-63 lowercase letters, digits, hyphens or underscores, got "${label}"`
        );
      }
      return [key, label];
    })
  );
  return labels as ObcLabels;
};

/** obc takes a Go duration string, which also allows days, or `never`. */
export const assertFinishWithin = (value: string): void => {
  if (!FINISH_WITHIN.test(value)) {
    throw new Error(
      `finish within must be a duration like 45m, 24h or 2d, or never; got "${value}"`
    );
  }
};

/** Geneve's `triggers_per_second` input is typed as integer; fractional rates are rejected. */
export const assertTriggersPerSecond = (value: number): void => {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(
      `triggers per second must be an integer >= 1 (Geneve rejects fractions); got ${value}`
    );
  }
};

export interface GeneveSpecOptions {
  chart: string;
  labels: ObcLabels;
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
  labels,
  triggersPerSecond,
  esUrl,
  kibanaUrl,
  apiKeySecret,
  finishWithin,
}: GeneveSpecOptions): string =>
  stringify({
    chart,
    action: 'alerts',
    labels,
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
  auth,
  runId,
}: {
  esUrl: string;
  auth: AuthHeaders;
  runId: string;
}): Promise<string> => {
  const response = await fetch(`${esUrl.replace(/\/$/, '')}/_security/api_key`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: `geneve-${runId}`, metadata: { alertzero_perf_run: runId } }),
  });
  if (!response.ok) {
    throw new Error(`Creating the Geneve API key failed with ${response.status}`);
  }
  const { encoded } = (await response.json()) as { encoded: string };
  return encoded;
};

/** Starts the Geneve execution and returns its obc execution id. */
export const startGeneve = async ({
  remote,
  specPath,
  spec,
  log,
}: {
  remote: string;
  specPath: string;
  spec: string;
  log: ToolingLog;
}): Promise<string> => {
  await mkdir(dirname(specPath), { recursive: true });
  await writeFile(specPath, spec);
  log.info(`Starting Geneve with ${specPath}`);
  const { stdout } = await execa('obc', ['-r', remote, 'execute', '-f', specPath, '-o', 'json']);
  const { execution_id: executionId } = JSON.parse(stdout) as { execution_id?: string };
  if (!executionId) throw new Error(`obc execute returned no execution id: ${stdout}`);
  log.info(`Geneve execution ${executionId} started`);
  return executionId;
};

/**
 * Cancelling returns at once; obc tears the execution down in the background. obc rejects
 * cancelling an execution that already ended, which includes one that reached its
 * `finish_within` deadline (reported as failed with reason `timeout`).
 */
export const cancelGeneve = async ({
  remote,
  executionId,
  log,
}: {
  remote: string;
  executionId: string;
  log: ToolingLog;
}): Promise<void> => {
  const { stdout } = await execa('obc', ['-r', remote, 'status', executionId, '-o', 'json']);
  const {
    state,
    finished_at: finishedAt,
    failure_reason: failureReason,
  } = JSON.parse(stdout) as { state?: string; finished_at?: string; failure_reason?: string };
  if (finishedAt) {
    const outcome = failureReason ? `${state}, ${failureReason}` : state;
    log.info(`Geneve execution ${executionId} already ended at ${finishedAt} (${outcome})`);
    return;
  }
  await execa('obc', ['-r', remote, 'cancel', executionId, '--yes']);
  log.info(`Cancelled Geneve execution ${executionId}`);
};
