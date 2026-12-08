/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MitreDataUnavailableError } from '@kbn/security-mitre-attack-common';
import { httpServerMock, loggingSystemMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import type { MlPluginSetup } from '@kbn/ml-plugin/server';
import type { MitreAttackDataClient } from '@kbn/mitre-attack-plugin/server';
import { MITRE_NAME_MAPS_TTL_MS, getJobConfig } from './get_job_config';
import { makeModuleJob, makeModuleJobs } from './test_helpers';
import { resetResolveMitreBucketsCache } from '../../detection_engine/mitre/resolve_mitre_buckets';

const soClient = savedObjectsClientMock.create();
const request = httpServerMock.createKibanaRequest();
let logger: ReturnType<typeof loggingSystemMock.createLogger>;
let mockJobsFn: jest.Mock;
let mockListModulesFn: jest.Mock;
let mockMl: MlPluginSetup;

const makeJob = (overrides: Record<string, unknown> = {}) => ({
  job_id: 'test-job',
  datafeed_config: {
    indices: ['logs-*'],
    query: { bool: { filter: [{ term: { 'event.action': 'authentication' } }] } },
  },
  analysis_config: {
    detectors: [{ function: 'rare', by_field_name: 'source.ip' }],
    bucket_span: '1h',
  },
  custom_settings: {},
  ...overrides,
});

// The ML client reports a group with no jobs in the space as a 404.
const makeGroupNotFoundError = (groupId: string) =>
  Object.assign(new Error(`No known job with id '${groupId}'`), { statusCode: 404 });

// Serves jobs per group id, rejecting like the ML client does for a group without jobs.
const mockJobsByGroup = (jobsByGroup: Record<string, Array<ReturnType<typeof makeJob>>>) =>
  mockJobsFn.mockImplementation(async (groupId: string) => {
    const jobs = jobsByGroup[groupId];
    if (!jobs) throw makeGroupNotFoundError(groupId);
    return { jobs };
  });

beforeEach(() => {
  jest.clearAllMocks();
  resetResolveMitreBucketsCache();
  logger = loggingSystemMock.createLogger();
  mockJobsFn = jest.fn();
  // Only the `security` group has jobs by default. It is looked up first, so a
  // `mockResolvedValueOnce` in a test replaces the `security` group's jobs.
  mockJobsByGroup({ security: [makeJob()] });
  mockListModulesFn = jest.fn().mockResolvedValue([]);
  mockMl = {
    anomalyDetectorsProvider: jest.fn().mockReturnValue({ jobs: mockJobsFn }),
    modulesProvider: jest.fn().mockReturnValue({ listModules: mockListModulesFn }),
  } as unknown as MlPluginSetup;
});

describe('getJobConfig', () => {
  it('returns an empty map when there are no security module jobs', async () => {
    const result = await getJobConfig({
      securityModuleJobs: makeModuleJobs([]),
      logger,
      ml: mockMl,
      request,
      soClient,
    });

    expect(result.size).toBe(0);
    expect(mockJobsFn).not.toHaveBeenCalled();
  });

  it('looks jobs up once per security group, however many module jobs are passed', async () => {
    await getJobConfig({
      securityModuleJobs: makeModuleJobs(['job-a', 'job-b', 'job-c']),
      logger,
      ml: mockMl,
      request,
      soClient,
    });

    // One provider means one ML capability check for the whole request.
    expect(mockMl.anomalyDetectorsProvider).toHaveBeenCalledTimes(1);
    expect(mockJobsFn.mock.calls).toEqual([['security'], ['siem']]);
  });

  it('ignores security group jobs that were not requested', async () => {
    mockJobsByGroup({
      security: [makeJob({ job_id: 'job-a' }), makeJob({ job_id: 'custom-security-job' })],
    });

    const result = await getJobConfig({
      securityModuleJobs: makeModuleJobs(['job-a']),
      logger,
      ml: mockMl,
      request,
      soClient,
    });

    expect([...result.keys()]).toEqual(['job-a']);
  });

  it('returns requested jobs from the legacy group and from both groups only once', async () => {
    mockJobsByGroup({
      security: [makeJob({ job_id: 'job-a' })],
      siem: [makeJob({ job_id: 'job-a' }), makeJob({ job_id: 'job-b' })],
    });

    const result = await getJobConfig({
      securityModuleJobs: makeModuleJobs(['job-a', 'job-b']),
      logger,
      ml: mockMl,
      request,
      soClient,
    });

    expect([...result.keys()]).toEqual(['job-a', 'job-b']);
  });

  it('returns an empty map without logging an error when neither group has jobs in the space', async () => {
    mockJobsByGroup({});

    const result = await getJobConfig({
      securityModuleJobs: makeModuleJobs(['job-a']),
      logger,
      ml: mockMl,
      request,
      soClient,
    });

    expect(result.size).toBe(0);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('does not read MITRE data when none of the requested jobs are installed', async () => {
    mockJobsByGroup({});
    const mitreDataClient: MitreAttackDataClient = {
      list: jest.fn(),
      getById: jest.fn(),
      getStatus: jest.fn().mockReturnValue({ status: 'ready' }),
    };

    const result = await getJobConfig({
      securityModuleJobs: makeModuleJobs(['job-a']),
      logger,
      ml: mockMl,
      request,
      soClient,
      mitreDataClient,
    });

    expect(result.size).toBe(0);
    expect(mitreDataClient.list).not.toHaveBeenCalled();
    expect(mockListModulesFn).not.toHaveBeenCalled();
  });

  it('extracts baseline fields: sourceIndex, datafeedQuery, detectors, bucketSpanMs', async () => {
    const result = await getJobConfig({
      securityModuleJobs: makeModuleJobs(['test-job']),
      logger,
      ml: mockMl,
      request,
      soClient,
    });

    expect(result.get('test-job')).toMatchObject({
      sourceIndex: ['logs-*'],
      datafeedQuery: { bool: { filter: [{ term: { 'event.action': 'authentication' } }] } },
      detectors: [{ function: 'rare', by_field_name: 'source.ip' }],
      bucketSpanMs: 3600000,
    });
  });

  it('parses bucket_span string into milliseconds', async () => {
    mockJobsFn.mockResolvedValueOnce({
      jobs: [makeJob({ analysis_config: { detectors: [], bucket_span: '15m' } })],
    });

    const result = await getJobConfig({
      securityModuleJobs: makeModuleJobs(['test-job']),
      logger,
      ml: mockMl,
      request,
      soClient,
    });

    expect(result.get('test-job')?.bucketSpanMs).toBe(900000);
  });

  it('defaults bucketSpanMs to 1h when bucket_span is absent', async () => {
    mockJobsFn.mockResolvedValueOnce({
      jobs: [makeJob({ analysis_config: { detectors: [] } })],
    });

    const result = await getJobConfig({
      securityModuleJobs: makeModuleJobs(['test-job']),
      logger,
      ml: mockMl,
      request,
      soClient,
    });

    expect(result.get('test-job')?.bucketSpanMs).toBe(3600000);
  });

  it('logs a warning and falls back to 1h when bucket_span cannot be parsed', async () => {
    mockJobsFn.mockResolvedValueOnce({
      jobs: [makeJob({ analysis_config: { detectors: [], bucket_span: 'not-a-duration' } })],
    });

    const result = await getJobConfig({
      securityModuleJobs: makeModuleJobs(['test-job']),
      logger,
      ml: mockMl,
      request,
      soClient,
    });

    expect(result.get('test-job')?.bucketSpanMs).toBe(3600000);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('Invalid bucket_span'));
  });

  it('defaults datafeedQuery to match_all when absent', async () => {
    mockJobsFn.mockResolvedValueOnce({
      jobs: [makeJob({ datafeed_config: { indices: ['logs-*'] } })],
    });

    const result = await getJobConfig({
      securityModuleJobs: makeModuleJobs(['test-job']),
      logger,
      ml: mockMl,
      request,
      soClient,
    });

    expect(result.get('test-job')?.datafeedQuery).toEqual({ match_all: {} });
  });

  it('maps custom_settings to jobName, threatTactics, and threatTechniques', async () => {
    mockJobsFn.mockResolvedValueOnce({
      jobs: [
        makeJob({
          custom_settings: {
            security_app_display_name: 'Spike in Logon Events',
            // TA0006 = Credential Access; T1110 = Brute Force
            threat_tactics: ['TA0006'],
            threat_techniques: ['T1110'],
          },
        }),
      ],
    });

    const result = await getJobConfig({
      securityModuleJobs: makeModuleJobs(['test-job']),
      logger,
      ml: mockMl,
      request,
      soClient,
    });

    expect(result.get('test-job')).toMatchObject({
      jobName: 'Spike in Logon Events',
      threatTactics: ['Credential Access'],
      threatTechniques: ['Brute Force'],
    });
  });

  it('does not list ML modules, because the caller passes the module jobs', async () => {
    await getJobConfig({
      securityModuleJobs: makeModuleJobs(['test-job']),
      logger,
      ml: mockMl,
      request,
      soClient,
    });

    expect(mockMl.modulesProvider).not.toHaveBeenCalled();
  });

  it('keeps the live job custom_settings when it already has threat_tactics', async () => {
    mockJobsFn.mockResolvedValueOnce({
      jobs: [
        makeJob({
          custom_settings: {
            security_app_display_name: 'Custom Job',
            threat_tactics: ['TA0006'],
          },
        }),
      ],
    });

    const result = await getJobConfig({
      securityModuleJobs: [
        makeModuleJob('test-job', {
          custom_settings: { security_app_display_name: 'Stale Name' },
        }),
      ],
      logger,
      ml: mockMl,
      request,
      soClient,
    });

    expect(result.get('test-job')?.jobName).toBe('Custom Job');
  });

  it('falls back to the module custom_settings when the live job has no threat_tactics', async () => {
    mockJobsFn.mockResolvedValueOnce({
      jobs: [makeJob({ custom_settings: { security_app_display_name: 'Stale Name' } })],
    });

    const result = await getJobConfig({
      securityModuleJobs: [
        makeModuleJob('test-job', {
          custom_settings: {
            security_app_display_name: 'Spike in Logon Events',
            threat_tactics: ['TA0006'],
            threat_techniques: ['T1110'],
          },
        }),
      ],
      logger,
      ml: mockMl,
      request,
      soClient,
    });

    expect(result.get('test-job')).toMatchObject({
      jobName: 'Spike in Logon Events',
      threatTactics: ['Credential Access'],
      threatTechniques: ['Brute Force'],
    });
  });

  it('falls back to the live job custom_settings when the module job has none', async () => {
    mockJobsFn.mockResolvedValueOnce({
      jobs: [makeJob({ custom_settings: { security_app_display_name: 'Custom Job' } })],
    });

    const result = await getJobConfig({
      securityModuleJobs: [makeModuleJob('test-job')],
      logger,
      ml: mockMl,
      request,
      soClient,
    });

    expect(result.get('test-job')?.jobName).toBe('Custom Job');
  });

  it('sets hasThreatTactics to true when custom_settings.threat_tactics is present', async () => {
    mockJobsFn.mockResolvedValueOnce({
      jobs: [makeJob({ custom_settings: { threat_tactics: ['TA0006'] } })],
    });

    const result = await getJobConfig({
      securityModuleJobs: makeModuleJobs(['test-job']),
      logger,
      ml: mockMl,
      request,
      soClient,
    });

    expect(result.get('test-job')?.hasThreatTactics).toBe(true);
  });

  it('sets hasThreatTactics to true when custom_settings.threat_tactics is an empty array', async () => {
    mockJobsFn.mockResolvedValueOnce({
      jobs: [makeJob({ custom_settings: { threat_tactics: [] } })],
    });

    const result = await getJobConfig({
      securityModuleJobs: makeModuleJobs(['test-job']),
      logger,
      ml: mockMl,
      request,
      soClient,
    });

    expect(result.get('test-job')?.hasThreatTactics).toBe(true);
  });

  it('sets hasThreatTactics to false when custom_settings.threat_tactics is absent', async () => {
    const result = await getJobConfig({
      securityModuleJobs: makeModuleJobs(['test-job']),
      logger,
      ml: mockMl,
      request,
      soClient,
    });

    expect(result.get('test-job')?.hasThreatTactics).toBe(false);
  });

  it('sets hasThreatTactics to false and threatTactics to [] when custom_settings.threat_tactics is not an array', async () => {
    mockJobsFn.mockResolvedValueOnce({
      // custom_settings is runtime ES data, so a job could have threat_tactics
      // set to a non-array value (e.g. null) despite the declared type.
      jobs: [makeJob({ custom_settings: { threat_tactics: null } })],
    });

    const result = await getJobConfig({
      securityModuleJobs: makeModuleJobs(['test-job']),
      logger,
      ml: mockMl,
      request,
      soClient,
    });

    expect(result.get('test-job')?.hasThreatTactics).toBe(false);
    expect(result.get('test-job')?.threatTactics).toEqual([]);
  });

  it('sets jobName to null when security_app_display_name is absent', async () => {
    const result = await getJobConfig({
      securityModuleJobs: makeModuleJobs(['test-job']),
      logger,
      ml: mockMl,
      request,
      soClient,
    });

    expect(result.get('test-job')?.jobName).toBeNull();
  });

  it('sources MITRE name maps from the managed client when mitreDataClient is provided', async () => {
    mockJobsFn.mockResolvedValueOnce({
      jobs: [
        makeJob({
          custom_settings: {
            // TA0099 / T9001 are NOT in the real blob; they exist only in the mock client.
            threat_tactics: ['TA0099'],
            threat_techniques: ['T9001'],
          },
        }),
      ],
    });

    const mockList = jest.fn().mockResolvedValue({
      framework: 'enterprise',
      tactics: [{ id: 'TA0099', name: 'Managed Tactic' }],
      techniques: [{ id: 'T9001', name: 'Managed Technique' }],
      subtechniques: [],
    });
    const mitreDataClient: MitreAttackDataClient = {
      list: mockList,
      getById: jest.fn(),
      getStatus: jest.fn().mockReturnValue({ status: 'ready' }),
    };

    const result = await getJobConfig({
      securityModuleJobs: makeModuleJobs(['test-job']),
      logger,
      ml: mockMl,
      request,
      soClient,
      mitreDataClient,
    });

    expect(mockList).toHaveBeenCalledTimes(1);
    expect(result.get('test-job')?.threatTactics).toEqual(['Managed Tactic']);
    expect(result.get('test-job')?.threatTechniques).toEqual(['Managed Technique']);
  });

  it('falls back to the raw ID when a tactic/technique ID is not in the MITRE map', async () => {
    mockJobsFn.mockResolvedValueOnce({
      jobs: [
        makeJob({
          custom_settings: {
            threat_tactics: ['UNKNOWN_TACTIC'],
            threat_techniques: ['UNKNOWN_TECHNIQUE'],
          },
        }),
      ],
    });

    const result = await getJobConfig({
      securityModuleJobs: makeModuleJobs(['test-job']),
      logger,
      ml: mockMl,
      request,
      soClient,
    });

    expect(result.get('test-job')?.threatTactics).toEqual(['UNKNOWN_TACTIC']);
    expect(result.get('test-job')?.threatTechniques).toEqual(['UNKNOWN_TECHNIQUE']);
  });

  it('still returns job configs when MITRE bucket resolution fails, falling back to raw IDs', async () => {
    mockJobsFn.mockResolvedValueOnce({
      jobs: [
        makeJob({
          custom_settings: {
            security_app_display_name: 'Auth Spike',
            threat_tactics: ['TA0006'],
            threat_techniques: ['T1110'],
          },
        }),
      ],
    });

    const failingList = jest.fn().mockRejectedValue(new Error('mitre service unavailable'));
    const mitreDataClient: MitreAttackDataClient = {
      list: failingList,
      getById: jest.fn(),
      getStatus: jest.fn().mockReturnValue({ status: 'ready' }),
    };

    const result = await getJobConfig({
      securityModuleJobs: makeModuleJobs(['test-job']),
      logger,
      ml: mockMl,
      request,
      soClient,
      mitreDataClient,
    });

    // Job config must still be present despite the MITRE failure.
    expect(result.size).toBe(1);
    expect(result.get('test-job')).toMatchObject({
      jobName: 'Auth Spike',
      // IDs are unresolved because the name maps are empty.
      threatTactics: ['TA0006'],
      threatTechniques: ['T1110'],
    });
    expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining('mitre service unavailable'));
  });

  it('still returns job configs with raw IDs when managed buckets are empty (population not yet complete)', async () => {
    mockJobsFn.mockResolvedValueOnce({
      jobs: [
        makeJob({
          custom_settings: {
            security_app_display_name: 'Auth Spike',
            threat_tactics: ['TA0006'],
            threat_techniques: ['T1110'],
          },
        }),
      ],
    });

    // Simulates the state where the managed SO has not yet been populated.
    const emptyList = jest
      .fn()
      .mockRejectedValue(new MitreDataUnavailableError('population_failed'));
    const mitreDataClient: MitreAttackDataClient = {
      list: emptyList,
      getById: jest.fn(),
      getStatus: jest.fn().mockReturnValue({ status: 'ready' }),
    };

    const result = await getJobConfig({
      securityModuleJobs: makeModuleJobs(['test-job']),
      logger,
      ml: mockMl,
      request,
      soClient,
      mitreDataClient,
    });

    // Job config must still be present; IDs are unresolved because the name maps are empty.
    expect(result.size).toBe(1);
    expect(result.get('test-job')).toMatchObject({
      jobName: 'Auth Spike',
      threatTactics: ['TA0006'],
      threatTechniques: ['T1110'],
    });
    expect(logger.debug).toHaveBeenCalledWith(
      expect.stringContaining('MITRE data unavailable: population_failed')
    );
  });

  it('returns entries for multiple jobs', async () => {
    mockJobsByGroup({ security: [makeJob({ job_id: 'job-a' }), makeJob({ job_id: 'job-b' })] });

    const result = await getJobConfig({
      securityModuleJobs: makeModuleJobs(['job-a', 'job-b']),
      logger,
      ml: mockMl,
      request,
      soClient,
    });

    expect(result.size).toBe(2);
    expect(result.has('job-a')).toBe(true);
    expect(result.has('job-b')).toBe(true);
  });

  it('skips requested jobs that are not installed in the space and returns the rest', async () => {
    // The space-aware ML client only returns jobs installed in the current space.
    mockJobsByGroup({ security: [makeJob({ job_id: 'job-a' })] });

    const result = await getJobConfig({
      securityModuleJobs: makeModuleJobs(['job-a', 'job-b']),
      logger,
      ml: mockMl,
      request,
      soClient,
    });

    expect([...result.keys()]).toEqual(['job-a']);
  });

  it('logs an error and returns an empty map when the jobs request fails', async () => {
    mockJobsFn.mockRejectedValue(new Error('cluster unavailable'));

    const result = await getJobConfig({
      securityModuleJobs: makeModuleJobs(['job-1']),
      logger,
      ml: mockMl,
      request,
      soClient,
    });

    expect(result.size).toBe(0);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('cluster unavailable'));
  });

  it('logs an error and returns an empty map when only one group lookup fails', async () => {
    // A partial list would silently hide anomalies, so it is not returned.
    mockJobsFn.mockImplementation(async (groupId: string) => {
      if (groupId === 'siem') throw new Error('cluster unavailable');
      return { jobs: [makeJob({ job_id: 'job-1' })] };
    });

    const result = await getJobConfig({
      securityModuleJobs: makeModuleJobs(['job-1']),
      logger,
      ml: mockMl,
      request,
      soClient,
    });

    expect(result.size).toBe(0);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('cluster unavailable'));
  });
});

describe('managed MITRE list caching', () => {
  const makeMockList = (empty = false) =>
    jest.fn().mockResolvedValue({
      framework: 'enterprise',
      tactics: empty ? [] : [{ id: 'TA0099', name: 'Cached Tactic' }],
      techniques: empty ? [] : [{ id: 'T9001', name: 'Cached Technique' }],
      subtechniques: [],
    });

  const makeJobWithCustomSettings = () =>
    makeJob({ custom_settings: { threat_tactics: ['TA0099'], threat_techniques: ['T9001'] } });

  beforeEach(() => {
    jest.clearAllMocks();
    resetResolveMitreBucketsCache();
    logger = loggingSystemMock.createLogger();
    mockJobsFn = jest.fn().mockResolvedValue({ jobs: [makeJobWithCustomSettings()] });
    mockListModulesFn = jest.fn().mockResolvedValue([]);
    mockMl = {
      anomalyDetectorsProvider: jest.fn().mockReturnValue({ jobs: mockJobsFn }),
      modulesProvider: jest.fn().mockReturnValue({ listModules: mockListModulesFn }),
    } as unknown as MlPluginSetup;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const makeMitreDataClient = (
    list: jest.Mock,
    status: 'ready' | 'degraded' = 'ready'
  ): MitreAttackDataClient => ({
    list,
    getById: jest.fn(),
    getStatus: jest.fn().mockReturnValue({ status }),
  });

  const getConfigWith = (mitreDataClient: MitreAttackDataClient) =>
    getJobConfig({
      securityModuleJobs: makeModuleJobs(['test-job']),
      logger,
      ml: mockMl,
      request,
      soClient,
      mitreDataClient,
    });

  it('calls list() once for requests within the TTL and still resolves names', async () => {
    const mockList = makeMockList();
    const mitreDataClient = makeMitreDataClient(mockList);

    await getConfigWith(mitreDataClient);
    const result = await getConfigWith(mitreDataClient);

    expect(mockList).toHaveBeenCalledTimes(1);
    expect(result.get('test-job')).toMatchObject({
      threatTactics: ['Cached Tactic'],
      threatTechniques: ['Cached Technique'],
    });
  });

  it('calls list() again once the TTL has elapsed so runtime data changes become visible', async () => {
    jest.useFakeTimers();
    const mockList = makeMockList();
    const mitreDataClient = makeMitreDataClient(mockList);

    await getConfigWith(mitreDataClient);
    jest.advanceTimersByTime(MITRE_NAME_MAPS_TTL_MS - 1);
    await getConfigWith(mitreDataClient);
    expect(mockList).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(1);
    await getConfigWith(mitreDataClient);
    expect(mockList).toHaveBeenCalledTimes(2);
  });

  it('calls list() on every request while managed data population is not ready', async () => {
    const mockList = makeMockList();
    // A degraded client serves partial data, which must not outlive its repair.
    const mitreDataClient = makeMitreDataClient(mockList, 'degraded');

    await getConfigWith(mitreDataClient);
    await getConfigWith(mitreDataClient);

    expect(mockList).toHaveBeenCalledTimes(2);
  });

  it('calls list() again on the next request after a failed read', async () => {
    const mockList = makeMockList();
    mockList.mockRejectedValueOnce(new Error('mitre service unavailable'));
    const mitreDataClient = makeMitreDataClient(mockList);

    const failed = await getConfigWith(mitreDataClient);
    const recovered = await getConfigWith(mitreDataClient);

    expect(mockList).toHaveBeenCalledTimes(2);
    expect(failed.get('test-job')?.threatTactics).toEqual(['TA0099']);
    expect(recovered.get('test-job')?.threatTactics).toEqual(['Cached Tactic']);
  });

  it('keeps a separate cache for each data client', async () => {
    const firstList = makeMockList();
    const secondList = makeMockList();

    await getConfigWith(makeMitreDataClient(firstList));
    await getConfigWith(makeMitreDataClient(secondList));

    expect(firstList).toHaveBeenCalledTimes(1);
    expect(secondList).toHaveBeenCalledTimes(1);
  });

  it('calls list() again on the next request when the managed collection is empty', async () => {
    const mockList = makeMockList(true /* empty */);
    const mitreDataClient: MitreAttackDataClient = {
      list: mockList,
      getById: jest.fn(),
      getStatus: jest.fn().mockReturnValue({ status: 'ready' }),
    };

    // First call — empty result causes degraded-mode fallback.
    await getJobConfig({
      securityModuleJobs: makeModuleJobs(['test-job']),
      logger,
      ml: mockMl,
      request,
      soClient,
      mitreDataClient,
    });
    // Second call — list() is called again because an empty result is never cached.
    mockJobsFn.mockResolvedValue({ jobs: [makeJobWithCustomSettings()] });
    await getJobConfig({
      securityModuleJobs: makeModuleJobs(['test-job']),
      logger,
      ml: mockMl,
      request,
      soClient,
      mitreDataClient,
    });

    expect(mockList).toHaveBeenCalledTimes(2);
  });
});
