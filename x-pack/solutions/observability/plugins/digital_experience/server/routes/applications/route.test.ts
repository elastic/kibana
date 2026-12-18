/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NEVER } from 'rxjs';
import { MOBILE_SESSIONS_READ_PATTERN } from '../../../common/sessions';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { createDigitalExperienceTracedEsClient } from '../../lib/create_digital_experience_traced_es_client';
import { getClassicApplications } from './classic/get_classic_applications';
import { hasPartialReadAccess } from './get_partial_access';
import { getMobileApplications } from './mobile/get_mobile_applications';
import { getSessionsApplications } from './otel/get_sessions_applications';
import { APPLICATIONS_ENDPOINT, applicationsRouteRepository } from './route';
import { getScoredSummariesReach } from '../../lib/helpers/get_summaries_reach_for';

jest.mock('./classic/get_classic_applications');
jest.mock('./otel/get_sessions_applications');
jest.mock('./get_partial_access');
jest.mock('./mobile/get_mobile_applications');
jest.mock('./classic/create_apm_event_client');
jest.mock('../../lib/create_digital_experience_traced_es_client');
jest.mock('../../lib/helpers/get_summaries_reach_for');

// No saved Apdex threshold: every application has the default.
const savedObjectsClient = {
  getCurrentNamespace: () => undefined,
  bulkGet: jest.fn(async (objects: Array<{ type: string; id: string }>) => ({
    saved_objects: objects.map(({ type, id }) => ({
      type,
      id,
      error: { statusCode: 404, error: 'Not Found', message: 'Not found' },
    })),
  })),
};
const LOCAL_REACH = { until: 2, lagThresholdMs: 1, from: 0, summarizedFrom: null };

const mockedPartialAccess = jest.mocked(hasPartialReadAccess);
const mockedClassic = jest.mocked(getClassicApplications);
const mockedTracedEsClient = jest.mocked(createDigitalExperienceTracedEsClient);
const tracedEsClient = {} as TracedElasticsearchClient;

const START = '2021-01-18T12:00:00.000Z';
const END = '2021-01-18T13:00:00.000Z';
const mockedOtel = jest.mocked(getSessionsApplications);

const runHandler = ({
  isServerless,
  query = { start: START, end: END, timeZone: 'UTC' },
  withApmDataAccess = true,
  isUxEnabled = !isServerless,
}: {
  isServerless: boolean;
  query?: { start: string; end: string; environment?: string; timeZone: string };
  withApmDataAccess?: boolean;
  isUxEnabled?: boolean;
}) => {
  const context = {
    core: Promise.resolve({
      featureFlags: { getBooleanValue: jest.fn().mockResolvedValue(true) },
      elasticsearch: { client: { asCurrentUser: {}, asInternalUser: {} } },
      savedObjects: { client: savedObjectsClient },
      uiSettings: { client: { get: jest.fn().mockResolvedValue(false) } },
    }),
  };
  const getApmIndices = jest.fn().mockResolvedValue({
    transaction: 'traces-apm*',
    error: 'logs-apm.error-*',
    span: 'traces-apm*',
  });
  const handler = applicationsRouteRepository[APPLICATIONS_ENDPOINT].handler as unknown as (
    resources: unknown
  ) => Promise<{
    applications: unknown[];
    environments: string[];
    partiallyAvailableSources: string[];
    mobileAvailability: string;
  }>;
  const result = handler({
    params: { query },
    context,
    request: { events: { aborted$: NEVER } },
    plugins: { apmDataAccess: withApmDataAccess ? { getApmIndices } : undefined },
    isServerless,
    isUxEnabled,
    logger: loggingSystemMock.createLogger(),
    isCrossProjectSearch: () => false,
    // No task manager, so no summaries coverage: the mobile comparisons are left out
    getSessionsServices: async () => ({ taskManager: undefined }),
  });
  return { result, getApmIndices };
};

describe('GET /internal/digital_experience/applications', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedPartialAccess.mockResolvedValue(false);
    mockedTracedEsClient.mockReturnValue(tracedEsClient);
    mockedOtel.mockResolvedValue({
      applications: [],
      environments: ['production'],
      pageLoadsOverTime: [],
      sessionsOverTime: [],
    });
    mockedClassic.mockResolvedValue({
      applications: [],
      environments: ['staging'],
      pageLoadsOverTime: [],
      sessionsOverTime: null,
    });
    jest.mocked(getMobileApplications).mockResolvedValue({ applications: [], environments: [] });
    jest.mocked(getScoredSummariesReach).mockResolvedValue(LOCAL_REACH);
  });

  it("scores the web applications on the score's reach, and reads their thresholds from the space's settings", async () => {
    await runHandler({ isServerless: false }).result;

    const [[{ summaries, getApdexThresholds }]] = mockedOtel.mock.calls;
    // The score's reach, which with remote clusters also needs where their summaries start.
    expect(getScoredSummariesReach).toHaveBeenCalledWith(expect.objectContaining({ esClient: {} }));
    await expect(summaries).resolves.toBe(LOCAL_REACH);

    const thresholdOf = await getApdexThresholds(['shop-web']);
    expect(savedObjectsClient.bulkGet).toHaveBeenCalledWith([
      expect.objectContaining({ type: 'digital-experience-application-settings' }),
    ]);
    expect(thresholdOf('shop-web')).toEqual({ thresholdMs: 3000, isDefault: true });
  });

  it('queries the mobile source, on serverless too', async () => {
    jest.mocked(getMobileApplications).mockResolvedValue({
      applications: [
        {
          serviceName: 'shop-mobile',
          source: 'otel',
          applicationType: 'mobile',
          platforms: ['android'],
          environments: [],
          latestRelease: '1.0.0',
          sessions: { count: 3 },
          users: { count: 2 },
          crashFreeSessions: { value: null, previous: null, delta: null },
          experienceScore: { value: null, previous: null, delta: null },
          experienceCounts: { good: 0, tolerating: 0, frustrated: 0 },
          errorRate: 0.5,
          lastSeen: null,
        },
      ],
      environments: [],
    });

    const response = await runHandler({ isServerless: true }).result;

    expect(jest.mocked(getMobileApplications)).toHaveBeenCalledWith(
      expect.objectContaining({ start: Date.parse(START), end: Date.parse(END) })
    );
    expect(response.applications).toHaveLength(1);
  });

  it('queries both sources on stateful', async () => {
    await runHandler({ isServerless: false }).result;

    expect(mockedOtel).toHaveBeenCalledTimes(1);
    expect(mockedClassic).toHaveBeenCalledTimes(1);
  });

  it('passes the environment to both sources and returns every environment', async () => {
    const response = await runHandler({
      isServerless: false,
      query: { start: START, end: END, environment: 'production', timeZone: 'UTC' },
    }).result;

    expect(mockedOtel).toHaveBeenCalledWith(expect.objectContaining({ environment: 'production' }));
    expect(mockedClassic).toHaveBeenCalledWith(
      expect.objectContaining({ environment: 'production' })
    );
    expect(response.environments).toEqual(['production', 'staging']);
  });

  it('converts the ISO range to epoch milliseconds for both sources', async () => {
    await runHandler({ isServerless: false }).result;

    expect(mockedOtel).toHaveBeenCalledWith(
      expect.objectContaining({ start: Date.parse(START), end: Date.parse(END) })
    );
    expect(mockedClassic).toHaveBeenCalledWith(
      expect.objectContaining({ start: Date.parse(START), end: Date.parse(END) })
    );
  });

  it('searches the sessions index as the current user, cancelled with the request', async () => {
    await runHandler({ isServerless: false }).result;

    expect(mockedTracedEsClient).toHaveBeenCalledWith(
      expect.objectContaining({ client: {}, abortSignal: expect.any(AbortSignal) })
    );
    expect(mockedOtel).toHaveBeenCalledWith(expect.objectContaining({ tracedEsClient }));
  });

  it('passes the time zone to both sources', async () => {
    await runHandler({
      isServerless: false,
      query: { start: START, end: END, timeZone: 'America/New_York' },
    }).result;

    expect(mockedOtel).toHaveBeenCalledWith(
      expect.objectContaining({
        histogram: expect.objectContaining({ timeZone: 'America/New_York' }),
      })
    );
    expect(mockedClassic).toHaveBeenCalledWith(
      expect.objectContaining({
        histogram: expect.objectContaining({ timeZone: 'America/New_York' }),
      })
    );
  });

  it('skips Classic without the APM data access plugin', async () => {
    const response = await runHandler({ isServerless: false, withApmDataAccess: false }).result;

    expect(mockedOtel).toHaveBeenCalledTimes(1);
    expect(mockedClassic).not.toHaveBeenCalled();
    expect(response.environments).toEqual(['production']);
  });

  it('skips Classic without the ux plugin, as the browser then offers no Classic RUM rows', async () => {
    const response = await runHandler({ isServerless: false, isUxEnabled: false }).result;

    expect(mockedClassic).not.toHaveBeenCalled();
    expect(response.environments).toEqual(['production']);
  });

  it('never queries the Classic indices on serverless', async () => {
    const { result, getApmIndices } = runHandler({ isServerless: true });
    await result;

    expect(mockedOtel).toHaveBeenCalledTimes(1);
    expect(mockedClassic).not.toHaveBeenCalled();
    expect(getApmIndices).not.toHaveBeenCalled();
  });

  it('reads the APM indices once and checks the access of every source', async () => {
    mockedPartialAccess.mockResolvedValue(true);

    const { result, getApmIndices } = runHandler({ isServerless: false });
    const response = await result;

    expect(mockedPartialAccess).toHaveBeenCalledTimes(3);
    const [[otelCheck], [classicCheck], [mobileCheck]] = mockedPartialAccess.mock.calls;
    await expect(otelCheck.getIndices()).resolves.toEqual([
      'digital-experience-sessions-browser-*',
    ]);
    expect(otelCheck.ignoredPatterns).toBeUndefined();
    await expect(classicCheck.getIndices()).resolves.toEqual([
      'traces-apm*',
      'logs-apm.error-*',
      'traces-apm*',
    ]);
    expect(classicCheck.ignoredPatterns).toEqual(['logs-*.otel-*', 'traces-*.otel-*']);
    await expect(mobileCheck.getIndices()).resolves.toEqual([MOBILE_SESSIONS_READ_PATTERN]);
    expect(getApmIndices).toHaveBeenCalledTimes(1);
    expect(response.partiallyAvailableSources).toEqual(['otel', 'classic']);
    // Mobile applications read the mobile session summaries, but aren't a source.
    expect(response.mobileAvailability).toBe('partial');
  });

  it('checks only the sessions and mobile access on serverless', async () => {
    mockedPartialAccess.mockResolvedValue(false);

    const response = await runHandler({ isServerless: true }).result;

    expect(mockedPartialAccess).toHaveBeenCalledTimes(2);
    expect(response.partiallyAvailableSources).toEqual([]);
  });

  it('requires the Digital Experience and APM privileges, like the app', () => {
    const { security } = applicationsRouteRepository[APPLICATIONS_ENDPOINT];

    expect(security).toEqual({
      authz: { requiredPrivileges: ['read_digital_experience', 'apm'] },
    });
  });

  it('validates that the range starts before it ends', () => {
    const { params } = applicationsRouteRepository[APPLICATIONS_ENDPOINT];
    const schema = params as unknown as {
      shape: { query: { safeParse: (query: unknown) => { success: boolean } } };
    };

    expect(schema.shape.query.safeParse({ start: START, end: END }).success).toBe(true);
    expect(schema.shape.query.safeParse({ start: END, end: END }).success).toBe(false);
    expect(schema.shape.query.safeParse({ start: END, end: START }).success).toBe(false);
  });

  it('accepts every environment the picker lists, up to 1024 characters', () => {
    const { params } = applicationsRouteRepository[APPLICATIONS_ENDPOINT];
    const schema = params as unknown as {
      shape: { query: { safeParse: (query: unknown) => { success: boolean } } };
    };
    const withEnvironment = (length: number) =>
      schema.shape.query.safeParse({ start: START, end: END, environment: 'x'.repeat(length) });

    expect(withEnvironment(1024).success).toBe(true);
    expect(withEnvironment(1025).success).toBe(false);
  });
});
