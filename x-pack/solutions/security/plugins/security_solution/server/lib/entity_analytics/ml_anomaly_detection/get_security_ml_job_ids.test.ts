/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import type { MlPluginSetup } from '@kbn/ml-plugin/server';
import { getSecurityMlJobIds, getSecurityMlModuleJobs } from './get_security_ml_job_ids';
import { makeModuleJob } from './test_helpers';

const soClient = savedObjectsClientMock.create();
const request = httpServerMock.createKibanaRequest();
let mockListModulesFn: jest.Mock;
let mockJobsFn: jest.Mock;
let mockMl: MlPluginSetup;

const securityJob = makeModuleJob('security-job', { groups: ['security', 'authentication'] });
const legacyJob = makeModuleJob('legacy-job', { groups: ['siem'] });
const otherJob = makeModuleJob('apm-job', { groups: ['apm'] });
const ungroupedJob = makeModuleJob('ungrouped-job');

beforeEach(() => {
  mockListModulesFn = jest
    .fn()
    .mockResolvedValue([{ jobs: [securityJob, otherJob] }, { jobs: [legacyJob, ungroupedJob] }]);
  mockJobsFn = jest.fn().mockResolvedValue({
    count: 3,
    jobs: [{ job_id: 'security-job' }, { job_id: 'legacy-job' }, { job_id: 'apm-job' }],
  });
  mockMl = {
    modulesProvider: jest.fn().mockReturnValue({ listModules: mockListModulesFn }),
    anomalyDetectorsProvider: jest.fn().mockReturnValue({ jobs: mockJobsFn }),
  } as unknown as MlPluginSetup;
});

describe('getSecurityMlModuleJobs', () => {
  it('returns the module jobs in the security and legacy siem groups', async () => {
    const moduleJobs = await getSecurityMlModuleJobs({ ml: mockMl, request, soClient });

    expect(moduleJobs).toEqual([securityJob, legacyJob]);
  });

  it('lists the ML modules once', async () => {
    await getSecurityMlModuleJobs({ ml: mockMl, request, soClient });

    expect(mockMl.modulesProvider).toHaveBeenCalledTimes(1);
    expect(mockListModulesFn).toHaveBeenCalledTimes(1);
  });

  it('returns an empty list when no modules are available', async () => {
    mockListModulesFn.mockResolvedValue(undefined);

    const moduleJobs = await getSecurityMlModuleJobs({ ml: mockMl, request, soClient });

    expect(moduleJobs).toEqual([]);
  });
});

describe('getSecurityMlJobIds', () => {
  it('returns the ids of the security module jobs', async () => {
    const jobIds = await getSecurityMlJobIds({ ml: mockMl, request, soClient });

    expect(jobIds).toEqual(['security-job', 'legacy-job']);
  });

  it('excludes security module jobs which are not installed in the current space', async () => {
    mockJobsFn.mockResolvedValue({ count: 1, jobs: [{ job_id: 'legacy-job' }] });

    const jobIds = await getSecurityMlJobIds({ ml: mockMl, request, soClient });

    expect(mockMl.anomalyDetectorsProvider).toHaveBeenCalledWith(request, soClient);
    expect(jobIds).toEqual(['legacy-job']);
  });
});
