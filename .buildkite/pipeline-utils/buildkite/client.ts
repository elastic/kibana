/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosInstance } from 'axios';
import axios from 'axios';
import type { ExecSyncOptions } from 'child_process';
import { execFileSync, execSync } from 'child_process';

import { stringify } from 'yaml';

import { parseLinkHeader } from './parse_link_header.ts';
import type { Artifact } from './types/artifact.ts';
import type { Build, BuildStatus } from './types/build.ts';
import type { Job, JobState } from './types/job.ts';

type ExecType =
  | ((command: string, execOpts: ExecSyncOptions) => Buffer | null)
  | ((command: string, execOpts: ExecSyncOptions) => string | null);

export interface BuildkiteClientConfig {
  baseUrl?: string;
  token?: string;
  exec?: ExecType;
  timeoutMs?: number;
}

export type BuildkiteStep =
  | BuildkiteGroupStep
  | BuildkiteCommandStep
  | BuildkiteInputStep
  | BuildkiteTriggerStep
  | BuildkiteWaitStep;

export interface BuildkiteAgentQueue {
  queue: string;
}

export interface BuildkiteAgentTargetingRule {
  provider?: string;
  image?: string;
  imageProject?: string;
  machineType?: string;
  minCpuPlatform?: string;
  preemptible?: boolean;
  diskSizeGb?: number;
}

export type BuildkiteSignalReason =
  | 'none'
  | 'agent_stop'
  | 'agent_refused'
  | 'cancel'
  | 'process_run_error'
  | 'signature_rejected'
  | '*';

export interface BuildkiteAutomaticRetryRule {
  exit_status?: string | number;
  signal_reason?: BuildkiteSignalReason;
  limit: number;
}

export interface BuildkiteRetry {
  automatic: BuildkiteAutomaticRetryRule[];
}

// Retry on spot preemption / lost agent, never on timeouts
export const retryOnPreemption = (limit: number): BuildkiteRetry => ({
  automatic: [
    { signal_reason: 'agent_stop', limit },
    { exit_status: '-1', signal_reason: 'none', limit },
  ],
});

export interface BuildkiteGroupStep {
  group: string;
  steps: BuildkiteStep[];
  key?: string;
  depends_on?: string | string[];
  retry?: BuildkiteRetry;
  env?: { [key: string]: string | number };
}

export interface BuildkiteCommandStep {
  command: string;
  label: string;
  parallelism?: number;
  concurrency?: number;
  concurrency_group?: string;
  concurrency_method?: 'eager' | 'ordered';
  agents: BuildkiteAgentQueue | BuildkiteAgentTargetingRule;
  timeout_in_minutes?: number;
  key?: string;
  depends_on?: string | string[];
  retry?: BuildkiteRetry;
  env?: { [key: string]: string | number };
}

interface BuildkiteInputTextField {
  text: string;
  key: string;
  hint?: string;
  required?: boolean;
  default?: string;
}

interface BuildkiteInputSelectField {
  select: string;
  key: string;
  hint?: string;
  required?: boolean;
  default?: string;
  multiple?: boolean;
  options: Array<{
    label: string;
    value: string;
  }>;
}

export interface BuildkiteInputStep {
  input: string;
  prompt?: string;
  fields: Array<BuildkiteInputTextField | BuildkiteInputSelectField>;
  if?: string;
  allow_dependency_failure?: boolean;
  branches?: string;
  parallelism?: number;
  agents?: {
    queue: string;
  };
  timeout_in_minutes?: number;
  key?: string;
  depends_on?: string | string[];
  retry?: BuildkiteRetry;
  env?: { [key: string]: string | number };
}

export interface BuildkiteTriggerStep {
  trigger: string;
  label?: string;
  build?: {
    message?: string; // The message for the build. Supports emoji.
    commit?: string; // The commit hash for the build.
    branch?: string; // The branch for the build.
    meta_data?: string; // A map of meta-data for the build.
    env?: Record<string, string>; // A map of environment variables for the build.
  };
  async?: boolean;
  branches?: string;
  if?: string;
  allow_dependency_failure?: boolean;
  soft_fail?: boolean;
  depends_on?: string | string[];
  skip?: string;
}

export interface BuildkiteTriggerBuildParams {
  commit: string;
  branch: string;
  env?: Record<string, string>;
  author?: {
    name: string;
    email: string;
  };
  ignore_pipeline_branch_filters?: boolean;
  message?: string;
  meta_data?: Record<string, string>;
  pull_request_base_branch?: string;
  pull_request_id?: string | number;
  pull_request_repository?: string;
}

export interface BuildkiteWaitStep {
  wait: string | null;
  key?: string;
  depends_on?: string | string[];
  if?: string;
  allow_dependency_failure?: boolean;
  continue_on_failure?: boolean;
  branches?: string;
}

export class BuildkiteClient {
  http: AxiosInstance;
  exec: ExecType;
  baseUrl: string;

  constructor(config: BuildkiteClientConfig = {}) {
    const BUILDKITE_TOKEN = config.token ?? process.env.BUILDKITE_TOKEN;

    this.baseUrl = config.baseUrl ?? process.env.BUILDKITE_BASE_URL ?? 'https://api.buildkite.com';

    // const BUILDKITE_AGENT_BASE_URL =
    //   process.env.BUILDKITE_AGENT_BASE_URL || 'https://agent.buildkite.com/v3';
    // const BUILDKITE_AGENT_TOKEN = process.env.BUILDKITE_AGENT_TOKEN;

    this.http = axios.create({
      baseURL: this.baseUrl,
      headers: {
        Authorization: `Bearer ${BUILDKITE_TOKEN}`,
      },
      allowAbsoluteUrls: false,
      timeout: config.timeoutMs,
    });

    this.exec = config.exec ?? execSync;

    // this.agentHttp = axios.create({
    //   baseURL: BUILDKITE_AGENT_BASE_URL,
    //   headers: {
    //     Authorization: `Token ${BUILDKITE_AGENT_TOKEN}`,
    //   },
    // });
  }

  getBuild = async (
    pipelineSlug: string,
    buildNumber: string | number,
    includeRetriedJobs = false
  ): Promise<Build> => {
    // TODO properly assemble URL
    const link = `v2/organizations/elastic/pipelines/${pipelineSlug}/builds/${buildNumber}?include_retried_jobs=${includeRetriedJobs.toString()}`;
    const resp = await this.http.get(link);
    return resp.data as Build;
  };

  getBuildsAfterDate = async (
    pipelineSlug: string,
    date: string,
    numberOfBuilds: number
  ): Promise<Build[]> => {
    const response = await this.http.get(
      `v2/organizations/elastic/pipelines/${pipelineSlug}/builds?created_from=${date}&per_page=${numberOfBuilds}`
    );
    return response.data as Build[];
  };

  getBuildForCommit = async (pipelineSlug: string, commit: string): Promise<Build | null> => {
    if (commit.length !== 40) {
      throw new Error(`Invalid commit hash: ${commit}, this endpoint works with full SHAs only`);
    }

    const response = await this.http.get(
      `v2/organizations/elastic/pipelines/${pipelineSlug}/builds?commit=${commit}`
    );
    const builds = response.data as Build[];
    if (builds.length === 0) {
      return null;
    }
    return builds[0];
  };

  getFinishedBuildsForBranch = async (
    pipelineSlug: string,
    branch: string,
    numberOfBuilds: number,
    { excludeJobs = false }: { excludeJobs?: boolean } = {}
  ): Promise<Build[]> => {
    const params = new URLSearchParams({ branch, per_page: String(numberOfBuilds) });
    if (excludeJobs) {
      params.append('exclude_jobs', 'true');
    }
    params.append('state[]', 'passed');
    params.append('state[]', 'failed');
    params.append('state[]', 'canceled');
    const response = await this.http.get(
      `v2/organizations/elastic/pipelines/${encodeURIComponent(
        pipelineSlug
      )}/builds?${params.toString()}`
    );
    return response.data as Build[];
  };

  getInProgressBuilds = async (pipelineSlug: string): Promise<Build[]> => {
    const params = new URLSearchParams({ per_page: '100', exclude_jobs: 'true' });
    params.append('state[]', 'scheduled');
    params.append('state[]', 'running');
    params.append('state[]', 'failing');
    const response = await this.http.get(
      `v2/organizations/elastic/pipelines/${encodeURIComponent(
        pipelineSlug
      )}/builds?${params.toString()}`
    );
    return response.data as Build[];
  };

  getCurrentBuild = (includeRetriedJobs = false) => {
    if (!process.env.BUILDKITE_PIPELINE_SLUG || !process.env.BUILDKITE_BUILD_NUMBER) {
      throw new Error(
        'BUILDKITE_PIPELINE_SLUG and BUILDKITE_BUILD_NUMBER must be set to get current build'
      );
    }

    return this.getBuild(
      process.env.BUILDKITE_PIPELINE_SLUG,
      process.env.BUILDKITE_BUILD_NUMBER,
      includeRetriedJobs
    );
  };

  getJobStatus = (build: Build, job: Job): { success: boolean; state: JobState } => {
    if (job.retried) {
      const retriedJob = build.jobs.find((j) => j.id === job.retried_in_job_id);
      if (!retriedJob) {
        throw Error(`Couldn't find retried job ID ${job.retried_in_job_id} for job ${job.id}`);
      }

      return this.getJobStatus(build, retriedJob);
    }

    let success: boolean;

    // "Manual" steps are for input, when they are skipped, they have state: broken in the API
    // So let's always mark them as successful, they can't really fail
    // `broken` used to be in this list, but has been removed, it's essentially another type of skip status
    // https://buildkite.com/docs/pipelines/defining-steps#job-states - See "Differentiating between broken, skipped and canceled states:"
    success =
      job.type === 'manual' ||
      ![
        'failed',
        'timed_out',
        'timing_out',
        'waiting_failed',
        'unblocked_failed',
        'blocked_failed',
      ].includes(job.state);

    if (job.soft_failed) {
      success = true;
    }

    return {
      success,
      state: job.state,
    };
  };

  getBuildStatus = (build: Build): BuildStatus => {
    let hasRetries = false;
    let hasNonPreemptionRetries = false;
    let success = build.state !== 'failed';

    for (const job of build.jobs) {
      if (job.retried) {
        hasRetries = true;
        const isPreemptionFailure =
          job.state === 'failed' &&
          job.agent_query_rules?.includes('preemptible=true') &&
          job.exit_status === -1;

        if (!isPreemptionFailure) {
          hasNonPreemptionRetries = true;
        }
      }

      const state = this.getJobStatus(build, job);
      success = success && state.success;
    }

    return {
      state: build.state,
      success,
      hasRetries,
      hasNonPreemptionRetries,
    };
  };

  getCurrentBuildStatus = async (includeRetriedJobs = false) => {
    return this.getBuildStatus(await this.getCurrentBuild(includeRetriedJobs));
  };

  // https://buildkite.com/docs/apis/rest-api/jobs#get-a-jobs-log-output
  getJobLog = async (
    pipelineSlug: string,
    buildNumber: string | number,
    jobId: string,
    limits: { maxBytes?: number; timeoutMs?: number } = {}
  ): Promise<string> => {
    const resp = await this.http.get(
      `v2/organizations/elastic/pipelines/${pipelineSlug}/builds/${buildNumber}/jobs/${encodeURIComponent(
        jobId
      )}/log`,
      {
        headers: { Accept: 'text/plain' },
        responseType: 'text',
        maxContentLength: limits.maxBytes ?? -1,
        timeout: limits.timeoutMs ?? 0,
      }
    );
    return resp.data as string;
  };

  getArtifacts = async (
    pipelineSlug: string,
    buildNumber: string | number,
    signal?: AbortSignal
  ): Promise<Artifact[]> => {
    let link = `v2/organizations/elastic/pipelines/${pipelineSlug}/builds/${buildNumber}/artifacts?per_page=100`;
    const artifacts = [];

    // Don't get stuck in an infinite loop or follow more than 50 pages
    for (let i = 0; i < 50; i++) {
      if (!link) {
        break;
      }

      const resp = await this.http.get(link, { signal });
      link = '';

      artifacts.push(resp.data);

      if (resp.headers.link) {
        const result = parseLinkHeader(resp.headers.link as string, this.baseUrl);
        if (result?.next) {
          link = result.next;
        }
      }
    }

    return artifacts.flat();
  };

  /** Artifacts uploaded by one job; a single page, so keep it to jobs with few artifacts. */
  getJobArtifacts = async (
    pipelineSlug: string,
    buildNumber: string | number,
    jobId: string
  ): Promise<Artifact[]> => {
    const resp = await this.http.get<Artifact[]>(
      `v2/organizations/elastic/pipelines/${pipelineSlug}/builds/${buildNumber}/jobs/${encodeURIComponent(
        jobId
      )}/artifacts?per_page=100`
    );
    return resp.data;
  };

  getArtifactsForCurrentBuild = (): Promise<Artifact[]> => {
    if (!process.env.BUILDKITE_PIPELINE_SLUG || !process.env.BUILDKITE_BUILD_NUMBER) {
      throw new Error(
        'BUILDKITE_PIPELINE_SLUG and BUILDKITE_BUILD_NUMBER must be set to get current build'
      );
    }

    return this.getArtifacts(
      process.env.BUILDKITE_PIPELINE_SLUG,
      process.env.BUILDKITE_BUILD_NUMBER
    );
  };

  // https://buildkite.com/docs/apis/rest-api/builds#create-a-build
  triggerBuild = async (
    pipelineSlug: string,
    options: BuildkiteTriggerBuildParams
  ): Promise<Build> => {
    const url = `v2/organizations/elastic/pipelines/${pipelineSlug}/builds`;

    return (await this.http.post(url, options)).data;
  };

  cancelStep = (stepIdOrKey: string): void => {
    execFileSync('buildkite-agent', ['step', 'cancel', '--step', stepIdOrKey], {
      stdio: ['pipe', 'inherit', 'inherit'],
    });
  };

  getMetadataKeys = (): string[] => {
    const stdout = execFileSync('buildkite-agent', ['meta-data', 'keys'], {
      stdio: ['pipe', 'pipe', 'inherit'],
    });

    const output = stdout?.toString().trim() ?? '';
    if (!output) {
      return [];
    }

    return output.split('\n').filter(Boolean);
  };

  setMetadata = (key: string, value: string) => {
    execFileSync('buildkite-agent', ['meta-data', 'set', key], {
      input: value,
      stdio: ['pipe', 'inherit', 'inherit'],
    });
  };

  getMetadata(key: string, defaultValue: string | null = null): string | null {
    try {
      const stdout = execFileSync('buildkite-agent', ['meta-data', 'get', key], {
        stdio: ['pipe'],
      });
      return stdout?.toString().trim() || defaultValue;
    } catch (e) {
      if (e.message.includes('404 Not Found')) {
        return defaultValue;
      } else {
        throw e;
      }
    }
  }

  setAnnotation = (
    context: string,
    style: 'info' | 'success' | 'warning' | 'error',
    value: string,
    append: boolean = false
  ) => {
    this.exec(
      `buildkite-agent annotate --context '${context}' --style '${style}' ${
        append ? '--append' : ''
      }`,
      {
        input: value,
        stdio: ['pipe', 'inherit', 'inherit'],
      }
    );
  };

  uploadArtifacts = (pattern: string) => {
    this.exec(`buildkite-agent artifact upload '${pattern}'`, {
      stdio: ['ignore', 'inherit', 'inherit'],
    });
  };

  uploadSteps = (steps: Array<BuildkiteStep>) => {
    this.exec(`buildkite-agent pipeline upload`, {
      input: stringify({ steps }),
      stdio: ['pipe', 'inherit', 'inherit'],
    });
  };
}
