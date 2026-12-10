/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolingLog } from '@kbn/tooling-log';

export interface CloudProject {
  id: string;
  name: string;
  region: string;
  kibanaUrl: string;
  esUrl: string;
}

export interface ProjectCredentials {
  username: string;
  password: string;
}

export interface CloudProjectsClientOptions {
  apiUrl: string;
  apiKey: string;
  log: ToolingLog;
  pollIntervalMs?: number;
  timeoutMs?: number;
}

interface CreateProjectResponse {
  id: string;
  name: string;
  region_id: string;
  endpoints: { elasticsearch: string; kibana: string };
}

const DEFAULT_POLL_INTERVAL_MS = 15_000;
const DEFAULT_TIMEOUT_MS = 30 * 60_000;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Creates, waits for and deletes serverless Security projects through the Elastic Cloud API. */
export class CloudProjectsClient {
  private readonly apiUrl: string;
  private readonly apiKey: string;
  private readonly log: ToolingLog;
  private readonly pollIntervalMs: number;
  private readonly timeoutMs: number;

  constructor({ apiUrl, apiKey, log, pollIntervalMs, timeoutMs }: CloudProjectsClientOptions) {
    this.apiUrl = apiUrl.replace(/\/$/, '');
    this.apiKey = apiKey;
    this.log = log;
    this.pollIntervalMs = pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.timeoutMs = timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async create({
    name,
    region,
    kibanaImage,
  }: {
    name: string;
    region: string;
    kibanaImage?: string;
  }): Promise<CloudProject> {
    const body = {
      name,
      region_id: region,
      ...(kibanaImage ? { overrides: { kibana: { docker_image: kibanaImage } } } : {}),
    };
    const data = await this.request<CreateProjectResponse>('POST', '', body);
    this.log.info(`Created project ${data.name} (${data.id}) in ${data.region_id}`);
    return {
      id: data.id,
      name: data.name,
      region: data.region_id,
      kibanaUrl: data.endpoints.kibana,
      esUrl: data.endpoints.elasticsearch,
    };
  }

  async waitForInitialized(projectId: string): Promise<void> {
    const deadline = Date.now() + this.timeoutMs;
    let phase: string | undefined;
    while (Date.now() < deadline) {
      ({ phase } = await this.request<{ phase?: string }>('GET', `/${projectId}/status`));
      if (phase === 'initialized') {
        this.log.info(`Project ${projectId} is initialized`);
        return;
      }
      this.log.info(`Project ${projectId} is in phase "${phase ?? 'unknown'}", waiting`);
      await sleep(this.pollIntervalMs);
    }
    throw new Error(
      `Project ${projectId} was not initialized after ${Math.round(this.timeoutMs / 60_000)} min ` +
        `(last phase "${phase ?? 'unknown'}")`
    );
  }

  /** Returns a fresh password for the project's internal admin user; the old one stops working. */
  async resetCredentials(projectId: string): Promise<ProjectCredentials> {
    const { username, password } = await this.request<ProjectCredentials>(
      'POST',
      `/${projectId}/_reset-internal-credentials`,
      {}
    );
    return { username, password };
  }

  async delete(projectId: string): Promise<void> {
    await this.request('DELETE', `/${projectId}`);
    this.log.info(`Deleted project ${projectId}`);
  }

  private async request<T>(method: string, path: string, body?: object): Promise<T> {
    const response = await fetch(`${this.apiUrl}/api/v1/serverless/projects/security${path}`, {
      method,
      headers: {
        Authorization: `ApiKey ${this.apiKey}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) {
      throw new Error(
        `Cloud API ${method} ${path || '/'} failed with ${response.status}: ${await response.text()}`
      );
    }
    const text = await response.text();
    return (text ? JSON.parse(text) : {}) as T;
  }
}

/** Builds a URL with basic-auth credentials, the form `KbnClient` and the ES client accept. */
export const withCredentials = (
  url: string,
  { username, password }: ProjectCredentials
): string => {
  const parsed = new URL(url);
  parsed.username = encodeURIComponent(username);
  parsed.password = encodeURIComponent(password);
  return parsed.toString().replace(/\/$/, '');
};
