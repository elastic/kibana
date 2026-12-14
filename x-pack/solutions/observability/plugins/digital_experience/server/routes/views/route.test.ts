/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NEVER } from 'rxjs';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { encode } from '@kbn/rison';
import { FILTERS_PARAM_MAX_LENGTH } from '../../../common/filters_param';
import { mobileFiltersParam } from '../../../common/mobile/mobile_filters';
import { encodeOverviewFilters } from '../../../common/overview_filters_param';
import type { SavedView } from '../../../common/saved_views';
import {
  createSavedView,
  deleteSavedView,
  listSavedViews,
  updateSavedView,
} from '../../lib/saved_views/saved_views';
import {
  SAVED_VIEW_DELETE_ENDPOINT,
  SAVED_VIEW_UPDATE_ENDPOINT,
  SAVED_VIEWS_CREATE_ENDPOINT,
  SAVED_VIEWS_LIST_ENDPOINT,
  savedViewsRouteRepository,
} from './route';

jest.mock('../../lib/saved_views/saved_views');

const VIEW: SavedView = { id: 'a', name: 'checkout' };
const savedObjectsClient = { find: jest.fn() };

type Endpoint = keyof typeof savedViewsRouteRepository;

interface Schema {
  safeParse: (value: unknown) => { success: boolean; data?: Record<string, unknown> };
}

const route = (endpoint: Endpoint) => savedViewsRouteRepository[endpoint];

const runHandler = (endpoint: Endpoint, params?: unknown) => {
  const handler = route(endpoint).handler as unknown as (resources: unknown) => Promise<unknown>;
  return handler({
    params,
    context: {
      core: Promise.resolve({
        savedObjects: { client: savedObjectsClient },
        // The route guard reads the `digitalExperience.enabled` flag before the handler runs.
        featureFlags: { getBooleanValue: async () => true },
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

/** The schema of a part of a route's params: its `body` or `path`. */
const schemaOf = (endpoint: Endpoint, part: 'body' | 'path'): Schema =>
  (route(endpoint) as unknown as { params: { shape: Record<string, Schema> } }).params.shape[part];

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(listSavedViews).mockResolvedValue([VIEW]);
  jest.mocked(createSavedView).mockResolvedValue(VIEW);
  jest.mocked(updateSavedView).mockResolvedValue(VIEW);
  jest.mocked(deleteSavedView).mockResolvedValue(undefined);
});

describe('the saved views routes', () => {
  it('list the views of the space with the user’s own client', async () => {
    await expect(runHandler(SAVED_VIEWS_LIST_ENDPOINT)).resolves.toEqual({ views: [VIEW] });

    expect(listSavedViews).toHaveBeenCalledWith(savedObjectsClient);
  });

  it('save a view, and save it again under its id', async () => {
    const body = { name: 'checkout', kuery: 'a: b', percentile: '95' };

    await runHandler(SAVED_VIEWS_CREATE_ENDPOINT, { body });
    await runHandler(SAVED_VIEW_UPDATE_ENDPOINT, { path: { id: 'a' }, body });

    expect(createSavedView).toHaveBeenCalledWith(savedObjectsClient, body);
    expect(updateSavedView).toHaveBeenCalledWith(savedObjectsClient, 'a', body);
  });

  it('delete a view, and say which', async () => {
    await expect(runHandler(SAVED_VIEW_DELETE_ENDPOINT, { path: { id: 'a' } })).resolves.toEqual({
      id: 'a',
    });

    expect(deleteSavedView).toHaveBeenCalledWith(savedObjectsClient, 'a');
  });

  it.each([undefined, 'mobileOverview', 'mobileCrashes'])(
    'rejects invalid KQL on %s with a 400 and saves nothing',
    async (tab) => {
      const body = { name: 'broken', tab, kuery: 'user_agent.name: (Chrome' };

      await expect(runHandler(SAVED_VIEWS_CREATE_ENDPOINT, { body })).rejects.toMatchObject({
        isBoom: true,
        output: { statusCode: 400 },
      });
      await expect(
        runHandler(SAVED_VIEW_UPDATE_ENDPOINT, { path: { id: 'a' }, body })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(createSavedView).not.toHaveBeenCalled();
      expect(updateSavedView).not.toHaveBeenCalled();
    }
  );

  it('are internal, and need the read privilege to list and the manage one to change', () => {
    const endpoints: Endpoint[] = [
      SAVED_VIEWS_LIST_ENDPOINT,
      SAVED_VIEWS_CREATE_ENDPOINT,
      SAVED_VIEW_UPDATE_ENDPOINT,
      SAVED_VIEW_DELETE_ENDPOINT,
    ];
    const settingsOf = (endpoint: Endpoint) =>
      route(endpoint) as unknown as { options: unknown; security: unknown };

    endpoints.forEach((endpoint) =>
      expect(settingsOf(endpoint).options).toEqual({ access: 'internal' })
    );
    expect(settingsOf(SAVED_VIEWS_LIST_ENDPOINT).security).toEqual({
      authz: { requiredPrivileges: ['read_digital_experience'] },
    });
    endpoints.slice(1).forEach((endpoint) =>
      expect(settingsOf(endpoint).security).toEqual({
        authz: { requiredPrivileges: ['manage_digital_experience'] },
      })
    );
  });
});

describe('the body of a view', () => {
  const body = () => schemaOf(SAVED_VIEWS_CREATE_ENDPOINT, 'body');
  const isValid = (view: Record<string, unknown>) => body().safeParse(view).success;
  const filters = encodeOverviewFilters({ browser: [{ value: 'Chrome', exclude: false }] });
  const facets = encode({ browser: [{ value: 'Safari', exclude: true }] });
  const errorFacets = encode({ errorType: [{ value: 'TypeError', exclude: true }] });
  const networkFacets = encode({ method: [{ value: 'POST', exclude: false }] });
  const page = encodeOverviewFilters({ pageUrl: [{ value: '/cart', exclude: false }] });
  const mobileFilters = mobileFiltersParam.encode({ release: [{ value: '1.2', exclude: true }] });

  it.each([
    { tab: 'errors', filters: page, kuery: 'a: b', errorFacets },
    { tab: 'network', filters, networkFacets },
    { tab: 'errors' },
    { tab: 'network' },
    { tab: 'mobileOverview' },
    { tab: 'mobileCrashes' },
    { name: 'Freezes', tab: 'mobileCrashes', crashKind: 'freezes' },
    { tab: 'mobileOverview', mobileFilters, kuery: 'a: b' },
    { tab: 'mobileCrashes', mobileFilters, kuery: 'a: b', rangeFrom: 'now-1h', rangeTo: 'now' },
  ])('preserves $tab views on create and update #%#', (state) => {
    const view = { name: 'a', ...state };
    for (const endpoint of [SAVED_VIEWS_CREATE_ENDPOINT, SAVED_VIEW_UPDATE_ENDPOINT] as const) {
      expect(schemaOf(endpoint, 'body').safeParse(view).data).toEqual(view);
    }
  });

  it.each([
    { tab: 'other' },
    { mobileFilters },
    { sessions: encode({ version: 1 }), mobileFilters },
    { tab: 'network', mobileFilters },
    { tab: 'errors', crashKind: 'freezes' },
    { tab: 'mobileOverview', crashKind: 'freezes' },
    { tab: 'mobileOverview', filters },
    { tab: 'mobileOverview', errorFacets },
    { tab: 'mobileCrashes', networkFacets },
    { tab: 'mobileOverview', sessions: encode({ version: 1 }) },
    { tab: 'mobileCrashes', percentile: '95' },
    { tab: 'mobileCrashes', crashKind: 'crashes' },
    { tab: 'mobileCrashes', rangeFrom: 'now-1h' },
    { tab: 'mobileCrashes', mobileFilters: filters },
    { tab: 'mobileOverview', mobileFilters: 'broken' },
    { tab: 'mobileOverview', mobileFilters: 'x'.repeat(FILTERS_PARAM_MAX_LENGTH + 1) },
    {
      tab: 'mobileOverview',
      mobileFilters: mobileFiltersParam.encode({ osVersion: [{ value: 'iOS', exclude: false }] }),
    },
    { errorFacets },
    { networkFacets },
    { tab: 'errors', networkFacets },
    { tab: 'network', errorFacets },
    { tab: 'network', networkFacets: errorFacets },
    { tab: 'errors', errorFacets: 'bad' },
    { tab: 'network', networkFacets: 'x'.repeat(8193) },
    { tab: 'errors', sessions: encode({ version: 1 }) },
    { tab: 'network', kuery: 'a: b' },
    { tab: 'errors', percentile: '90' },
    { tab: 'network', filters: page },
    {
      tab: 'errors',
      filters: encodeOverviewFilters({ pageContains: [{ value: 'x', exclude: true }] }),
    },
  ])('rejects invalid or mixed tab fields #%#', (state) => {
    expect(isValid({ name: 'a', ...state })).toBe(false);
  });

  it('keeps versioned Sessions filters on create and update, separate from Overview', () => {
    const sessions = encode({ version: 1, search: 'a: (', facets, os: 'Linux', withReplay: true });
    const view = { name: 'a', sessions, rangeFrom: 'now-1h', rangeTo: 'now' };
    for (const endpoint of [SAVED_VIEWS_CREATE_ENDPOINT, SAVED_VIEW_UPDATE_ENDPOINT] as const) {
      expect(schemaOf(endpoint, 'body').safeParse(view).data).toEqual(view);
    }
    expect(isValid({ ...view, filters })).toBe(false);
    expect(isValid({ ...view, kuery: 'a: b' })).toBe(false);
    expect(isValid({ ...view, percentile: '95' })).toBe(false);
  });

  it.each([
    'invalid',
    encode({}),
    encode({ version: 2 }),
    encode({ version: 1, search: 'x'.repeat(257) }),
    encode({ version: 1, country: 'x'.repeat(17) }),
    encode({ version: 1, duration: '5m' }),
    encode({ version: 1, withReplay: 'yes' }),
    encode({ version: 1, page: 5 }),
    encode({ version: 1, sortField: 'start_time' }),
    encode({ version: 1, facets: 'invalid' }),
    encode({ version: 1, browser: 'Chrome', facets }),
  ])('rejects invalid or conflicting Sessions filters #%#', (sessions) => {
    expect(isValid({ name: 'a', sessions })).toBe(false);
  });

  it('takes a name and what the Overview’s routes take', () => {
    expect(isValid({ name: 'a' })).toBe(true);
    expect(
      isValid({
        name: 'checkout in Germany',
        description: 'The page loads of /checkout',
        filters,
        kuery: 'user_agent.name : "Chrome"',
        percentile: '95',
        rangeFrom: 'now-7d',
        rangeTo: 'now',
      })
    ).toBe(true);
  });

  it('trims the name, and needs one', () => {
    expect(body().safeParse({ name: '  a  ' }).data?.name).toBe('a');
    expect(isValid({})).toBe(false);
    expect(isValid({ name: '   ' })).toBe(false);
    expect(isValid({ name: 'x'.repeat(256) })).toBe(true);
    expect(isValid({ name: 'x'.repeat(257) })).toBe(false);
  });

  it('bounds the description, the query and the time range', () => {
    expect(isValid({ name: 'a', description: 'x'.repeat(1025) })).toBe(false);
    expect(isValid({ name: 'a', kuery: 'x'.repeat(2049) })).toBe(false);
    expect(isValid({ name: 'a', kuery: '' })).toBe(false);
    expect(isValid({ name: 'a', rangeFrom: 'x'.repeat(129), rangeTo: 'now' })).toBe(false);
  });

  it('takes the filters like the Overview’s routes, and rejects what they would repair', () => {
    expect(isValid({ name: 'a', filters: 'not rison ((' })).toBe(false);
    expect(
      isValid({
        name: 'a',
        filters: encode([
          { meta: { key: 'browser', type: 'phrases', params: ['Chrome', 'Chrome'] } },
        ]),
      })
    ).toBe(false);
  });

  it('takes the percentiles the Overview offers only', () => {
    ['50', '75', '90', '95', '99'].forEach((percentile) =>
      expect(isValid({ name: 'a', percentile })).toBe(true)
    );
    expect(isValid({ name: 'a', percentile: '42' })).toBe(false);
  });

  it('keeps a whole time range or none', () => {
    expect(isValid({ name: 'a', rangeFrom: 'now-7d' })).toBe(false);
    expect(isValid({ name: 'a', rangeTo: 'now' })).toBe(false);
    expect(isValid({ name: 'a', rangeFrom: 'now-7d', rangeTo: 'now' })).toBe(true);
  });
});

describe('the id of a view', () => {
  it('is a bounded, non-empty path param', () => {
    const path = schemaOf(SAVED_VIEW_DELETE_ENDPOINT, 'path');

    expect(path.safeParse({ id: 'a' }).success).toBe(true);
    expect(path.safeParse({ id: '' }).success).toBe(false);
    // The bound of a saved object id, not the longest name.
    expect(path.safeParse({ id: 'x'.repeat(512) }).success).toBe(true);
    expect(path.safeParse({ id: 'x'.repeat(513) }).success).toBe(false);
  });
});
