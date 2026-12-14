/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES, resolveClusterIndices } from '../../../common/indices';
import { isBoom } from '@hapi/boom';
import { errors } from '@elastic/elasticsearch';
import { coreMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import {
  SESSIONS_LOOKBACK_DAYS,
  type SessionRequest,
  type SessionsStatus,
  type SessionsStatusResponse,
  type SessionVisitsResponse,
} from '../../../common/sessions';
import {
  NO_ENCRYPTION_KEY_MESSAGE,
  SessionsEnableError,
  canEnableSessions,
  enableSessions,
  enableableSelectionOf,
  type SessionsEnableStep,
} from '../../services/sessions/enable_sessions';
import { SessionsPrivilegesError } from '../../services/sessions/sessions_privileges_error';
import { SessionsRestrictedReadError } from '../../services/sessions/sessions_restricted_read_error';
import {
  BROWSER_SESSIONS_PLATFORM,
  MOBILE_REQUESTS_ROLLUPS,
  MOBILE_SESSIONS_PLATFORM,
  SESSIONS_PLATFORMS,
  fullSetUpOf,
} from '../../services/sessions/sessions_platforms';
import {
  getSessionsStatusResponse,
  retentionTaskNeedsSetUp,
} from '../../services/sessions/sessions_status';
import {
  hasPlatformsSourceData,
  hasSessionsSourceData,
} from '../../services/sessions/has_sessions_source_data';
import {
  createSessionsSetUpBackoff,
  type SessionsSetUpBackoff,
} from '../../services/sessions/sessions_set_up_backoff';
import { disableSessions } from '../../services/sessions/disable_sessions';
import { runSessionsSoon } from '../../services/sessions/run_sessions_soon';
import { canManageSessionsInAllSpaces } from '../../services/sessions/manage_sessions_privilege';
import type { SessionsServices } from '../create_digital_experience_server_route';
import { getSession, getSessionVisits } from './get_session';
import { listSessions } from './list_sessions';
import { getSessionReplayEvents } from './session_replay';
import {
  SESSIONS_DISABLE_ENDPOINT,
  SESSIONS_ENABLE_ENDPOINT,
  SESSIONS_LIST_ENDPOINT,
  SESSIONS_RUN_ENDPOINT,
  SESSIONS_STATUS_ENDPOINT,
  SESSION_DETAIL_ENDPOINT,
  SESSION_REPLAY_EVENTS_ENDPOINT,
  SESSION_VISITS_ENDPOINT,
  sessionsRouteRepository,
} from './route';

jest.mock('./get_session');
jest.mock('./session_replay', () => ({
  ...jest.requireActual('./session_replay'),
  getSessionReplayEvents: jest.fn(),
}));
jest.mock('./list_sessions');
jest.mock('../../services/sessions/sessions_status', () => ({
  ...jest.requireActual('../../services/sessions/sessions_status'),
  getSessionsStatusResponse: jest.fn(),
  retentionTaskNeedsSetUp: jest.fn(),
}));
jest.mock('../../services/sessions/disable_sessions');
jest.mock('../../services/sessions/run_sessions_soon');
jest.mock('../../services/sessions/has_sessions_source_data');
jest.mock('../../services/sessions/manage_sessions_privilege');
jest.mock('../../services/sessions/enable_sessions', () => ({
  ...jest.requireActual('../../services/sessions/enable_sessions'),
  enableSessions: jest.fn(),
  canEnableSessions: jest.fn(),
  // The whole selection when the user can set it up, as `canEnableSessions` says; a test about
  // tasks checked one by one mocks it.
  enableableSelectionOf: jest.fn(),
}));

/** `enableableSelectionOf` as the whole selection when `canEnableSessions` allows it. */
const enableableAsWhole = () =>
  jest
    .mocked(enableableSelectionOf)
    .mockImplementation(async ({ selection, ...params }) =>
      (await canEnableSessions({ ...params, selection }))
        ? selection
        : { platforms: [], rollups: [], retention: false }
    );

type Endpoint = keyof typeof sessionsRouteRepository;

const settings = { frequency: '1m', concurrency: 2, retention: { enabled: false, periodDays: 30 } };

const browserStatus: SessionsStatus = {
  installed: true,
  disabled: false,
  health: 'healthy',
  installedVersion: 1,
  currentVersion: 1,
  rebuilding: false,
  apiKeyInvalid: false,
  lagSeconds: 90,
  summarizedUntil: '2026-10-27T11:58:30.000Z',
  summarizedFrom: null,
  lastRunAt: '2026-10-27T11:59:30.000Z',
  lastSuccessAt: '2026-10-27T11:59:30.000Z',
  lastWriteAt: null,
  lastError: null,
  retentionError: null,
  enabledBy: 'ana',
  retentionDays: SESSIONS_LOOKBACK_DAYS,
  canEnable: false,
  autoEnable: false,
  canManage: true,
  setUpBlocker: null,
};
const withMobile = (browser: SessionsStatus): SessionsStatusResponse => ({
  ...browser,
  mobile: { ...browserStatus, health: 'lagging' },
  mobileRequests: browserStatus,
});
const missingStatus: SessionsStatus = { ...browserStatus, installed: false, health: 'missing' };
const status = withMobile(browserStatus);
const notSetUp: SessionsStatusResponse = {
  ...missingStatus,
  mobile: missingStatus,
  mobileRequests: missingStatus,
};
const mobileMissing: SessionsStatusResponse = {
  ...browserStatus,
  mobile: missingStatus,
  mobileRequests: missingStatus,
};
/** Mobile sessions set up before an upgrade added the request rollups. */
const rollupsMissing: SessionsStatusResponse = { ...status, mobileRequests: missingStatus };
const turnedOff = withMobile({ ...browserStatus, disabled: true, health: 'disabled' });
const keyInvalid = withMobile({ ...browserStatus, apiKeyInvalid: true, health: 'degraded' });
const asManager = { manage_digital_experience_sessions: true };

const LOAD_FAILED_MESSAGE =
  'Could not load the sessions. Check the Kibana server logs for details.';

const START = '2026-10-27T10:00:00.000Z';
const END = '2026-10-28T10:00:00.000Z';

const esError = (statusCode: number) =>
  new errors.ResponseError({
    statusCode,
    body: {},
    headers: {},
    warnings: null,
    meta: {} as never,
  });

const runHandler = (
  endpoint: Endpoint,
  {
    params = {},
    authzResult,
    services = {
      taskManager: taskManagerMock.createStart(),
      canEncrypt: true,
      authz: undefined,
    },
    sessionsSetUpBackoff = createSessionsSetUpBackoff(),
    plugins = {},
    configureCore,
  }: {
    params?: Record<string, unknown>;
    authzResult?: Record<string, boolean>;
    services?: SessionsServices;
    sessionsSetUpBackoff?: SessionsSetUpBackoff;
    plugins?: Record<string, unknown>;
    /** Sets the request's core context up before the handler runs. */
    configureCore?: (coreContext: ReturnType<typeof coreMock.createRequestHandlerContext>) => void;
  } = {}
) => {
  const coreContext = coreMock.createRequestHandlerContext();
  coreContext.featureFlags.getBooleanValue.mockResolvedValue(true);
  configureCore?.(coreContext);
  const logger = loggingSystemMock.createLogger();
  const handler = sessionsRouteRepository[endpoint].handler as unknown as (
    resources: unknown
  ) => Promise<unknown>;
  const request = { authzResult };
  const result = handler({
    params,
    context: { core: Promise.resolve(coreContext) },
    request,
    logger,
    isCrossProjectSearch: () => false,
    getSessionsSettings: async () => settings,
    getSessionsServices: async () => services,
    sessionsSetUpBackoff,
    plugins,
    isServerless: true,
  });
  return { result, coreContext, logger, request, services };
};

/** The client error a handler threw: status code, message and attributes. */
const clientErrorOf = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => {
      throw new Error('expected the handler to throw');
    },
    (e) => e
  );
  expect(isBoom(error)).toBe(true);
  return { statusCode: error.output.statusCode, message: error.message, data: error.data };
};

const querySchemaOf = () =>
  (
    sessionsRouteRepository[SESSIONS_LIST_ENDPOINT].params as unknown as {
      shape: {
        query: {
          parse: (query: unknown) => Record<string, unknown>;
          safeParse: (query: unknown) => { success: boolean };
        };
      };
    }
  ).shape.query;

describe('sessions routes', () => {
  beforeEach(() => {
    jest.mocked(getSessionsStatusResponse).mockResolvedValue(status);
    jest.mocked(enableSessions).mockResolvedValue();
    jest.mocked(hasSessionsSourceData).mockResolvedValue(true);
    jest.mocked(retentionTaskNeedsSetUp).mockResolvedValue(false);
    enableableAsWhole();
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  it.each<[Endpoint, string]>([
    [SESSIONS_DISABLE_ENDPOINT, 'manage_digital_experience_sessions'],
    [SESSIONS_RUN_ENDPOINT, 'read_digital_experience'],
    [SESSIONS_LIST_ENDPOINT, 'read_digital_experience'],
    [SESSION_DETAIL_ENDPOINT, 'read_digital_experience'],
  ])('%s requires %s', (endpoint, privilege) => {
    expect(sessionsRouteRepository[endpoint].security).toEqual({
      authz: { requiredPrivileges: [privilege] },
    });
  });

  it.each<Endpoint>([SESSIONS_STATUS_ENDPOINT, SESSIONS_ENABLE_ENDPOINT])(
    '%s requires read, and checks the manage sessions privilege for the details',
    (endpoint) => {
      expect(sessionsRouteRepository[endpoint].security).toEqual({
        authz: {
          requiredPrivileges: ['read_digital_experience'],
          extendedPrivileges: ['manage_digital_experience_sessions'],
        },
      });
    }
  );

  describe('status', () => {
    it.each([true, false])(
      'reads the details of the status only for managers in all spaces (manager: %s)',
      async (canManage) => {
        jest.mocked(canManageSessionsInAllSpaces).mockResolvedValue(canManage);
        const { result, request, services } = runHandler(SESSIONS_STATUS_ENDPOINT);

        expect(await result).toEqual(status);
        expect(canManageSessionsInAllSpaces).toHaveBeenCalledWith(services.authz, request);
        expect(getSessionsStatusResponse).toHaveBeenCalledWith({
          taskManager: services.taskManager,
          settings,
          canManage,
        });
      }
    );

    it('reads the status without Task Manager, which reports sessions missing', async () => {
      jest.mocked(canManageSessionsInAllSpaces).mockResolvedValue(false);
      const { result } = runHandler(SESSIONS_STATUS_ENDPOINT, {
        services: {
          taskManager: undefined,
          canEncrypt: true,
          authz: undefined,
        },
      });

      await result;

      expect(getSessionsStatusResponse).toHaveBeenCalledWith({
        taskManager: undefined,
        settings,
        canManage: false,
      });
    });

    describe('autoEnable', () => {
      it.each<[string, SessionsStatusResponse, boolean]>([
        ['sessions are not set up', notSetUp, true],
        ['sessions are not set up', notSetUp, false],
        ['the API key no longer works', keyInvalid, true],
      ])(
        'tells any reader whether the app can set sessions up for them when %s (can enable: %s)',
        async (_name, sessionsStatus, canEnable) => {
          jest.mocked(getSessionsStatusResponse).mockResolvedValue(sessionsStatus);
          jest.mocked(canEnableSessions).mockResolvedValue(canEnable);
          const { result, coreContext, logger } = runHandler(SESSIONS_STATUS_ENDPOINT);

          const mobileNeedsSetUp = sessionsStatus.mobile.installed === false;
          const mobileRequestsNeedSetUp = sessionsStatus.mobileRequests.installed === false;
          expect(await result).toEqual({
            ...sessionsStatus,
            canEnable,
            autoEnable: canEnable,
            mobile: {
              ...sessionsStatus.mobile,
              canEnable: mobileNeedsSetUp && canEnable,
              autoEnable: mobileNeedsSetUp && canEnable,
            },
            mobileRequests: {
              ...sessionsStatus.mobileRequests,
              canEnable: mobileRequestsNeedSetUp && canEnable,
              autoEnable: mobileRequestsNeedSetUp && canEnable,
            },
          });
          expect(canEnableSessions).toHaveBeenCalledWith({
            client: coreContext.elasticsearch.client.asCurrentUser,
            canEncrypt: true,
            isServerless: true,
            logger,
            selection: expect.objectContaining({ retention: false }),
          });
        }
      );

      it.each<[string, SessionsStatusResponse, SessionsServices['taskManager']]>([
        ['sessions are set up', status, taskManagerMock.createStart()],
        [
          'sessions were turned off',
          { ...turnedOff, apiKeyInvalid: true },
          taskManagerMock.createStart(),
        ],
      ])('does not check the privileges when %s', async (_name, sessionsStatus, taskManager) => {
        jest.mocked(getSessionsStatusResponse).mockResolvedValue(sessionsStatus);
        const { result } = runHandler(SESSIONS_STATUS_ENDPOINT, {
          authzResult: asManager,
          services: { taskManager, canEncrypt: true, authz: undefined },
        });

        expect(await result).toEqual(sessionsStatus);
        expect(canEnableSessions).not.toHaveBeenCalled();
      });

      it.each([
        ['not set up, to a user who can set them up', mobileMissing, true],
        ['not set up, to a user who can not', mobileMissing, false],
        ['being built', withMobile(browserStatus), undefined],
      ])(
        'says whether the user has mobile events while the mobile summaries are %s',
        async (_state, mobileStatus, canEnable) => {
          const response =
            canEnable === undefined
              ? { ...mobileStatus, mobile: { ...mobileStatus.mobile, rebuilding: true } }
              : mobileStatus;
          jest.mocked(getSessionsStatusResponse).mockResolvedValue(response);
          jest.mocked(canEnableSessions).mockResolvedValue(canEnable === true);
          jest.mocked(hasPlatformsSourceData).mockResolvedValue(true);
          const { result, coreContext, logger } = runHandler(SESSIONS_STATUS_ENDPOINT);

          expect(await result).toEqual(expect.objectContaining({ mobileHasEvents: true }));
          expect(hasPlatformsSourceData).toHaveBeenCalledWith(
            coreContext.elasticsearch.client.asCurrentUser,
            logger,
            [MOBILE_SESSIONS_PLATFORM]
          );
        }
      );

      it('looks for no mobile events once the mobile summaries are built', async () => {
        const { result } = runHandler(SESSIONS_STATUS_ENDPOINT);

        expect(await result).not.toHaveProperty('mobileHasEvents');
        expect(hasPlatformsSourceData).not.toHaveBeenCalled();
      });

      it('offers to set up the mobile sessions alone when only they are missing', async () => {
        jest.mocked(getSessionsStatusResponse).mockResolvedValue(mobileMissing);
        jest.mocked(canEnableSessions).mockResolvedValue(true);
        const { result } = runHandler(SESSIONS_STATUS_ENDPOINT);

        expect(await result).toEqual({
          ...mobileMissing,
          canEnable: true,
          autoEnable: true,
          mobile: { ...missingStatus, canEnable: true, autoEnable: true },
          mobileRequests: { ...missingStatus, canEnable: true, autoEnable: true },
        });
      });

      it('offers to set up the request rollups alone when only they are missing, checking only their privileges', async () => {
        jest.mocked(getSessionsStatusResponse).mockResolvedValue(rollupsMissing);
        jest.mocked(canEnableSessions).mockResolvedValue(true);
        const { result } = runHandler(SESSIONS_STATUS_ENDPOINT);

        // The rollups' own status says they need setting up, apart from being built.
        expect(await result).toMatchObject({
          canEnable: true,
          mobile: { canEnable: true },
          mobileRequests: { installed: false, canEnable: true, autoEnable: true },
        });
        expect(canEnableSessions).toHaveBeenCalledWith(
          expect.objectContaining({
            selection: { platforms: [], rollups: [MOBILE_REQUESTS_ROLLUPS], retention: false },
          })
        );
      });

      it('checks the retention task’s privileges too when it needs a key', async () => {
        jest.mocked(getSessionsStatusResponse).mockResolvedValue(rollupsMissing);
        jest.mocked(retentionTaskNeedsSetUp).mockResolvedValue(true);
        jest.mocked(canEnableSessions).mockResolvedValue(true);
        const { result } = runHandler(SESSIONS_STATUS_ENDPOINT);

        await result;

        expect(canEnableSessions).toHaveBeenCalledWith(
          expect.objectContaining({
            selection: { platforms: [], rollups: [MOBILE_REQUESTS_ROLLUPS], retention: true },
          })
        );
      });

      // A retention key granted before a family existed can't delete its weeks: it is offered on
      // its own, leaving the healthy summaries tasks alone.
      it('offers to repair the retention task alone when every producer is healthy', async () => {
        jest.mocked(getSessionsStatusResponse).mockResolvedValue(status);
        jest.mocked(retentionTaskNeedsSetUp).mockResolvedValue(true);
        jest.mocked(canEnableSessions).mockResolvedValue(true);
        const { result } = runHandler(SESSIONS_STATUS_ENDPOINT);

        expect(await result).toMatchObject({
          canEnable: true,
          autoEnable: true,
          mobile: { canEnable: false, autoEnable: false },
          mobileRequests: { canEnable: false, autoEnable: false },
        });
        expect(canEnableSessions).toHaveBeenCalledWith(
          expect.objectContaining({ selection: { platforms: [], rollups: [], retention: true } })
        );
      });

      it('offers each task the user can set up on its own, the others not', async () => {
        jest.mocked(getSessionsStatusResponse).mockResolvedValue({
          ...keyInvalid,
          mobile: status.mobile,
          mobileRequests: missingStatus,
        });
        jest.mocked(enableableSelectionOf).mockResolvedValue({
          platforms: [BROWSER_SESSIONS_PLATFORM],
          rollups: [],
          retention: false,
        });
        const { result } = runHandler(SESSIONS_STATUS_ENDPOINT);

        expect(await result).toMatchObject({
          canEnable: true,
          mobileRequests: { canEnable: false, autoEnable: false },
        });
      });

      it('tells the request rollups apart when nobody can set them up', async () => {
        jest.mocked(getSessionsStatusResponse).mockResolvedValue(rollupsMissing);
        const { result } = runHandler(SESSIONS_STATUS_ENDPOINT, {
          services: { taskManager: undefined, canEncrypt: true, authz: undefined },
        });

        expect(await result).toMatchObject({
          mobileRequests: { installed: false, setUpBlocker: 'taskManager' },
        });
      });

      it('only sets sessions up by itself once there are events to build them from', async () => {
        jest.mocked(getSessionsStatusResponse).mockResolvedValue(notSetUp);
        jest.mocked(canEnableSessions).mockResolvedValue(true);
        jest.mocked(hasSessionsSourceData).mockResolvedValue(false);
        const { result, coreContext, logger } = runHandler(SESSIONS_STATUS_ENDPOINT);

        expect(await result).toEqual({
          ...notSetUp,
          canEnable: true,
          autoEnable: false,
          mobile: { ...missingStatus, canEnable: true, autoEnable: false },
          mobileRequests: { ...missingStatus, canEnable: true, autoEnable: false },
        });
        expect(hasSessionsSourceData).toHaveBeenCalledWith(
          coreContext.elasticsearch.client.asCurrentUser,
          logger
        );
      });

      it('looks for the mobile events once, for the status and for setting up by itself', async () => {
        jest.mocked(getSessionsStatusResponse).mockResolvedValue(notSetUp);
        jest.mocked(canEnableSessions).mockResolvedValue(true);
        jest.mocked(hasPlatformsSourceData).mockResolvedValue(true);
        const { result } = runHandler(SESSIONS_STATUS_ENDPOINT);

        expect(await result).toEqual(
          expect.objectContaining({ autoEnable: true, mobileHasEvents: true })
        );
        expect(hasPlatformsSourceData).toHaveBeenCalledTimes(1);
        expect(hasSessionsSourceData).not.toHaveBeenCalled();
      });

      it('looks only for the other platforms’ events when there are no mobile ones', async () => {
        jest.mocked(getSessionsStatusResponse).mockResolvedValue(notSetUp);
        jest.mocked(canEnableSessions).mockResolvedValue(true);
        jest
          .mocked(hasPlatformsSourceData)
          .mockImplementation(async (_client, _logger, platforms) =>
            platforms.includes(BROWSER_SESSIONS_PLATFORM)
          );
        const { result, coreContext, logger } = runHandler(SESSIONS_STATUS_ENDPOINT);

        expect(await result).toEqual(
          expect.objectContaining({ autoEnable: true, mobileHasEvents: false })
        );
        expect(hasPlatformsSourceData).toHaveBeenLastCalledWith(
          coreContext.elasticsearch.client.asCurrentUser,
          logger,
          [BROWSER_SESSIONS_PLATFORM]
        );
        expect(hasSessionsSourceData).not.toHaveBeenCalled();
      });

      it('does not look for events for a user who cannot set sessions up', async () => {
        jest.mocked(getSessionsStatusResponse).mockResolvedValue(notSetUp);
        jest.mocked(canEnableSessions).mockResolvedValue(false);
        const { result } = runHandler(SESSIONS_STATUS_ENDPOINT);

        await result;

        expect(hasSessionsSourceData).not.toHaveBeenCalled();
      });

      it('does not set sessions up by itself for an hour after setting them up failed', async () => {
        jest.mocked(getSessionsStatusResponse).mockResolvedValue(notSetUp);
        jest.mocked(canEnableSessions).mockResolvedValue(true);
        const sessionsSetUpBackoff = createSessionsSetUpBackoff();
        sessionsSetUpBackoff.failed();
        const { result } = runHandler(SESSIONS_STATUS_ENDPOINT, { sessionsSetUpBackoff });

        expect(await result).toEqual({
          ...notSetUp,
          canEnable: true,
          autoEnable: false,
          mobile: { ...missingStatus, canEnable: true, autoEnable: false },
          mobileRequests: { ...missingStatus, canEnable: true, autoEnable: false },
        });
        expect(hasSessionsSourceData).not.toHaveBeenCalled();
      });

      it('never offers to set up the mobile sessions once sessions were turned off', async () => {
        jest
          .mocked(getSessionsStatusResponse)
          .mockResolvedValue({ ...turnedOff, mobile: missingStatus });
        const { result } = runHandler(SESSIONS_STATUS_ENDPOINT);

        expect(await result).toMatchObject({ autoEnable: false });
        expect(canEnableSessions).not.toHaveBeenCalled();
      });

      it('sets nothing up by itself when only the request rollups were turned off by a partial set up', async () => {
        jest.mocked(getSessionsStatusResponse).mockResolvedValue({
          ...notSetUp,
          mobileRequests: { ...browserStatus, disabled: true, health: 'disabled' },
        });
        const { result } = runHandler(SESSIONS_STATUS_ENDPOINT);

        expect(await result).toMatchObject({ autoEnable: false, mobile: { autoEnable: false } });
        expect(canEnableSessions).not.toHaveBeenCalled();
      });

      it.each<[string, SessionsServices, string]>([
        [
          'there is no Task Manager',
          { taskManager: undefined, canEncrypt: true, authz: undefined },
          'taskManager',
        ],
        [
          'Kibana cannot store the API key',
          { taskManager: taskManagerMock.createStart(), canEncrypt: false, authz: undefined },
          'encryptionKey',
        ],
      ])(
        'tells everyone why nobody can set sessions up when %s',
        async (_name, services, blocker) => {
          jest.mocked(getSessionsStatusResponse).mockResolvedValue(notSetUp);
          const { result } = runHandler(SESSIONS_STATUS_ENDPOINT, { services });

          // On the mobile status too, which the mobile pages explain it from.
          expect(await result).toEqual({
            ...notSetUp,
            setUpBlocker: blocker,
            mobile: { ...notSetUp.mobile, setUpBlocker: blocker },
            mobileRequests: { ...notSetUp.mobileRequests, setUpBlocker: blocker },
          });
          expect(canEnableSessions).not.toHaveBeenCalled();
        }
      );
    });

    it('answers 500 without the details when the status read fails', async () => {
      jest.mocked(getSessionsStatusResponse).mockRejectedValue(esError(500));
      const { result, logger } = runHandler(SESSIONS_STATUS_ENDPOINT);

      expect(await clientErrorOf(result)).toEqual(
        expect.objectContaining({ statusCode: 500, message: LOAD_FAILED_MESSAGE })
      );
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('Could not read the sessions status')
      );
    });

    it('answers 500 without the details when the retention task read fails', async () => {
      jest.mocked(getSessionsStatusResponse).mockResolvedValue(notSetUp);
      jest.mocked(retentionTaskNeedsSetUp).mockRejectedValue(new Error('Task Manager is down'));
      const { result, logger } = runHandler(SESSIONS_STATUS_ENDPOINT);

      expect(await clientErrorOf(result)).toEqual(
        expect.objectContaining({ statusCode: 500, message: LOAD_FAILED_MESSAGE })
      );
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('Could not load the sessions retention task')
      );
    });
  });

  describe('enable', () => {
    beforeEach(() => {
      // Read before enabling, to tell who may; then once enabled.
      jest.mocked(getSessionsStatusResponse).mockResolvedValueOnce(notSetUp);
      jest.mocked(canManageSessionsInAllSpaces).mockResolvedValue(false);
    });

    it('enables sessions for the current user, audits it and returns the status', async () => {
      jest.mocked(retentionTaskNeedsSetUp).mockResolvedValue(true);
      const { result, coreContext, request, logger, services } =
        runHandler(SESSIONS_ENABLE_ENDPOINT);
      // The handler reads the user after awaiting the request context.
      coreContext.security.authc.getCurrentUser.mockReturnValue({ username: 'ana' } as never);

      expect(await result).toEqual(status);
      expect(enableSessions).toHaveBeenCalledWith({
        esClient: coreContext.elasticsearch.client,
        request,
        taskManager: services.taskManager,
        canEncrypt: true,
        settings,
        isServerless: true,
        logger,
        selection: {
          platforms: SESSIONS_PLATFORMS,
          rollups: [MOBILE_REQUESTS_ROLLUPS],
          retention: true,
        },
        mode: 'repair',
      });
      expect(getSessionsStatusResponse).toHaveBeenCalledWith({
        taskManager: services.taskManager,
        settings,
        canManage: false,
      });
      expect(coreContext.security.audit.logger.log).toHaveBeenCalledWith({
        message: 'User [ana] enabled Digital Experience sessions',
        event: {
          action: 'digital_experience_sessions_enable',
          category: ['configuration'],
          type: ['change'],
          outcome: 'success',
        },
      });
      expect(logger.info).toHaveBeenCalledWith('Sessions enabled by [ana]');
    });

    // The app replaces its status with this one, which would drop the Mobile tab until its next poll.
    it('says whether there are mobile events while the mobile summaries it set up are built', async () => {
      const building = { ...status, mobile: { ...status.mobile, rebuilding: true } };
      jest.mocked(getSessionsStatusResponse).mockResolvedValue(building);
      jest.mocked(hasPlatformsSourceData).mockResolvedValue(true);
      const { result, coreContext, logger } = runHandler(SESSIONS_ENABLE_ENDPOINT);

      expect(await result).toEqual({ ...building, mobileHasEvents: true });
      expect(hasPlatformsSourceData).toHaveBeenCalledWith(
        coreContext.elasticsearch.client.asCurrentUser,
        logger,
        [MOBILE_SESSIONS_PLATFORM]
      );
    });

    it('returns the details of the status to managers', async () => {
      jest.mocked(canManageSessionsInAllSpaces).mockResolvedValue(true);
      const { result, services } = runHandler(SESSIONS_ENABLE_ENDPOINT, {
        authzResult: asManager,
      });

      await result;

      expect(getSessionsStatusResponse).toHaveBeenLastCalledWith({
        taskManager: services.taskManager,
        settings,
        canManage: true,
      });
    });

    it('gives sessions a working API key again for any reader', async () => {
      jest.mocked(getSessionsStatusResponse).mockReset().mockResolvedValueOnce(keyInvalid);
      jest.mocked(getSessionsStatusResponse).mockResolvedValue(status);
      const { result } = runHandler(SESSIONS_ENABLE_ENDPOINT);

      expect(await result).toEqual(status);
      expect(enableSessions).toHaveBeenCalledWith(
        expect.objectContaining({
          selection: { platforms: [BROWSER_SESSIONS_PLATFORM], rollups: [], retention: false },
        })
      );
    });

    it('sets up only the missing mobile sessions for any reader, keeping the browser key', async () => {
      jest.mocked(getSessionsStatusResponse).mockReset().mockResolvedValueOnce(mobileMissing);
      jest.mocked(getSessionsStatusResponse).mockResolvedValue(status);
      const { result } = runHandler(SESSIONS_ENABLE_ENDPOINT);

      expect(await result).toEqual(status);
      expect(enableSessions).toHaveBeenCalledWith(
        expect.objectContaining({
          selection: {
            platforms: [MOBILE_SESSIONS_PLATFORM],
            rollups: [MOBILE_REQUESTS_ROLLUPS],
            retention: false,
          },
        })
      );
    });

    // An upgrade with healthy mobile summaries and retention: their keys and schedules stay.
    it('sets up only the request rollups an upgrade added, for any reader', async () => {
      jest.mocked(getSessionsStatusResponse).mockReset().mockResolvedValueOnce(rollupsMissing);
      jest.mocked(getSessionsStatusResponse).mockResolvedValue(status);
      const { result } = runHandler(SESSIONS_ENABLE_ENDPOINT);

      expect(await result).toEqual(status);
      expect(enableSessions).toHaveBeenCalledWith(
        expect.objectContaining({
          selection: { platforms: [], rollups: [MOBILE_REQUESTS_ROLLUPS], retention: false },
        })
      );
    });

    it('answers 500 and sets nothing up when the retention task read fails', async () => {
      jest.mocked(retentionTaskNeedsSetUp).mockRejectedValue(new Error('Task Manager is down'));
      const { result } = runHandler(SESSIONS_ENABLE_ENDPOINT);

      expect(await clientErrorOf(result)).toEqual(
        expect.objectContaining({ statusCode: 500, message: LOAD_FAILED_MESSAGE })
      );
      expect(enableSessions).not.toHaveBeenCalled();
    });

    it('gives the retention task alone a working key again for any reader', async () => {
      jest.mocked(getSessionsStatusResponse).mockReset().mockResolvedValue(status);
      jest.mocked(retentionTaskNeedsSetUp).mockResolvedValue(true);
      const { result } = runHandler(SESSIONS_ENABLE_ENDPOINT);

      await result;

      expect(enableSessions).toHaveBeenCalledWith(
        expect.objectContaining({ selection: { platforms: [], rollups: [], retention: true } })
      );
    });

    it('answers 403 to a reader once a partial set up was turned off, setting nothing up', async () => {
      jest
        .mocked(getSessionsStatusResponse)
        .mockReset()
        .mockResolvedValue({
          ...notSetUp,
          mobileRequests: { ...browserStatus, disabled: true, health: 'disabled' },
        });
      jest.mocked(retentionTaskNeedsSetUp).mockResolvedValue(true);
      const { result } = runHandler(SESSIONS_ENABLE_ENDPOINT);

      expect(await clientErrorOf(result)).toEqual(expect.objectContaining({ statusCode: 403 }));
      expect(enableSessions).not.toHaveBeenCalled();
    });

    it('leaves working sessions as they are for a user who does not manage them', async () => {
      jest.mocked(getSessionsStatusResponse).mockReset().mockResolvedValue(status);
      const { result, request, services } = runHandler(SESSIONS_ENABLE_ENDPOINT);

      expect(await result).toEqual(status);
      expect(canManageSessionsInAllSpaces).toHaveBeenCalledWith(services.authz, request);
      expect(enableSessions).not.toHaveBeenCalled();
    });

    it('lets a manager in all spaces replace the API key of working sessions when they ask', async () => {
      jest.mocked(getSessionsStatusResponse).mockReset().mockResolvedValue(status);
      jest.mocked(canManageSessionsInAllSpaces).mockResolvedValue(true);
      const { result } = runHandler(SESSIONS_ENABLE_ENDPOINT, {
        authzResult: asManager,
        params: { body: { mode: 'all' } },
      });

      await result;

      expect(enableSessions).toHaveBeenCalledWith(
        expect.objectContaining({ selection: fullSetUpOf(), mode: 'all' })
      );
    });

    // The app sets sessions up by itself as a repair, so a manager opening it rotates no key.
    it("repairs only what is missing for a manager who didn't ask for every task", async () => {
      jest.mocked(getSessionsStatusResponse).mockReset().mockResolvedValueOnce(rollupsMissing);
      jest.mocked(getSessionsStatusResponse).mockResolvedValue(status);
      jest.mocked(canManageSessionsInAllSpaces).mockResolvedValue(true);
      jest.mocked(canEnableSessions).mockResolvedValue(true);
      const { result } = runHandler(SESSIONS_ENABLE_ENDPOINT, {
        authzResult: asManager,
        params: { body: { mode: 'repair' } },
      });

      await result;

      expect(enableSessions).toHaveBeenCalledWith(
        expect.objectContaining({
          selection: { platforms: [], rollups: [MOBILE_REQUESTS_ROLLUPS], retention: false },
          mode: 'repair',
        })
      );
    });

    it('treats a reader asking for every task as a repair', async () => {
      jest.mocked(getSessionsStatusResponse).mockReset().mockResolvedValue(status);
      const { result } = runHandler(SESSIONS_ENABLE_ENDPOINT, {
        params: { body: { mode: 'all' } },
      });

      expect(await result).toEqual(status);
      expect(enableSessions).not.toHaveBeenCalled();
    });

    // A manager turned sessions off while the repair created a missing task: it goes off too.
    it('turns off what a repair created when sessions were turned off meanwhile', async () => {
      jest.mocked(getSessionsStatusResponse).mockReset().mockResolvedValueOnce(rollupsMissing);
      jest.mocked(getSessionsStatusResponse).mockResolvedValue(turnedOff);
      const { result, services } = runHandler(SESSIONS_ENABLE_ENDPOINT);

      await result;

      expect(disableSessions).toHaveBeenCalledWith(
        expect.objectContaining({ taskManager: services.taskManager })
      );
    });

    // A narrowly scoped user can repair the browser task while the rollups need a grant they lack.
    it('sets up only the tasks the user can, each checked on its own', async () => {
      jest
        .mocked(getSessionsStatusResponse)
        .mockReset()
        .mockResolvedValueOnce({
          ...keyInvalid,
          mobileRequests: notSetUp.mobileRequests,
        });
      jest.mocked(getSessionsStatusResponse).mockResolvedValue(status);
      jest.mocked(enableableSelectionOf).mockResolvedValue({
        platforms: [BROWSER_SESSIONS_PLATFORM],
        rollups: [],
        retention: false,
      });
      const { result } = runHandler(SESSIONS_ENABLE_ENDPOINT);

      await result;

      expect(enableSessions).toHaveBeenCalledWith(
        expect.objectContaining({
          selection: { platforms: [BROWSER_SESSIONS_PLATFORM], rollups: [], retention: false },
          mode: 'repair',
        })
      );
    });

    it('answers 403 when a user who does not manage sessions in all spaces turns them back on', async () => {
      jest.mocked(getSessionsStatusResponse).mockReset().mockResolvedValue(turnedOff);
      const { result } = runHandler(SESSIONS_ENABLE_ENDPOINT, { authzResult: asManager });

      expect(await clientErrorOf(result)).toEqual(
        expect.objectContaining({
          statusCode: 403,
          message: expect.stringContaining('Sessions were turned off'),
        })
      );
      expect(enableSessions).not.toHaveBeenCalled();
    });

    it('turns sessions back on for a manager in all spaces who asks for it', async () => {
      jest.mocked(getSessionsStatusResponse).mockReset().mockResolvedValueOnce(turnedOff);
      jest.mocked(getSessionsStatusResponse).mockResolvedValue(status);
      jest.mocked(canManageSessionsInAllSpaces).mockResolvedValue(true);
      const { result } = runHandler(SESSIONS_ENABLE_ENDPOINT, {
        authzResult: asManager,
        params: { body: { mode: 'all' } },
      });

      expect(await result).toEqual(status);
      expect(enableSessions).toHaveBeenCalledWith(expect.objectContaining({ mode: 'all' }));
    });

    it('passes on whether Kibana can store the API key', async () => {
      const { result } = runHandler(SESSIONS_ENABLE_ENDPOINT, {
        services: {
          taskManager: taskManagerMock.createStart(),
          canEncrypt: false,
          authz: undefined,
        },
      });

      await result;

      expect(enableSessions).toHaveBeenCalledWith(expect.objectContaining({ canEncrypt: false }));
    });

    it('answers 500 without Task Manager, which builds the session summaries', async () => {
      const { result } = runHandler(SESSIONS_ENABLE_ENDPOINT, {
        services: {
          taskManager: undefined,
          canEncrypt: true,
          authz: undefined,
        },
      });

      expect(await clientErrorOf(result)).toEqual(
        expect.objectContaining({
          statusCode: 500,
          message: expect.stringContaining('need the Task Manager plugin'),
        })
      );
      expect(enableSessions).not.toHaveBeenCalled();
    });

    it.each([
      [
        'missing privileges',
        new SessionsPrivilegesError(['index:logs-*.otel-*:read']),
        { missingPrivileges: ['index:logs-*.otel-*:read'] },
      ],
      [
        'a filtered source read',
        new SessionsRestrictedReadError(['logs-*.otel-*'], 'filtered'),
        { restrictedIndices: ['logs-*.otel-*'], reason: 'filtered' },
      ],
    ])(
      'answers %s with a 403 and its reason, and audits the failure',
      async (_name, error, data) => {
        jest.mocked(enableSessions).mockRejectedValue(error);
        const { result, coreContext } = runHandler(SESSIONS_ENABLE_ENDPOINT);
        coreContext.security.authc.getCurrentUser.mockReturnValue({ username: 'ana' } as never);

        expect(await clientErrorOf(result)).toEqual({
          statusCode: 403,
          message: error.message,
          data,
        });
        expect(coreContext.security.audit.logger.log).toHaveBeenCalledWith(
          expect.objectContaining({
            message: 'Failed attempt by user [ana] to enable Digital Experience sessions',
            event: expect.objectContaining({ outcome: 'failure' }),
            error: { code: error.name, message: error.message },
          })
        );
      }
    );

    it.each<[SessionsEnableStep, string]>([
      ['credentials', NO_ENCRYPTION_KEY_MESSAGE],
      ['template', 'putting the sessions index template failed'],
      ['index', 'creating the sessions index failed'],
      ['task', 'scheduling the summaries task with an API key on your behalf failed'],
    ])('answers a failed %s step with a 500 naming it', async (step, message) => {
      jest
        .mocked(enableSessions)
        .mockRejectedValue(new SessionsEnableError(step, new Error('security_exception: [ana]')));
      const { result, logger, coreContext } = runHandler(SESSIONS_ENABLE_ENDPOINT);

      const error = await clientErrorOf(result);

      expect(error).toEqual({
        statusCode: 500,
        message: expect.stringContaining(message),
        data: { step },
      });
      expect(error.message).not.toContain('security_exception');
      expect(logger.error).toHaveBeenCalledWith(
        `Could not enable sessions: Enabling sessions failed at the ${step} step: security_exception: [ana]`
      );
      expect(coreContext.security.audit.logger.log).toHaveBeenCalledWith(
        expect.objectContaining({ event: expect.objectContaining({ outcome: 'failure' }) })
      );
    });

    it('answers other failures with a 500 that hides the details', async () => {
      jest.mocked(enableSessions).mockRejectedValue(new Error('security_exception: user [ana]'));
      const { result, logger } = runHandler(SESSIONS_ENABLE_ENDPOINT);

      expect(await clientErrorOf(result)).toEqual({
        statusCode: 500,
        message: 'Could not enable sessions. Check the Kibana server logs for details.',
        data: null,
      });
      expect(logger.error).toHaveBeenCalledWith(
        'Could not enable sessions: security_exception: user [ana]'
      );
    });

    it('answers 403 when the user cannot read the status after enabling', async () => {
      jest.mocked(getSessionsStatusResponse).mockRejectedValueOnce(esError(403));
      const { result, coreContext } = runHandler(SESSIONS_ENABLE_ENDPOINT);

      expect((await clientErrorOf(result)).statusCode).toBe(403);
      expect(coreContext.security.audit.logger.log).toHaveBeenCalledWith(
        expect.objectContaining({ event: expect.objectContaining({ outcome: 'success' }) })
      );
    });
  });

  describe('setting up again after a failure', () => {
    beforeEach(() => {
      jest.mocked(getSessionsStatusResponse).mockResolvedValueOnce(notSetUp);
      jest.mocked(canManageSessionsInAllSpaces).mockResolvedValue(false);
    });

    it('holds back setting up by itself after setup fails on this Kibana', async () => {
      jest
        .mocked(enableSessions)
        .mockRejectedValue(new SessionsEnableError('task', new Error('boom')));
      const sessionsSetUpBackoff = createSessionsSetUpBackoff();
      const { result } = runHandler(SESSIONS_ENABLE_ENDPOINT, { sessionsSetUpBackoff });

      await clientErrorOf(result);

      expect(sessionsSetUpBackoff.isBackingOff()).toBe(true);
    });

    it('does not hold it back when the user lacks a privilege', async () => {
      jest
        .mocked(enableSessions)
        .mockRejectedValue(new SessionsPrivilegesError(['index:logs-*.otel-*:read']));
      const sessionsSetUpBackoff = createSessionsSetUpBackoff();
      const { result } = runHandler(SESSIONS_ENABLE_ENDPOINT, { sessionsSetUpBackoff });

      await clientErrorOf(result);

      expect(sessionsSetUpBackoff.isBackingOff()).toBe(false);
    });

    it('lets the app set sessions up by itself again once setting them up works', async () => {
      const sessionsSetUpBackoff = createSessionsSetUpBackoff();
      sessionsSetUpBackoff.failed();
      const { result } = runHandler(SESSIONS_ENABLE_ENDPOINT, { sessionsSetUpBackoff });

      await result;

      expect(sessionsSetUpBackoff.isBackingOff()).toBe(false);
    });
  });

  describe('disable', () => {
    beforeEach(() => {
      jest.mocked(canManageSessionsInAllSpaces).mockResolvedValue(true);
      jest.mocked(disableSessions).mockResolvedValue(true);
      jest.mocked(getSessionsStatusResponse).mockResolvedValue(turnedOff);
    });

    it('turns sessions off, audits it and returns the status with its details', async () => {
      const { result, coreContext, request, logger, services } =
        runHandler(SESSIONS_DISABLE_ENDPOINT);
      coreContext.security.authc.getCurrentUser.mockReturnValue({ username: 'ana' } as never);

      expect(await result).toEqual(turnedOff);
      expect(canManageSessionsInAllSpaces).toHaveBeenCalledWith(services.authz, request);
      expect(disableSessions).toHaveBeenCalledWith({ taskManager: services.taskManager, request });
      expect(getSessionsStatusResponse).toHaveBeenCalledWith({
        taskManager: services.taskManager,
        settings,
        canManage: true,
      });
      expect(coreContext.security.audit.logger.log).toHaveBeenCalledWith({
        message: 'User [ana] disabled Digital Experience sessions',
        event: {
          action: 'digital_experience_sessions_disable',
          category: ['configuration'],
          type: ['change'],
          outcome: 'success',
        },
      });
      expect(logger.info).toHaveBeenCalledWith('Sessions disabled by [ana]');
    });

    it('answers 403 when the user does not manage sessions in all spaces', async () => {
      jest.mocked(canManageSessionsInAllSpaces).mockResolvedValue(false);
      const { result } = runHandler(SESSIONS_DISABLE_ENDPOINT);

      expect(await clientErrorOf(result)).toEqual(
        expect.objectContaining({ statusCode: 403, message: expect.stringContaining('all spaces') })
      );
      expect(disableSessions).not.toHaveBeenCalled();
    });

    it('answers 404 when sessions were never set up', async () => {
      jest.mocked(disableSessions).mockResolvedValue(false);
      const { result } = runHandler(SESSIONS_DISABLE_ENDPOINT);

      expect((await clientErrorOf(result)).statusCode).toBe(404);
    });

    it('answers a failure with a 500 that hides the details, and audits it', async () => {
      jest.mocked(disableSessions).mockRejectedValue(new Error('security_exception: [ana]'));
      const { result, logger, coreContext } = runHandler(SESSIONS_DISABLE_ENDPOINT);

      expect(await clientErrorOf(result)).toEqual({
        statusCode: 500,
        message: 'Could not turn sessions off. Check the Kibana server logs for details.',
        data: null,
      });
      expect(logger.error).toHaveBeenCalledWith(
        'Could not disable sessions: security_exception: [ana]'
      );
      expect(coreContext.security.audit.logger.log).toHaveBeenCalledWith(
        expect.objectContaining({ event: expect.objectContaining({ outcome: 'failure' }) })
      );
    });

    it('answers 500 without Task Manager', async () => {
      const { result } = runHandler(SESSIONS_DISABLE_ENDPOINT, {
        services: { taskManager: undefined, canEncrypt: true, authz: undefined },
      });

      expect((await clientErrorOf(result)).statusCode).toBe(500);
      expect(disableSessions).not.toHaveBeenCalled();
    });
  });

  describe('run', () => {
    it('runs the summaries task now and says it started', async () => {
      jest.mocked(runSessionsSoon).mockResolvedValue(true);
      const { result, logger, services } = runHandler(SESSIONS_RUN_ENDPOINT);

      expect(await result).toEqual({ started: true });
      expect(runSessionsSoon).toHaveBeenCalledWith({ taskManager: services.taskManager, logger });
    });

    it('says it did not start when the task is not due', async () => {
      jest.mocked(runSessionsSoon).mockResolvedValue(false);
      const { result } = runHandler(SESSIONS_RUN_ENDPOINT);

      expect(await result).toEqual({ started: false });
    });

    it('answers without Task Manager, which builds the summaries', async () => {
      const { result } = runHandler(SESSIONS_RUN_ENDPOINT, {
        services: { taskManager: undefined, canEncrypt: true, authz: undefined },
      });

      expect(await result).toEqual({ started: false });
      expect(runSessionsSoon).not.toHaveBeenCalled();
    });

    it('never fails, as the task runs on its interval anyway', async () => {
      jest.mocked(runSessionsSoon).mockRejectedValue(new Error('Task Manager is down'));
      const { result, logger } = runHandler(SESSIONS_RUN_ENDPOINT);

      expect(await result).toEqual({ started: false });
      expect(logger.debug).toHaveBeenCalledWith(
        'Could not run the sessions task now: Task Manager is down'
      );
    });
  });

  it('lists sessions as the current user with the environment, facets and filters', async () => {
    jest.mocked(listSessions).mockResolvedValue({ sessions: [] } as never);
    const { result, coreContext } = runHandler(SESSIONS_LIST_ENDPOINT, {
      params: {
        path: { serviceName: 'web' },
        query: {
          start: START,
          end: END,
          environment: 'production',
          browser: 'Chrome',
          withJsErrors: true,
          withFailedRequests: false,
          withFrustration: true,
          withoutUser: true,
          frustrationTarget: '#buy',
          frustrationPage: '/cart',
          minDurationMs: 10_000,
          sortField: 'start_time',
          sortDirection: 'desc',
          page: 0,
          perPage: 25,
        },
      },
    });

    expect(await result).toEqual({ sessions: [] });
    expect(listSessions).toHaveBeenCalledWith(coreContext.elasticsearch.client.asCurrentUser, {
      indices: LOCAL_INDICES,
      serviceName: 'web',
      start: START,
      end: END,
      environment: 'production',
      sortField: 'start_time',
      sortDirection: 'desc',
      page: 0,
      perPage: 25,
      facets: { browsers: 'Chrome', os: undefined, countries: undefined, entryPages: undefined },
      filters: {
        withJsErrors: true,
        withFailedRequests: false,
        withFrustration: true,
        withoutUser: true,
        frustrationTarget: '#buy',
        frustrationPage: '/cart',
        minDurationMs: 10_000,
        maxDurationMs: undefined,
      },
    });
  });

  it('answers 404 for an unknown session', async () => {
    jest.mocked(getSession).mockResolvedValue(null);
    const { result, coreContext } = runHandler(SESSION_DETAIL_ENDPOINT, {
      params: { path: { serviceName: 'web', sessionId: 'abc' } },
    });

    expect(await clientErrorOf(result)).toEqual(
      expect.objectContaining({ statusCode: 404, message: 'Session [abc] not found' })
    );
    expect(getSession).toHaveBeenCalledWith(coreContext.elasticsearch.client.asCurrentUser, {
      indices: LOCAL_INDICES,
      serviceName: 'web',
      sessionId: 'abc',
    });
  });

  describe('list query validation', () => {
    const range = { start: START, end: '2026-10-28T10:00:00Z' };

    it('accepts ISO date-times, coerces paging and applies the defaults', () => {
      expect(querySchemaOf().parse({ ...range, page: '2' })).toEqual({
        ...range,
        sortField: 'start_time',
        sortDirection: 'desc',
        page: 2,
        perPage: 25,
      });
    });

    it.each(['yesterday', 'now-15m', '2026-10-27', '2026-13-45T10:00:00Z'])(
      'rejects %s as a date instead of failing in Elasticsearch',
      (start) => {
        expect(querySchemaOf().safeParse({ ...range, start }).success).toBe(false);
      }
    );

    it('rejects a start that is not before the end', () => {
      expect(querySchemaOf().safeParse({ start: range.end, end: range.start }).success).toBe(false);
    });

    it('parses the error and duration filters', () => {
      expect(
        querySchemaOf().parse({
          ...range,
          withJsErrors: 'true',
          withFailedRequests: 'false',
          minDurationMs: '10000',
          maxDurationMs: '60000',
        })
      ).toMatchObject({
        withJsErrors: true,
        withFailedRequests: false,
        minDurationMs: 10_000,
        maxDurationMs: 60_000,
      });
      expect(querySchemaOf().safeParse({ ...range, withJsErrors: 'yes please' }).success).toBe(
        false
      );
      expect(querySchemaOf().safeParse({ ...range, hasErrors: 'true' })).toEqual(
        expect.objectContaining({ success: true })
      );
      expect(querySchemaOf().parse({ ...range, hasErrors: 'true' })).not.toHaveProperty(
        'hasErrors'
      );
      expect(querySchemaOf().safeParse({ ...range, minDurationMs: '-1' }).success).toBe(false);
      expect(
        querySchemaOf().safeParse({ ...range, minDurationMs: '60000', maxDurationMs: '60000' })
          .success
      ).toBe(false);
    });

    it('parses the no-user filter as a boolean', () => {
      expect(querySchemaOf().parse({ ...range, withoutUser: 'true' })).toMatchObject({
        withoutUser: true,
      });
      expect(querySchemaOf().safeParse({ ...range, withoutUser: 'maybe' }).success).toBe(false);
    });

    it('parses the frustration filters and bounds the target and page', () => {
      expect(
        querySchemaOf().parse({
          ...range,
          withFrustration: 'true',
          frustrationTarget: '#buy',
          frustrationPage: '/cart',
        })
      ).toMatchObject({
        withFrustration: true,
        frustrationTarget: '#buy',
        frustrationPage: '/cart',
      });
      expect(querySchemaOf().safeParse({ ...range, withFrustration: 'maybe' }).success).toBe(false);
      for (const name of ['frustrationTarget', 'frustrationPage']) {
        const accepts = (length: number) =>
          querySchemaOf().safeParse({ ...range, [name]: 'x'.repeat(length) }).success;
        expect(accepts(1024)).toBe(true);
        expect(accepts(1025)).toBe(false);
        expect(accepts(0)).toBe(false);
      }
    });

    it('accepts an environment up to 1024 characters', () => {
      const withEnvironment = (length: number) =>
        querySchemaOf().safeParse({ ...range, environment: 'x'.repeat(length) }).success;

      expect(withEnvironment(1024)).toBe(true);
      expect(withEnvironment(1025)).toBe(false);
      expect(withEnvironment(0)).toBe(false);
    });

    it('only accepts the shared sort fields, and bounded paging', () => {
      expect(querySchemaOf().parse({ ...range, sortField: 'js_error_count' }).sortField).toBe(
        'js_error_count'
      );
      expect(
        querySchemaOf().parse({ ...range, sortField: 'http_failed_request_count' }).sortField
      ).toBe('http_failed_request_count');
      expect(querySchemaOf().parse({ ...range, sortField: 'frustration_count' }).sortField).toBe(
        'frustration_count'
      );
      expect(querySchemaOf().safeParse({ ...range, sortField: 'error_count' }).success).toBe(false);
      expect(querySchemaOf().safeParse({ ...range, sortField: 'user.key' }).success).toBe(false);
      expect(querySchemaOf().safeParse({ ...range, perPage: '101' }).success).toBe(false);
      expect(querySchemaOf().safeParse({ ...range, page: '1.5' }).success).toBe(false);
    });
  });

  it.each([
    ['list', SESSIONS_LIST_ENDPOINT, listSessions],
    ['detail', SESSION_DETAIL_ENDPOINT, getSession],
  ] as const)(
    'answers 403 naming the index privileges when Elasticsearch denies the %s read',
    async (_name, endpoint, read) => {
      jest.mocked(read).mockRejectedValue(esError(403));
      const { result } = runHandler(endpoint, {
        params: {
          path: { serviceName: 'web', sessionId: 'abc' },
          query: { start: START, end: END },
        },
      });

      const error = await clientErrorOf(result);

      expect(error.statusCode).toBe(403);
      expect(error.message).toContain('read index privilege on digital-experience-sessions-*');
    }
  );

  it('answers other Elasticsearch errors with a 500 and logs them', async () => {
    jest.mocked(getSession).mockRejectedValue(esError(500));
    const { result, logger } = runHandler(SESSION_DETAIL_ENDPOINT, {
      params: { path: { serviceName: 'web', sessionId: 'abc' } },
    });

    expect((await clientErrorOf(result)).statusCode).toBe(500);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('Could not load session [abc]')
    );
  });

  describe('visits', () => {
    const tracedRequest: SessionRequest = {
      url: 'https://shop.example.com/api/items',
      initiatorType: 'fetch',
      method: 'GET',
      statusCode: 200,
      failed: false,
      startTime: START,
      durationMs: 100,
      phases: null,
      timingWithheld: false,
      cached: false,
      transferSize: null,
      decodedBodySize: null,
      renderBlocking: false,
      protocol: null,
      traceId: 'trace1',
      spanId: null,
      visitIndex: 0,
    };
    const loaded = (): SessionVisitsResponse => ({
      visits: [
        {
          startTime: START,
          events: [],
          eventsTruncated: false,
          requests: [tracedRequest],
          requestsTruncated: false,
        },
      ],
    });
    const params = {
      path: { serviceName: 'shop', sessionId: 's1' },
      body: { startTimes: [START] },
    };

    it("counts the backend spans of the traces of the requests, in the indices of APM's settings", async () => {
      jest.mocked(getSessionVisits).mockResolvedValue(loaded());
      const getApmIndices = jest
        .fn()
        .mockResolvedValue({ transaction: 'traces-apm*', span: 'apm-*-span*' });
      const { result, coreContext } = runHandler(SESSION_VISITS_ENDPOINT, {
        params,
        plugins: { apmDataAccess: { getApmIndices } },
      });
      coreContext.elasticsearch.client.asCurrentUser.search.mockResolvedValue({
        aggregations: {
          traces: { buckets: [{ key: 'trace1', doc_count: 2, transactions: { doc_count: 1 } }] },
        },
      } as never);

      const { visits } = (await result) as SessionVisitsResponse;

      expect(visits[0].requests[0].backendSpanCount).toBe(2);
      expect(visits[0].requests[0].openableInApm).toBe(true);
      expect(visits[0].requests[0].traceIndices).toBeNull();
      expect(getApmIndices).toHaveBeenCalledWith(coreContext.savedObjects.client);
      expect(coreContext.elasticsearch.client.asCurrentUser.search).toHaveBeenCalledWith(
        expect.objectContaining({ index: 'traces-apm*,apm-*-span*' }),
        expect.anything()
      );
    });

    it('still returns the visits, their spans not counted, when counting them fails', async () => {
      jest.mocked(getSessionVisits).mockResolvedValue(loaded());
      const { result, coreContext, logger } = runHandler(SESSION_VISITS_ENDPOINT, { params });
      coreContext.elasticsearch.client.asCurrentUser.search.mockRejectedValue(esError(403));

      const { visits } = (await result) as SessionVisitsResponse;

      expect(visits[0].requests[0]).toEqual(tracedRequest);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Could not count the backend spans')
      );
    });
  });

  describe('replay events', () => {
    const PATH = { serviceName: 'shop', sessionId: 'abc' };

    /** The space searches `eu-west` and `us-east`, as its settings select them. */
    const selectClusters = (
      coreContext: ReturnType<typeof coreMock.createRequestHandlerContext>
    ) => {
      coreContext.savedObjects.client.get.mockResolvedValue({
        id: 'digital-experience-settings',
        type: 'digital-experience-settings',
        references: [],
        attributes: {
          useAllRemoteClusters: false,
          selectedRemoteClusters: ['eu-west', 'us-east'],
        },
      });
      coreContext.elasticsearch.client.asInternalUser.cluster.remoteInfo.mockResolvedValue(
        Object.fromEntries(
          ['eu-west', 'us-east'].map((name) => [
            name,
            {
              connected: true,
              mode: 'sniff' as const,
              seeds: ['127.0.0.1:9300'],
              num_nodes_connected: 1,
              max_connections_per_cluster: 3,
              initial_connect_timeout: '30s',
              skip_unavailable: true,
            },
          ])
        )
      );
    };

    beforeEach(() => {
      jest.mocked(getSessionReplayEvents).mockResolvedValue({ events: [] });
    });

    it('reads the recording from the cluster of the session alone, so another one being down cannot fail it', async () => {
      await runHandler(SESSION_REPLAY_EVENTS_ENDPOINT, {
        params: { path: PATH, query: { cluster: 'eu-west' } },
        configureCore: selectClusters,
      }).result;

      expect(getSessionReplayEvents).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ ...PATH, indices: resolveClusterIndices('eu-west') })
      );
    });

    it("reads this cluster alone when no cluster is named, whichever clusters the space's selection holds", async () => {
      await runHandler(SESSION_REPLAY_EVENTS_ENDPOINT, {
        params: { path: PATH },
        configureCore: selectClusters,
      }).result;

      expect(getSessionReplayEvents).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ ...PATH, indices: LOCAL_INDICES })
      );
    });

    it('reads this cluster when the space searches no other and none is named', async () => {
      await runHandler(SESSION_REPLAY_EVENTS_ENDPOINT, { params: { path: PATH } }).result;

      expect(getSessionReplayEvents).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ ...PATH, indices: LOCAL_INDICES })
      );
    });

    it("reads a linked project's recording under cross-project search, which has no list of clusters", async () => {
      await runHandler(SESSION_REPLAY_EVENTS_ENDPOINT, {
        params: { path: PATH, query: { cluster: 'linked-project' } },
        configureCore: (coreContext) => {
          Object.assign(coreContext, { isCrossProjectSearch: true });
        },
      }).result;

      expect(getSessionReplayEvents).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ ...PATH, indices: resolveClusterIndices('linked-project') })
      );
    });

    it('refuses a cluster the space does not search', async () => {
      await expect(
        runHandler(SESSION_REPLAY_EVENTS_ENDPOINT, {
          params: { path: PATH, query: { cluster: 'ap-south' } },
          configureCore: selectClusters,
        }).result
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(getSessionReplayEvents).not.toHaveBeenCalled();
    });
  });
});
