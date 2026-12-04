/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NEVER } from 'rxjs';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type {
  MobileCrashGroup,
  MobileCrashGroupDetailResponse,
  MobileCrashGroupsResponse,
} from '../../../../common/types/mobile';
import { mobileFiltersParam, type MobileFilters } from '../../../../common/mobile/mobile_filters';
import { hasPartialReadAccess } from '../../applications/get_partial_access';
import { getCrashGroup } from './get_crash_group';
import { getCrashFilterOptions, getCrashGroups, getCrashReleases } from './get_crash_groups';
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
};

const esClient = { esql: { query: jest.fn() } };
const internalEsClient = { indices: { resolveIndex: jest.fn() } };

const runHandler = (query: Record<string, string> = { start: START, end: END }) => {
  const handler = mobileCrashesRouteRepository[MOBILE_CRASH_GROUPS_ENDPOINT].handler as unknown as (
    resources: unknown
  ) => Promise<MobileCrashGroupsResponse>;
  return handler({
    params: { path: { serviceName: 'trailmap-android' }, query },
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
    .mocked(getCrashReleases)
    .mockReset()
    .mockResolvedValue([{ key: '4.2.0', count: 3 }]);
  jest
    .mocked(getCrashFilterOptions)
    .mockReset()
    .mockResolvedValue({
      osNames: [{ key: 'Android', count: 3 }],
      osVersions: [{ key: 'Android 14', count: 3 }],
      networkTypes: [{ key: 'wifi', count: 2 }],
      environments: ['production'],
    });
  jest.mocked(getCrashGroup).mockReset().mockResolvedValue(DETAIL);
  jest.mocked(hasPartialReadAccess).mockReset().mockResolvedValue(false);
});

const SELECTION: MobileFilters = {
  os: [{ value: 'Android', exclude: false }],
  release: [{ value: '4.2.0', exclude: false }],
};
const FILTERS = mobileFiltersParam.encode(SELECTION) ?? '';
const SERVICE_FILTERS = { serviceName: 'trailmap-android', filters: SELECTION };

describe('mobile crash groups route', () => {
  it('queries the crash groups with the filters and the time range', async () => {
    const response = await runHandler({
      start: START,
      end: END,
      environment: 'production',
      filters: FILTERS,
    });

    expect(response).toStrictEqual({
      crashGroups: [GROUP],
      releases: [{ key: '4.2.0', count: 3 }],
      osNames: [{ key: 'Android', count: 3 }],
      osVersions: [{ key: 'Android 14', count: 3 }],
      networkTypes: [{ key: 'wifi', count: 2 }],
      environments: ['production'],
      isPartial: false,
    });
    // The other pickers' options are of the crashes too, with the same search.
    expect(jest.mocked(getCrashFilterOptions)).toHaveBeenCalledWith(
      expect.objectContaining({ filters: SERVICE_FILTERS })
    );
    // The picker's releases are read with the same filters, which drop the release itself.
    expect(jest.mocked(getCrashReleases)).toHaveBeenCalledWith(
      expect.objectContaining({ filters: SERVICE_FILTERS })
    );
    expect(jest.mocked(getCrashGroups)).toHaveBeenCalledWith(
      expect.objectContaining({
        esClient: expect.objectContaining({ client: esClient }),
        filters: SERVICE_FILTERS,
        start: Date.parse(START),
        end: Date.parse(END),
        environment: 'production',
      })
    );
  });

  it('groups the freezes when asked, with every picker of the freezes too', async () => {
    await runHandler({ start: START, end: END, kind: 'freezes' });

    [getCrashGroups, getCrashReleases, getCrashFilterOptions].forEach((get) =>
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

  it("reports partial values when the user can't read every OTel logs and traces index", async () => {
    jest.mocked(hasPartialReadAccess).mockResolvedValue(true);

    const response = await runHandler();

    // The newest release, which marks groups new, also comes from spans.
    expect(response.isPartial).toBe(true);
    await expect(
      jest.mocked(hasPartialReadAccess).mock.calls[0][0].getIndices()
    ).resolves.toStrictEqual(['logs-*.otel-*', 'traces-*.otel-*']);
  });
});

describe('mobile crash group route', () => {
  const runDetailHandler = (fingerprint: string, query: Record<string, string> = {}) => {
    const handler = mobileCrashesRouteRepository[MOBILE_CRASH_GROUP_ENDPOINT]
      .handler as unknown as (resources: unknown) => Promise<MobileCrashGroupDetailResponse>;
    return handler({
      params: {
        path: { serviceName: 'trailmap-android', fingerprint },
        query: { start: START, end: END, filters: FILTERS, ...query },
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
    });
  };

  it("queries the group's detail with its fingerprint and the filters", async () => {
    const response = await runDetailHandler('npe');

    expect(response).toEqual({ ...DETAIL, isPartial: false });
    expect(jest.mocked(getCrashGroup)).toHaveBeenCalledWith(
      expect.objectContaining({
        fingerprint: 'npe',
        filters: SERVICE_FILTERS,
        start: Date.parse(START),
        end: Date.parse(END),
      })
    );
    expect(jest.mocked(getCrashGroup).mock.calls[0][0].crashType).toBeUndefined();
  });

  it("passes the group's type when the app knows it, an empty one as none", async () => {
    await runDetailHandler('npe', { crashType: 'java.lang.NullPointerException' });
    await runDetailHandler('npe', { crashType: '' });

    expect(jest.mocked(getCrashGroup).mock.calls.map(([{ crashType }]) => crashType)).toEqual([
      'java.lang.NullPointerException',
      null,
    ]);
  });

  it("reports partial values when the user can't read every logs and traces index", async () => {
    jest.mocked(hasPartialReadAccess).mockResolvedValue(true);

    const response = await runDetailHandler('npe');

    expect(response.isPartial).toBe(true);
    await expect(
      jest.mocked(hasPartialReadAccess).mock.calls[0][0].getIndices()
    ).resolves.toStrictEqual(['logs-*.otel-*', 'traces-*.otel-*']);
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

  it('bounds the crash type', () => {
    const schema = mobileCrashesRouteRepository[MOBILE_CRASH_GROUP_ENDPOINT].params as unknown as {
      shape: { query: { safeParse: (query: unknown) => { success: boolean } } };
    };
    const isValid = (crashType: string) =>
      schema.shape.query.safeParse({ start: START, end: END, crashType }).success;

    expect(isValid('')).toBe(true);
    expect(isValid('a'.repeat(1024))).toBe(true);
    expect(isValid('a'.repeat(1025))).toBe(false);
  });
});
