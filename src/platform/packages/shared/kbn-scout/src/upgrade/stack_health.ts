/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScoutTestConfig } from '../types';
import { fetchJson, joinUrl } from './stack_http';

export interface StackHealth {
  healthy: boolean;
  /** One line per thing that is not healthy. Empty when healthy. */
  problems: string[];
}

export interface KibanaHealth extends StackHealth {
  /** False when Kibana did not answer at all. */
  reachable: boolean;
  /** The version from the same status response. */
  version?: string;
}

export interface StackHealthCheck extends StackHealth {
  /** The Kibana version from the status response this result is based on, so both are from one moment. */
  kibanaVersion?: string;
}

interface KibanaServiceStatus {
  level: string;
  summary?: string;
}

export interface KibanaStatusInfo {
  overall: KibanaServiceStatus;
  core?: Record<string, KibanaServiceStatus>;
  plugins?: Record<string, KibanaServiceStatus>;
}

interface KibanaStatusResponse {
  status?: Partial<KibanaStatusInfo>;
  version?: { number?: string };
}

interface EsClusterHealthResponse {
  status?: string;
  unassigned_shards?: number;
}

const KIBANA_AVAILABLE = 'available';
// A single node cannot assign replicas, so yellow is the normal state of a test cluster.
const ES_HEALTHY_STATUSES = ['green', 'yellow'];
const ES_HEALTH_WAIT = '30s';

const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const describeService = (name: string, { level, summary }: KibanaServiceStatus): string =>
  `${name} is ${level}${summary ? ` (${summary})` : ''}`;

/** Names every Kibana core service and plugin that is not available. Falls back to the overall status. */
export const getUnhealthyKibanaServices = ({
  overall,
  core,
  plugins,
}: KibanaStatusInfo): string[] => {
  const services = [
    ...Object.entries(core ?? {}).map(
      ([name, status]) => [`Kibana core service '${name}'`, status] as const
    ),
    ...Object.entries(plugins ?? {}).map(
      ([name, status]) => [`Kibana plugin '${name}'`, status] as const
    ),
  ];
  const unhealthy = services
    .filter(([, { level }]) => level !== KIBANA_AVAILABLE)
    .map(([name, status]) => describeService(name, status));

  if (unhealthy.length > 0 || overall.level === KIBANA_AVAILABLE) {
    return unhealthy;
  }
  return [describeService('Kibana', overall)];
};

/** Asks the Kibana status API. Saved object migrations are done once the overall status is available. */
export const readKibanaHealth = async ({ hosts, auth }: ScoutTestConfig): Promise<KibanaHealth> => {
  const url = joinUrl(hosts.kibana, '/api/status');
  try {
    // Kibana answers with 503 and the same body while it is not available.
    const { httpStatus, body } = await fetchJson<KibanaStatusResponse>(url, auth);
    const { status, version } = body;
    const { overall, core, plugins } = status ?? {};
    if (!overall) {
      return {
        reachable: true,
        healthy: false,
        problems: [`Kibana status has no details (HTTP ${httpStatus} from ${url})`],
      };
    }
    const problems = getUnhealthyKibanaServices({ overall, core, plugins });
    return {
      reachable: true,
      healthy: overall.level === KIBANA_AVAILABLE,
      problems,
      version: version?.number,
    };
  } catch (error) {
    return {
      reachable: false,
      healthy: false,
      problems: [`Kibana does not answer on ${url}: ${getErrorMessage(error)}`],
    };
  }
};

/** Asks the cluster health API and gives a red cluster a short time to recover. */
export const readElasticsearchHealth = async ({
  hosts,
  auth,
}: ScoutTestConfig): Promise<StackHealth> => {
  const url = joinUrl(
    hosts.elasticsearch,
    `/_cluster/health?wait_for_status=yellow&timeout=${ES_HEALTH_WAIT}`
  );
  try {
    const { body } = await fetchJson<EsClusterHealthResponse>(url, auth);
    const { status, unassigned_shards: unassignedShards } = body;
    if (status !== undefined && ES_HEALTHY_STATUSES.includes(status)) {
      return { healthy: true, problems: [] };
    }
    return {
      healthy: false,
      problems: [
        `Elasticsearch cluster health is ${status ?? 'unknown'}` +
          (unassignedShards ? ` with ${unassignedShards} unassigned shard(s)` : ''),
      ],
    };
  } catch (error) {
    return {
      healthy: false,
      problems: [`Elasticsearch does not answer on ${url}: ${getErrorMessage(error)}`],
    };
  }
};

export interface WaitForHealthyStackOptions {
  testConfig: ScoutTestConfig;
  timeoutMs: number;
  intervalMs?: number;
}

/** Checks Elasticsearch and Kibana until both are healthy. Returns the last state when the time is up. */
export const waitForHealthyStack = async ({
  testConfig,
  timeoutMs,
  intervalMs = 2000,
}: WaitForHealthyStackOptions): Promise<StackHealthCheck> => {
  const deadline = Date.now() + timeoutMs;

  while (true) {
    const [elasticsearch, kibana] = await Promise.all([
      readElasticsearchHealth(testConfig),
      readKibanaHealth(testConfig),
    ]);
    const health: StackHealthCheck = {
      healthy: elasticsearch.healthy && kibana.healthy,
      problems: [...elasticsearch.problems, ...(kibana.healthy ? [] : kibana.problems)],
      kibanaVersion: kibana.version,
    };
    if (health.healthy || Date.now() >= deadline) {
      return health;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
};
