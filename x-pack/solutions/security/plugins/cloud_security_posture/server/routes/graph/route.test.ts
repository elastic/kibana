/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock, httpServiceMock } from '@kbn/core/server/mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { AI_SUMMARY_EVENT_ACTION, buildAiSummaryVariantFilter } from '@kbn/entity-store/common';
import { GRAPH_ROUTE_PATH } from '../../../common/constants';
import { defineGraphRoute } from './route';
import { getGraph } from './v1';
import type { AiSummaryReader } from './types';

jest.mock('./v1');

const mockedGetGraph = getGraph as jest.MockedFunction<typeof getGraph>;

const ORIGIN_ENTITY_ID = 'user:origin@corp.example';
const SECURITY_SOLUTION_PRIVILEGE_ACTION = 'api:securitySolution';
const ENTITY_ANALYTICS_PRIVILEGE_ACTION = 'api:securitySolution-entity-analytics';

interface SetupOptions {
  hasEnterprise?: boolean;
  /** Kibana API actions the user holds; defaults to both required ones. */
  grantedActions?: string[];
  privilegeCheckError?: Error;
  /** `null` omits `entityIds` from the request. */
  entityIds?: Array<{ id: string; isOrigin: boolean }> | null;
  /** `null` omits `originEventIds` from the request. */
  originEventIds?: Array<{ id: string; isAlert: boolean }> | null;
  /** `null` omits `entityViewMode` from the request; defaults to `single`. */
  entityViewMode?: 'single' | 'resolved' | null;
  /** `null` omits `includeOriginDetails` from the request; defaults to `true`. */
  includeOriginDetails?: boolean | null;
}

const setup = ({
  hasEnterprise = true,
  grantedActions = [SECURITY_SOLUTION_PRIVILEGE_ACTION, ENTITY_ANALYTICS_PRIVILEGE_ACTION],
  privilegeCheckError,
  entityIds = [{ id: ORIGIN_ENTITY_ID, isOrigin: true }],
  originEventIds = null,
  entityViewMode = 'single',
  includeOriginDetails = true,
}: SetupOptions = {}) => {
  const router = httpServiceMock.createRouter();
  defineGraphRoute(router as any);
  const { handler } = router.versioned.getRoute('post', GRAPH_ROUTE_PATH).versions['1'];

  const logger = loggingSystemMock.createLogger();
  const asCurrentUser = { name: 'asCurrentUser' };
  const asInternalUser = { name: 'asInternalUser' };
  const getLatestByEntityId = jest.fn().mockResolvedValue(null);
  const createEntityMetadataClient = jest.fn().mockReturnValue({ getLatestByEntityId });
  const checkPrivileges = jest.fn(async ({ kibana }: { kibana: string[] }) => {
    if (privilegeCheckError) throw privilegeCheckError;
    return { hasAllRequested: kibana.every((action) => grantedActions.includes(action)) };
  });
  const checkPrivilegesDynamicallyWithRequest = jest.fn().mockReturnValue(checkPrivileges);
  const hasAtLeast = jest.fn((level: string) =>
    level === 'enterprise' ? hasEnterprise : level === 'platinum'
  );

  const context = {
    csp: Promise.resolve({
      logger,
      esClient: { asCurrentUser, asInternalUser },
      entityStore: { createEntityMetadataClient },
      security: {
        authz: {
          actions: { api: { get: (privilege: string) => `api:${privilege}` } },
          checkPrivilegesDynamicallyWithRequest,
        },
      },
    }),
    licensing: Promise.resolve({ license: { hasAtLeast } }),
    core: Promise.resolve({ uiSettings: { client: { get: jest.fn().mockResolvedValue(false) } } }),
  };

  // The route resolves the active space from `request.spaceId`, not from the spaces plugin.
  const request = Object.assign(
    httpServerMock.createKibanaRequest({
      body: {
        ...(entityViewMode != null ? { entityViewMode } : {}),
        ...(includeOriginDetails != null ? { includeOriginDetails } : {}),
        query: {
          start: 'now-1d',
          end: 'now',
          ...(entityIds ? { entityIds } : {}),
          ...(originEventIds ? { originEventIds } : {}),
        },
      },
    }),
    { spaceId: Promise.resolve('my-space') }
  );
  const response = httpServerMock.createResponseFactory();

  const invoke = () => handler(context as any, request as any, response);
  const passedReader = (): AiSummaryReader | undefined =>
    mockedGetGraph.mock.calls[0]?.[0].aiSummaryReader;
  const passedIsResolvedMode = (): boolean | undefined =>
    mockedGetGraph.mock.calls[0]?.[0].isResolvedMode;
  const passedIncludeOriginDetails = (): boolean | undefined =>
    mockedGetGraph.mock.calls[0]?.[0].includeOriginDetails;

  return {
    invoke,
    passedReader,
    passedIsResolvedMode,
    passedIncludeOriginDetails,
    response,
    request,
    logger,
    asCurrentUser,
    asInternalUser,
    createEntityMetadataClient,
    getLatestByEntityId,
    checkPrivileges,
    checkPrivilegesDynamicallyWithRequest,
  };
};

describe('graph route AI summary gating', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedGetGraph.mockResolvedValue({ nodes: [], edges: [], messages: [] });
  });

  it('passes a reader when the license, the privilege and an origin entity are all present', async () => {
    const { invoke, passedReader, response } = setup();

    await invoke();

    expect(passedReader()).toEqual(expect.any(Function));
    expect(response.ok).toHaveBeenCalledTimes(1);
  });

  it('does not read a summary at all when the request does not include the origin details', async () => {
    const { invoke, passedReader, checkPrivilegesDynamicallyWithRequest, response } = setup({
      includeOriginDetails: null,
    });

    await invoke();

    expect(passedReader()).toBeUndefined();
    expect(checkPrivilegesDynamicallyWithRequest).not.toHaveBeenCalled();
    expect(response.ok).toHaveBeenCalledTimes(1);
  });

  it('does not pass a reader below the Enterprise license, but still serves the graph', async () => {
    const { invoke, passedReader, response } = setup({ hasEnterprise: false });

    await invoke();

    expect(passedReader()).toBeUndefined();
    expect(response.ok).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['securitySolution', [ENTITY_ANALYTICS_PRIVILEGE_ACTION]],
    ['securitySolution-entity-analytics', [SECURITY_SOLUTION_PRIVILEGE_ACTION]],
    ['both', []],
  ])('does not pass a reader when the %s privilege is missing', async (_label, grantedActions) => {
    const { invoke, passedReader, response } = setup({ grantedActions });

    await invoke();

    expect(passedReader()).toBeUndefined();
    expect(response.ok).toHaveBeenCalledTimes(1);
  });

  it('checks both the securitySolution and entity analytics API privileges of the requesting user', async () => {
    const { invoke, request, checkPrivilegesDynamicallyWithRequest, checkPrivileges } = setup();

    await invoke();

    expect(checkPrivilegesDynamicallyWithRequest).toHaveBeenCalledWith(request);
    expect(checkPrivileges).toHaveBeenCalledWith({
      kibana: [SECURITY_SOLUTION_PRIVILEGE_ACTION, ENTITY_ANALYTICS_PRIVILEGE_ACTION],
    });
  });

  it('does not pass a reader, nor fail the graph, when the privilege check throws', async () => {
    const { invoke, passedReader, response, logger } = setup({
      privilegeCheckError: new Error('authz unavailable'),
    });

    await invoke();

    expect(passedReader()).toBeUndefined();
    expect(response.ok).toHaveBeenCalledTimes(1);
    expect(response.customError).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it.each([
    ['no entity ids', null],
    ['an empty entity id list', []],
    ['no origin entity', [{ id: ORIGIN_ENTITY_ID, isOrigin: false }]],
  ])('does not pass a reader when the request has %s', async (_label, entityIds) => {
    const { invoke, passedReader, checkPrivileges } = setup({ entityIds });

    await invoke();

    expect(passedReader()).toBeUndefined();
    expect(checkPrivileges).not.toHaveBeenCalled();
  });

  describe('when the graph is opened from an event (origin events, no origin entity)', () => {
    const originEventIds = [{ id: 'event-1', isAlert: false }];

    it.each([
      ['an empty entity id list', []],
      ['no entity ids', null],
      ['no origin entity', [{ id: ORIGIN_ENTITY_ID, isOrigin: false }]],
    ])('passes a reader and checks the privileges with %s', async (_label, entityIds) => {
      const { invoke, passedReader, checkPrivileges, response } = setup({
        entityIds,
        originEventIds,
      });

      await invoke();

      expect(passedReader()).toEqual(expect.any(Function));
      expect(checkPrivileges).toHaveBeenCalledTimes(1);
      expect(response.ok).toHaveBeenCalledTimes(1);
    });

    it('reads nothing, and checks nothing, without includeOriginDetails', async () => {
      const { invoke, passedReader, checkPrivilegesDynamicallyWithRequest } = setup({
        entityIds: [],
        originEventIds,
        includeOriginDetails: null,
      });

      await invoke();

      expect(passedReader()).toBeUndefined();
      expect(checkPrivilegesDynamicallyWithRequest).not.toHaveBeenCalled();
    });

    it('does not pass a reader below the Enterprise license, but still serves the graph', async () => {
      const { invoke, passedReader, response } = setup({
        entityIds: [],
        originEventIds,
        hasEnterprise: false,
      });

      await invoke();

      expect(passedReader()).toBeUndefined();
      expect(response.ok).toHaveBeenCalledTimes(1);
    });

    it('does not pass a reader when an entity analytics privilege is missing', async () => {
      const { invoke, passedReader, response } = setup({
        entityIds: [],
        originEventIds,
        grantedActions: [SECURITY_SOLUTION_PRIVILEGE_ACTION],
      });

      await invoke();

      expect(passedReader()).toBeUndefined();
      expect(response.ok).toHaveBeenCalledTimes(1);
    });

    it('reads the single variant as the current user from the request space', async () => {
      const {
        invoke,
        passedReader,
        asCurrentUser,
        createEntityMetadataClient,
        getLatestByEntityId,
      } = setup({ entityIds: [], originEventIds, entityViewMode: 'single' });
      await invoke();

      await passedReader()?.(ORIGIN_ENTITY_ID);

      expect(createEntityMetadataClient).toHaveBeenCalledWith(asCurrentUser, 'my-space');
      expect(getLatestByEntityId).toHaveBeenCalledWith(
        expect.objectContaining({ filter: buildAiSummaryVariantFilter('single') })
      );
    });
  });

  it('does not pass a reader when the request has neither an origin entity nor origin events', async () => {
    const { invoke, passedReader, checkPrivileges } = setup({
      entityIds: [{ id: ORIGIN_ENTITY_ID, isOrigin: false }],
      originEventIds: [],
    });

    await invoke();

    expect(passedReader()).toBeUndefined();
    expect(checkPrivileges).not.toHaveBeenCalled();
  });

  it('reads the summary as the current user from the request space', async () => {
    const { invoke, passedReader, asCurrentUser, asInternalUser, createEntityMetadataClient } =
      setup();
    await invoke();

    await passedReader()?.(ORIGIN_ENTITY_ID);

    expect(createEntityMetadataClient).toHaveBeenCalledTimes(1);
    expect(createEntityMetadataClient).toHaveBeenCalledWith(asCurrentUser, 'my-space');
    expect(createEntityMetadataClient).not.toHaveBeenCalledWith(asInternalUser, expect.anything());
  });

  it('reads the AI summary docs of the origin entity through the metadata client', async () => {
    const { invoke, passedReader, getLatestByEntityId } = setup();
    await invoke();

    await passedReader()?.(ORIGIN_ENTITY_ID);

    expect(getLatestByEntityId).toHaveBeenCalledWith(
      expect.objectContaining({ entityId: ORIGIN_ENTITY_ID, eventAction: AI_SUMMARY_EVENT_ACTION })
    );
  });

  it.each(['single', 'resolved'] as const)(
    'reads the %s summary variant of the entity view mode',
    async (entityViewMode) => {
      const { invoke, passedReader, getLatestByEntityId } = setup({ entityViewMode });
      await invoke();

      await passedReader()?.(ORIGIN_ENTITY_ID);

      expect(getLatestByEntityId).toHaveBeenCalledWith(
        expect.objectContaining({ filter: buildAiSummaryVariantFilter(entityViewMode) })
      );
    }
  );

  it('reads the single variant when the request has no entityViewMode', async () => {
    const { invoke, passedReader, getLatestByEntityId } = setup({ entityViewMode: null });
    await invoke();

    await passedReader()?.(ORIGIN_ENTITY_ID);

    expect(getLatestByEntityId).toHaveBeenCalledWith(
      expect.objectContaining({ filter: buildAiSummaryVariantFilter('single') })
    );
  });
});

describe('graph route entity view mode and origin details', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedGetGraph.mockResolvedValue({ nodes: [], edges: [], messages: [] });
  });

  it.each([
    ['resolved mode with an Enterprise license', { entityViewMode: 'resolved' }, true],
    ['single mode', { entityViewMode: 'single' }, false],
    ['no mode', { entityViewMode: null }, false],
    [
      'resolved mode below the Enterprise license',
      { entityViewMode: 'resolved', hasEnterprise: false },
      false,
    ],
  ] as const)('passes isResolvedMode for %s', async (_label, options, expected) => {
    const { invoke, passedIsResolvedMode } = setup(options);

    await invoke();

    expect(passedIsResolvedMode()).toBe(expected);
  });

  it('keeps resolved mode without the AI summary privileges', async () => {
    const { invoke, passedReader, passedIsResolvedMode } = setup({
      entityViewMode: 'resolved',
      grantedActions: [],
    });

    await invoke();

    expect(passedReader()).toBeUndefined();
    expect(passedIsResolvedMode()).toBe(true);
  });

  it('keeps resolved mode without the origin details (the entity graph preview)', async () => {
    const { invoke, passedReader, passedIsResolvedMode, passedIncludeOriginDetails } = setup({
      entityViewMode: 'resolved',
      includeOriginDetails: null,
    });

    await invoke();

    expect(passedReader()).toBeUndefined();
    expect(passedIsResolvedMode()).toBe(true);
    expect(passedIncludeOriginDetails()).toBe(false);
  });

  it.each([
    [true, true],
    [false, false],
    [null, false],
  ] as const)(
    'passes includeOriginDetails %s through as %s',
    async (includeOriginDetails, expected) => {
      const { invoke, passedIncludeOriginDetails } = setup({ includeOriginDetails });

      await invoke();

      expect(passedIncludeOriginDetails()).toBe(expected);
    }
  );
});
