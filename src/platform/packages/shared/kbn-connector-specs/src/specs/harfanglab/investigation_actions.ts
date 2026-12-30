/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { hflRequest } from './client';
import {
  DownloadFileInputSchema,
  GetJobInputSchema,
  GetJobResultsInputSchema,
  ListProcessesInputSchema,
  SearchForIndicatorInputSchema,
  SearchTelemetryInputSchema,
} from './types';
import type {
  DownloadFileInput,
  GetJobInput,
  GetJobResultsInput,
  JobKind,
  ListProcessesInput,
  SearchForIndicatorInput,
  SearchTelemetryInput,
  TelemetryKind,
} from './types';

// Query parameter names of the manager.
const TELEMETRY_AGENT = 'agent.agentid';
const EVENT_TIME = '@event_create_date';
const EVENT_TIME_FROM = `${EVENT_TIME}__gte`;
const EVENT_TIME_TO = `${EVENT_TIME}__lte`;

const TELEMETRY_PATHS: Record<TelemetryKind, string> = {
  processes: '/telemetry/Processes/',
  network: '/telemetry/Network/',
  dns: '/telemetry/DNSResolution/',
  event_logs: '/telemetry/FullEventLog/',
  windows_authentications: '/telemetry/authentication/AuthenticationWindows/',
  linux_authentications: '/telemetry/authentication/AuthenticationLinux/',
  macos_authentications: '/telemetry/authentication/AuthenticationMacos/',
};

const batchJobPath = (jobId: string): string => `/job/batch/${encodeURIComponent(jobId)}/`;

// IOCScan jobs live on the older /Job/ route, without a final slash on one job: the only public
// client that shows IOCScan uses it. The other jobs use job/batch.
const JOB_PATHS: Record<JobKind, (jobId: string) => string> = {
  processes: batchJobPath,
  file: batchJobPath,
  indicator: (jobId) => `/Job/${encodeURIComponent(jobId)}`,
};

const RESULT_PATHS: Record<JobKind, string> = {
  processes: '/investigation/hunting/Process/',
  file: '/investigation/artefact/Artefact/',
  indicator: '/investigation/ioc/IOC/',
};

// Public clients read an empty list of jobs as a wrong endpoint ID.
const jobHandle = (job: { id?: string } | undefined, kind: JobKind) => {
  if (!job?.id) {
    throw new Error(
      'HarfangLab returned no job ID. Check the endpoint ID, and look for the job in HarfangLab before you start it again.'
    );
  }
  return { jobId: job.id, kind };
};

const startBatchJob = async (
  ctx: ActionContext,
  agentId: string,
  kind: JobKind,
  job: Record<string, unknown>
) => {
  const answer = await hflRequest<{ id?: string }>(ctx, {
    method: 'POST',
    path: '/job/batch/',
    data: { targets: { agents: [agentId] }, jobs: [job] },
  });
  return jobHandle(answer, kind);
};

export const investigationActions: ConnectorSpec['actions'] = {
  searchTelemetry: {
    isTool: true,
    scope: 'read',
    description:
      'Search the recorded activity of one endpoint, newest first. Returns count, next and results. An empty result does not prove that nothing happened: the policy of the endpoint can turn telemetry off. If a row names another endpoint in agent.agentid or agent.hostname, the manager did not apply the filter: do not use the result. For the next page, increase offset by limit, until next is null.',
    input: SearchTelemetryInputSchema,
    handler: async (ctx, input: SearchTelemetryInput) =>
      hflRequest(ctx, {
        method: 'GET',
        path: TELEMETRY_PATHS[input.kind],
        params: {
          [TELEMETRY_AGENT]: input.agentId,
          [EVENT_TIME_FROM]: input.from,
          [EVENT_TIME_TO]: input.to,
          ordering: `-${EVENT_TIME}`,
          limit: input.limit,
          offset: input.offset,
        },
      }),
  },

  listProcesses: {
    isTool: true,
    scope: 'write',
    description:
      'Start a job that lists the processes running on one Windows or Linux endpoint. Returns jobId and kind: poll getJob with them, then read getJobResults.',
    input: ListProcessesInputSchema,
    handler: async (ctx, input: ListProcessesInput) =>
      startBatchJob(ctx, input.agentId, 'processes', {
        getProcessList: {
          getHandlesList: false,
          getConnectionsList: input.includeConnections,
          getSignaturesInfo: input.includeSignatures,
        },
      }),
  },

  downloadFile: {
    isTool: false,
    scope: 'write',
    description:
      'Start a job that copies one file from a Windows or Linux endpoint to the HarfangLab manager. Returns jobId and kind: poll getJob with them, then read getJobResults. The content of the file is not returned.',
    input: DownloadFileInputSchema,
    handler: async (ctx, input: DownloadFileInput) =>
      startBatchJob(ctx, input.agentId, 'file', {
        downloadFile: [{ filename: input.path }],
      }),
  },

  searchForIndicator: {
    isTool: true,
    scope: 'write',
    description:
      'Start a job that scans one Windows or Linux endpoint, live, for indicators. searchTelemetry reads recorded history instead. Returns jobId and kind: poll getJob with them, then read getJobResults.',
    input: SearchForIndicatorInputSchema,
    handler: async (ctx, input: SearchForIndicatorInput) => {
      const values = input.indicators.map(({ type, value }) => ({
        global: false,
        // HarfangLab's own client sends a size, here none, for these two types only.
        ...(type === 'filename' || type === 'hash' ? { size: null } : {}),
        type,
        value,
      }));
      const jobs = await hflRequest<Array<{ id?: string }> | null>(ctx, {
        method: 'POST',
        path: '/Job/',
        data: {
          targets: { agents: [input.agentId] },
          actions: [{ value: 'IOCScan', params: { values } }],
        },
      });
      return jobHandle(jobs?.[0], 'indicator');
    },
  },

  getJob: {
    isTool: true,
    scope: 'read',
    description:
      'Read the state of one job. It succeeded when error and canceled are 0 and done is above 0 and equals the number of tasks. It failed, at least in part, when error or canceled is above 0. In any other case it has not finished, or it reached no endpoint. For processes and file jobs, the counters are under status and the number of tasks is total. For indicator jobs, they are at the top level and the number of tasks is instance.',
    input: GetJobInputSchema,
    handler: async (ctx, input: GetJobInput) =>
      hflRequest(ctx, { method: 'GET', path: JOB_PATHS[input.kind](input.jobId) }),
  },

  getJobResults: {
    isTool: true,
    scope: 'read',
    description:
      'Read the results of one job. Returns one page: count, next and results. An empty list means that nothing was found only when getJob shows that the job succeeded, and the list can still fill up for a few seconds after the end. For a file job, download_status 0 means that the file was copied to the manager, and any other value that the copy failed. The content of the file is not returned. For the next page, increase offset by limit, until next is null. Read every page before you say that a process or an indicator was not found.',
    input: GetJobResultsInputSchema,
    handler: async (ctx, input: GetJobResultsInput) =>
      hflRequest(ctx, {
        method: 'GET',
        path: RESULT_PATHS[input.kind],
        params: { job_id: input.jobId, limit: input.limit, offset: input.offset },
      }),
  },
};
