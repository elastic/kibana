/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { investigationActions } from './investigation_actions';
import { AGENT_ID, API, JOB_ID, makeCtx, MD5, run } from './test_helpers';
import { GetJobInputSchema, GetJobResultsInputSchema } from './types';

describe('HarfangLab EDR investigation actions', () => {
  it('declares who can run what', () => {
    expect(
      Object.entries(investigationActions).map(([name, { isTool, scope }]) => [name, isTool, scope])
    ).toEqual([
      ['searchTelemetry', true, 'read'],
      ['listProcesses', true, 'write'],
      ['downloadFile', false, 'write'],
      ['searchForIndicator', true, 'write'],
      ['getJob', true, 'read'],
      ['getJobResults', true, 'read'],
    ]);
  });

  it.each([
    ['processes', 'Processes'],
    ['network', 'Network'],
    ['dns', 'DNSResolution'],
    ['event_logs', 'FullEventLog'],
    ['windows_authentications', 'authentication/AuthenticationWindows'],
    ['linux_authentications', 'authentication/AuthenticationLinux'],
    ['macos_authentications', 'authentication/AuthenticationMacos'],
  ])('searches %s telemetry of one endpoint', async (kind, path) => {
    const page = {
      count: 0,
      next: null,
      previous: null,
      results: [],
      filters: { wildcard: ['process_name'] },
    };
    const { ctx, calls } = makeCtx(() => page);
    const input = {
      agentId: AGENT_ID,
      kind,
      from: '2026-01-31T09:00:00Z',
      to: '2026-01-31T10:00:00Z',
    };
    await expect(run(investigationActions, 'searchTelemetry', ctx, input)).resolves.toEqual(page);
    expect(calls).toEqual([
      expect.objectContaining({
        method: 'GET',
        url: `${API}/telemetry/${path}/`,
        params: Object.fromEntries([
          ['agent.agentid', AGENT_ID],
          ['@event_create_date__gte', '2026-01-31T09:00:00Z'],
          ['@event_create_date__lte', '2026-01-31T10:00:00Z'],
          ['ordering', '-@event_create_date'],
          ['limit', 20],
          ['offset', 0],
        ]),
      }),
    ]);
  });

  const batch = (job: unknown) => ({ targets: { agents: [AGENT_ID] }, jobs: [job] });
  const scan = (...values: unknown[]) => ({
    targets: { agents: [AGENT_ID] },
    actions: [{ value: 'IOCScan', params: { values } }],
  });
  const FILE = 'C:\\Program Files\\Été\\a b.exe';

  it.each([
    [
      'listProcesses',
      { includeConnections: true },
      'processes',
      '/job/batch/',
      batch({
        getProcessList: {
          getHandlesList: false,
          getConnectionsList: true,
          getSignaturesInfo: false,
        },
      }),
    ],
    [
      'listProcesses',
      { includeSignatures: true },
      'processes',
      '/job/batch/',
      batch({
        getProcessList: {
          getHandlesList: false,
          getConnectionsList: false,
          getSignaturesInfo: true,
        },
      }),
    ],
    [
      'downloadFile',
      { path: FILE },
      'file',
      '/job/batch/',
      batch({ downloadFile: [{ filename: FILE }] }),
    ],
    [
      'searchForIndicator',
      { indicators: [{ type: 'filename', value: 'a b.exe' }] },
      'indicator',
      '/Job/',
      scan({ global: false, size: null, type: 'filename', value: 'a b.exe' }),
    ],
    [
      'searchForIndicator',
      {
        indicators: [
          { type: 'hash', value: MD5 },
          { type: 'registry', value: 'DLLPath' },
        ],
      },
      'indicator',
      '/Job/',
      scan(
        { global: false, size: null, type: 'hash', value: MD5 },
        { global: false, type: 'registry', value: 'DLLPath' }
      ),
    ],
  ])('%s with %j starts one %s job', async (name, input, kind, path, data) => {
    const { ctx, calls } = makeCtx(() =>
      path === '/Job/' ? [{ id: JOB_ID }] : { id: JOB_ID, agent_count: 1 }
    );
    const handle = await run(investigationActions, name, ctx, { agentId: AGENT_ID, ...input });
    expect(calls).toEqual([
      expect.objectContaining({ method: 'POST', url: `${API}${path}`, data }),
    ]);
    expect(handle).toEqual({ jobId: JOB_ID, kind });
    expect(GetJobInputSchema.parse(handle)).toEqual(handle);
    expect(GetJobResultsInputSchema.parse(handle)).toEqual({ ...handle, limit: 20, offset: 0 });
  });

  it.each([
    ['listProcesses', {}, ''],
    ['listProcesses', {}, { agent_count: 0 }],
    ['downloadFile', { path: FILE }, ''],
    ['searchForIndicator', { indicators: [{ type: 'hash', value: MD5 }] }, ''],
    ['searchForIndicator', { indicators: [{ type: 'hash', value: MD5 }] }, []],
    ['searchForIndicator', { indicators: [{ type: 'hash', value: MD5 }] }, [{}]],
    ['searchForIndicator', { indicators: [{ type: 'hash', value: MD5 }] }, { id: JOB_ID }],
    ['searchForIndicator', { indicators: [{ type: 'hash', value: MD5 }] }, null],
  ])(
    '%s with %j fails when the manager answers %j, without a job ID where it is expected',
    async (name, input, answer) => {
      const { ctx, calls } = makeCtx(() => answer);
      await expect(
        run(investigationActions, name, ctx, { agentId: AGENT_ID, ...input })
      ).rejects.toThrow('HarfangLab returned no job ID.');
      expect(calls).toHaveLength(1);
    }
  );

  it.each([
    ['processes', `/job/batch/${JOB_ID}/`, '/investigation/hunting/Process/'],
    ['file', `/job/batch/${JOB_ID}/`, '/investigation/artefact/Artefact/'],
    ['indicator', `/Job/${JOB_ID}`, '/investigation/ioc/IOC/'],
  ])(
    'reads the state and results of a %s job where they are',
    async (kind, statePath, resultsPath) => {
      const { ctx, calls } = makeCtx(() => ({ count: 0 }));
      await expect(
        run(investigationActions, 'getJob', ctx, { jobId: JOB_ID, kind })
      ).resolves.toEqual({ count: 0 });
      await expect(
        run(investigationActions, 'getJobResults', ctx, { jobId: JOB_ID, kind })
      ).resolves.toEqual({ count: 0 });
      expect(calls).toEqual([
        expect.objectContaining({ method: 'GET', url: `${API}${statePath}` }),
        expect.objectContaining({
          method: 'GET',
          url: `${API}${resultsPath}`,
          params: { job_id: JOB_ID, limit: 20, offset: 0 },
        }),
      ]);
    }
  );
});
