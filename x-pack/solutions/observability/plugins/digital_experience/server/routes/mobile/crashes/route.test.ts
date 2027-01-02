/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NEVER } from 'rxjs';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { OTEL_LOGS_INDEX } from '../../../../common/otel_data';
import {
  MOBILE_CRASH_GROUPS_READ_PATTERN,
  MOBILE_SESSIONS_READ_PATTERN,
} from '../../../../common/sessions';
import { mobileFiltersParam, type MobileFilters } from '../../../../common/mobile/mobile_filters';
import type {
  MobileCrashGroup,
  MobileCrashGroupDetailResponse,
  MobileCrashGroupsResponse,
  MobileFilterOptions,
} from '../../../../common/types/mobile';
import { hasPartialReadAccess } from '../../applications/get_partial_access';
import { getCrashGroup } from './get_crash_group';
import { getCrashFilterOptions, getCrashGroups } from './get_crash_groups';
import {
  MOBILE_CRASH_GROUPS_ENDPOINT,
  MOBILE_CRASH_GROUP_ENDPOINT,
  mobileCrashesRouteRepository,
} from './route';

jest.mock('./get_crash_group');
jest.mock('./get_crash_groups');
jest.mock('../../applications/get_partial_access');

const START = '2021-01-18T12:00:00.000Z';
const END = '2021-01-18T13:00:00.000Z';

const GROUP: MobileCrashGroup = {
  fingerprint: 'npe',
  type: 'java.lang.NullPointerException',
  message: 'TrackRecorder is null',
  topFrame: null,
  users: 3,
  events: 4,
  sessions: 3,
  firstSeen: { time: START, release: '4.2.0' },
  lastSeen: { time: END, release: '4.2.0' },
  newInRelease: '4.2.0',
  isJavascript: false,
};

const FILTERS: MobileFilters = {
  os: [{ value: 'Android', exclude: false }],
  release: [{ value: '4.2.0', exclude: false }],
};
const FILTERS_PARAM = mobileFiltersParam.encode(FILTERS) ?? '';

const FILTER_OPTIONS: MobileFilterOptions = {
  release: [{ key: '4.2.0', count: 3 }],
  os: [{ key: 'Android', count: 3 }],
  osVersion: [{ key: 'Android 14', count: 3 }],
  device: [{ key: 'Pixel 8', count: 3 }],
  network: [{ key: 'wifi', count: 3 }],
  country: [],
  screen: [],
};

const esClient = { esql: { query: jest.fn() } };
const internalEsClient = { indices: { resolveIndex: jest.fn() } };

const runHandler = (
  query: Record<string, string> = { start: START, end: END },
  savedObjects?: { client: { get: jest.Mock } }
) => {
  const handler = mobileCrashesRouteRepository[MOBILE_CRASH_GROUPS_ENDPOINT].handler as unknown as (
    resources: unknown
  ) => Promise<MobileCrashGroupsResponse>;
  return handler({
    params: { path: { serviceName: 'trailmap-android' }, query },
    context: {
      core: Promise.resolve({
        elasticsearch: { client: { asCurrentUser: esClient, asInternalUser: internalEsClient } },
        featureFlags: { getBooleanValue: jest.fn().mockResolvedValue(true) },
        ...(savedObjects ? { savedObjects } : {}),
      }),
    },
    request: { events: { aborted$: NEVER } },
    plugins: {},
    isServerless: false,
    isUxEnabled: true,
    logger: loggingSystemMock.createLogger(),
    getSessionsServices: async () => ({ taskManager: undefined }),
    isCrossProjectSearch: () => false,
  });
};

const DETAIL: Omit<MobileCrashGroupDetailResponse, 'isPartial'> = {
  latestCrash: null,
  releases: { top: [{ key: '4.2.0', count: 4 }], other: 0 },
  osVersions: { top: [], other: 4 },
  deviceModels: { top: [], other: 4 },
  beforeCrash: [],
};

beforeEach(() => {
  jest.mocked(getCrashGroups).mockReset().mockResolvedValue([GROUP]);
  jest
    .mocked(getCrashFilterOptions)
    .mockReset()
    .mockResolvedValue({ filterOptions: FILTER_OPTIONS, environments: ['production'] });
  jest.mocked(getCrashGroup).mockReset().mockResolvedValue(DETAIL);
  jest.mocked(hasPartialReadAccess).mockReset().mockResolvedValue(false);
});

describe('mobile crash groups route', () => {
  it('queries the crash groups with the filters and the time range', async () => {
    const response = await runHandler({
      start: START,
      end: END,
      environment: 'production',
      filters: FILTERS_PARAM,
    });

    expect(response).toStrictEqual({
      crashGroups: [GROUP],
      filterOptions: FILTER_OPTIONS,
      environments: ['production'],
      isPartial: false,
    });
    // The pickers' options are of the crashes too, with the same search.
    expect(jest.mocked(getCrashFilterOptions)).toHaveBeenCalledWith(
      expect.objectContaining({ filters: { serviceName: 'trailmap-android', filters: FILTERS } })
    );
    expect(jest.mocked(getCrashGroups)).toHaveBeenCalledWith(
      expect.objectContaining({
        esClient: expect.objectContaining({ client: esClient }),
        filters: { serviceName: 'trailmap-android', filters: FILTERS },
        start: Date.parse(START),
        end: Date.parse(END),
        environment: 'production',
        // No task manager, so how far back the summaries go is unknown
        summariesFrom: null,
      })
    );
  });

  it('narrows the groups and their pickers by the KQL query, translated', async () => {
    await runHandler({ start: START, end: END, kuery: 'kind : "crash"' });

    const kuery = expect.objectContaining({ bool: expect.anything() });
    expect(jest.mocked(getCrashGroups).mock.calls[0][0].filters.kuery).toEqual(kuery);
    expect(jest.mocked(getCrashFilterOptions).mock.calls[0][0].filters.kuery).toEqual(kuery);
  });

  it('reads the summaries of the remote clusters the space searches, and checks the access to this cluster only', async () => {
    const get = jest.fn().mockResolvedValue({
      attributes: { useAllRemoteClusters: true, selectedRemoteClusters: [] },
    });

    await runHandler({ start: START, end: END }, { client: { get } });

    for (const read of [getCrashGroups, getCrashFilterOptions]) {
      expect(jest.mocked(read)).toHaveBeenCalledWith(
        expect.objectContaining({
          indices: expect.objectContaining({
            mobileCrashGroups: `${MOBILE_CRASH_GROUPS_READ_PATTERN},*:${MOBILE_CRASH_GROUPS_READ_PATTERN}`,
            logs: 'logs-*.otel-*,*:logs-*.otel-*',
          }),
        })
      );
    }
    // No comparison with the previous period is read with remote clusters.
    expect(jest.mocked(getCrashGroups)).toHaveBeenCalledWith(
      expect.objectContaining({ summariesFrom: null })
    );
    await expect(
      jest.mocked(hasPartialReadAccess).mock.calls[0][0].getIndices()
    ).resolves.toStrictEqual([MOBILE_SESSIONS_READ_PATTERN, MOBILE_CRASH_GROUPS_READ_PATTERN]);
  });

  it('groups the freezes when asked, with every picker of the freezes too', async () => {
    await runHandler({ start: START, end: END, kind: 'freezes' });

    [getCrashGroups, getCrashFilterOptions].forEach((get) =>
      expect(jest.mocked(get)).toHaveBeenCalledWith(expect.objectContaining({ kind: 'freezes' }))
    );
  });

  it('takes crashes or freezes only', () => {
    const schema = mobileCrashesRouteRepository[MOBILE_CRASH_GROUPS_ENDPOINT].params as unknown as {
      shape: { query: { safeParse: (query: unknown) => { success: boolean } } };
    };
    const isValid = (query: Record<string, string>) =>
      schema.shape.query.safeParse({ start: START, end: END, ...query }).success;

    expect(isValid({})).toBe(true);
    expect(isValid({ kind: 'crashes' })).toBe(true);
    expect(isValid({ kind: 'freezes' })).toBe(true);
    expect(isValid({ kind: 'errors' })).toBe(false);
    expect(isValid({ start: END, end: START, kind: 'freezes' })).toBe(false);
  });

  it("reports partial values and no new group when the user can't read a summaries index", async () => {
    jest
      .mocked(hasPartialReadAccess)
      .mockImplementation(async ({ getIndices }) =>
        (await getIndices()).includes(MOBILE_CRASH_GROUPS_READ_PATTERN)
      );

    const response = await runHandler();

    expect(response.isPartial).toBe(true);
    // An unreadable summaries index could hide a group's older releases, so none is new.
    expect(response.crashGroups).toEqual([{ ...GROUP, newInRelease: null }]);
    const indices = await Promise.all(
      jest.mocked(hasPartialReadAccess).mock.calls.map(([{ getIndices }]) => getIndices())
    );
    expect(indices).toStrictEqual([
      [MOBILE_SESSIONS_READ_PATTERN, MOBILE_CRASH_GROUPS_READ_PATTERN],
      [OTEL_LOGS_INDEX],
    ]);
  });

  it("reports partial values but keeps the new groups when the user can't read the logs only", async () => {
    jest
      .mocked(hasPartialReadAccess)
      .mockImplementation(async ({ getIndices }) => (await getIndices()).includes(OTEL_LOGS_INDEX));

    const response = await runHandler();

    // The logs only hold the groups' messages and frames.
    expect(response.isPartial).toBe(true);
    expect(response.crashGroups).toEqual([GROUP]);
  });
});

describe('mobile crash group route', () => {
  const runDetailHandler = (fingerprint: string, query: Record<string, string> = {}) => {
    const handler = mobileCrashesRouteRepository[MOBILE_CRASH_GROUP_ENDPOINT]
      .handler as unknown as (resources: unknown) => Promise<MobileCrashGroupDetailResponse>;
    return handler({
      params: {
        path: { serviceName: 'trailmap-android', fingerprint },
        query: { start: START, end: END, filters: FILTERS_PARAM, ...query },
      },
      context: {
        core: Promise.resolve({
          elasticsearch: { client: { asCurrentUser: esClient, asInternalUser: internalEsClient } },
          featureFlags: { getBooleanValue: jest.fn().mockResolvedValue(true) },
        }),
      },
      request: { events: { aborted$: NEVER } },
      plugins: {},
      isServerless: false,
      isUxEnabled: true,
      logger: loggingSystemMock.createLogger(),
      isCrossProjectSearch: () => false,
    });
  };

  it("queries the group's detail with its fingerprint and the filters", async () => {
    const response = await runDetailHandler('npe');

    expect(response).toEqual({ ...DETAIL, isPartial: false });
    expect(jest.mocked(getCrashGroup)).toHaveBeenCalledWith(
      expect.objectContaining({
        fingerprint: 'npe',
        filters: { serviceName: 'trailmap-android', filters: FILTERS },
        start: Date.parse(START),
        end: Date.parse(END),
      })
    );
  });

  it("reports partial values when the user can't read every logs and traces index", async () => {
    jest.mocked(hasPartialReadAccess).mockResolvedValue(true);

    const response = await runDetailHandler('npe');

    expect(response.isPartial).toBe(true);
    await expect(
      jest.mocked(hasPartialReadAccess).mock.calls[0][0].getIndices()
    ).resolves.toStrictEqual([
      MOBILE_CRASH_GROUPS_READ_PATTERN,
      'logs-*.otel-*',
      'traces-*.otel-*',
    ]);
  });

  it("reads a freeze group's detail when asked, and takes crashes or freezes only", async () => {
    await runDetailHandler('anr', { kind: 'freezes' });

    expect(jest.mocked(getCrashGroup)).toHaveBeenCalledWith(
      expect.objectContaining({ fingerprint: 'anr', kind: 'freezes' })
    );
    const schema = mobileCrashesRouteRepository[MOBILE_CRASH_GROUP_ENDPOINT].params as unknown as {
      shape: { query: { safeParse: (query: unknown) => { success: boolean } } };
    };
    expect(schema.shape.query.safeParse({ start: START, end: END, kind: 'errors' }).success).toBe(
      false
    );
  });

  it('bounds the fingerprint', () => {
    const schema = mobileCrashesRouteRepository[MOBILE_CRASH_GROUP_ENDPOINT].params as unknown as {
      shape: { path: { safeParse: (path: unknown) => { success: boolean } } };
    };
    const isValid = (fingerprint: string) =>
      schema.shape.path.safeParse({ serviceName: 'trailmap-android', fingerprint }).success;

    expect(isValid('a'.repeat(64))).toBe(true);
    expect(isValid('')).toBe(false);
    expect(isValid('a'.repeat(257))).toBe(false);
  });
});
