/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { badRequest, forbidden, internal, notFound } from '@hapi/boom';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { SecurityRequestHandlerContext } from '@kbn/core-security-server';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import { i18n } from '@kbn/i18n';
import { isoDateTime, lazySchema, z } from '@kbn/zod/v4';
import { DIGITAL_EXPERIENCE_API_PRIVILEGES } from '../../../common/feature';
import {
  SESSIONS_LIST_DEFAULT_PER_PAGE,
  SESSIONS_LIST_MAX_DURATION_MS,
  SESSIONS_LIST_MAX_FACET_LENGTHS,
  SESSIONS_LIST_MAX_FRUSTRATION_FILTER_LENGTH,
  SESSIONS_LIST_MAX_PAGE,
  SESSIONS_LIST_MAX_PER_PAGE,
  SESSIONS_LIST_MAX_SEARCH_LENGTH,
  SESSIONS_MAX_ID_LENGTH,
  SESSION_ACTIVITY_KINDS,
  SESSION_SORT_FIELDS,
  SESSION_VISITS_MAX_PER_REQUEST,
  SESSIONS_ENABLE_MODES,
  type SessionDetailResponse,
  type SessionListResponse,
  type SessionReplayEventsResponse,
  type SessionsEnableMode,
  type SessionsStatus,
  type SessionsStatusResponse,
  type SessionVisitMatchesResponse,
  type SessionVisitsResponse,
} from '../../../common/sessions';
import {
  NO_ENCRYPTION_KEY_MESSAGE,
  SessionsEnableError,
  enableSessions,
  enableableSelectionOf,
  type SessionsEnableStep,
} from '../../services/sessions/enable_sessions';
import { disableSessions } from '../../services/sessions/disable_sessions';
import { runSessionsSoon } from '../../services/sessions/run_sessions_soon';
import {
  hasPlatformsSourceData,
  hasSessionsSourceData,
} from '../../services/sessions/has_sessions_source_data';
import { canManageSessionsInAllSpaces } from '../../services/sessions/manage_sessions_privilege';
import { SessionsPrivilegesError } from '../../services/sessions/sessions_privileges_error';
import { SessionsRestrictedReadError } from '../../services/sessions/sessions_restricted_read_error';
import {
  BROWSER_SESSIONS_PLATFORM,
  MOBILE_REQUESTS_ROLLUPS,
  MOBILE_SESSIONS_PLATFORM,
  NO_SET_UP,
  SESSIONS_PLATFORMS,
  fullSetUpOf,
  selectsAnyTask,
  type SessionsSetUpSelection,
} from '../../services/sessions/sessions_platforms';
import {
  getSessionsStatusResponse,
  retentionTaskNeedsSetUp,
  sessionsTurnedOff,
} from '../../services/sessions/sessions_status';
import { MAX_ENVIRONMENT_LENGTH } from '../../lib/constants';
import { createDigitalExperienceTracedEsClient } from '../../lib/create_digital_experience_traced_es_client';
import { describeError } from '../../lib/helpers/errors';
import { getBackendTraceIndices } from '../../lib/otel/backend_spans';
import { createDigitalExperienceServerRoute } from '../create_digital_experience_server_route';
import { LOAD_FAILED_MESSAGE, toReadError } from '../read_error';
import { serviceNameParam } from '../params';
import {
  REMOTE_CLUSTER_NAME_MAX_LENGTH,
  REMOTE_CLUSTER_NAME_PATTERN,
  indicesOfSession,
  searchesCluster,
} from '../../../common/indices';
import { getIndices } from '../../lib/helpers/get_indices';
import { getSession, getSessionVisitMatches, getSessionVisits } from './get_session';
import { listSessions } from './list_sessions';
import { InvalidReplayCursorError, getSessionReplayEvents } from './session_replay';
import { withBackendSpans } from './with_backend_spans';

export const SESSIONS_STATUS_ENDPOINT = 'GET /internal/digital_experience/sessions/status';
export const SESSIONS_ENABLE_ENDPOINT = 'POST /internal/digital_experience/sessions/enable';
export const SESSIONS_DISABLE_ENDPOINT = 'POST /internal/digital_experience/sessions/disable';
export const SESSIONS_RUN_ENDPOINT = 'POST /internal/digital_experience/sessions/run';
export const SESSIONS_LIST_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/sessions';
export const SESSION_DETAIL_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/sessions/{sessionId}';
export const SESSION_REPLAY_EVENTS_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/sessions/{sessionId}/replay/events';
export const SESSION_VISITS_ENDPOINT =
  'POST /internal/digital_experience/applications/{serviceName}/sessions/{sessionId}/visits';
export const SESSION_VISIT_MATCHES_ENDPOINT =
  'POST /internal/digital_experience/applications/{serviceName}/sessions/{sessionId}/visit_matches';

const ENABLE_FAILED_MESSAGE = i18n.translate('xpack.digitalExperience.sessions.api.enableFailed', {
  defaultMessage: 'Could not enable sessions. Check the Kibana server logs for details.',
});

const MANAGE_IN_ALL_SPACES_MESSAGE = i18n.translate(
  'xpack.digitalExperience.sessions.api.manageInAllSpaces',
  {
    defaultMessage:
      'Turning sessions off or back on requires the Manage session summaries privilege of Digital Experience in all spaces.',
  }
);

const TURNED_OFF_MESSAGE = i18n.translate('xpack.digitalExperience.sessions.api.turnedOff', {
  defaultMessage:
    'Sessions were turned off. Turning them back on requires the Manage session summaries privilege of Digital Experience in all spaces.',
});

const DISABLE_FAILED_MESSAGE = i18n.translate(
  'xpack.digitalExperience.sessions.api.disableFailed',
  {
    defaultMessage: 'Could not turn sessions off. Check the Kibana server logs for details.',
  }
);

const NOT_SET_UP_MESSAGE = i18n.translate('xpack.digitalExperience.sessions.api.notSetUp', {
  defaultMessage: 'Sessions are not set up.',
});

const NO_TASK_MANAGER_MESSAGE = i18n.translate(
  'xpack.digitalExperience.sessions.api.noTaskManager',
  {
    defaultMessage:
      'Sessions need the Task Manager plugin, which builds the session summaries in the background.',
  }
);

const ENABLE_STEP_FAILED_MESSAGES: Record<SessionsEnableStep, string> = {
  credentials: NO_ENCRYPTION_KEY_MESSAGE,
  template: i18n.translate('xpack.digitalExperience.sessions.api.enableFailed.template', {
    defaultMessage:
      'Could not enable sessions: putting the sessions index template failed. Check the Kibana server logs for details, then try again.',
  }),
  index: i18n.translate('xpack.digitalExperience.sessions.api.enableFailed.index', {
    defaultMessage:
      'Could not enable sessions: creating the sessions index failed. Check the Kibana server logs for details, then try again.',
  }),
  task: i18n.translate('xpack.digitalExperience.sessions.api.enableFailed.task', {
    defaultMessage:
      'Could not enable sessions: scheduling the summaries task with an API key on your behalf failed. Check the Kibana server logs for details, then try again.',
  }),
};

const sessionNotFoundMessage = (sessionId: string) =>
  i18n.translate('xpack.digitalExperience.sessions.api.sessionNotFound', {
    defaultMessage: 'Session [{sessionId}] not found',
    values: { sessionId },
  });

/**
 * Maps an enable failure to a client error: the privilege checks explain themselves, and a failed
 * step is named, with its details in the logs.
 */
const toEnableError = (error: unknown, logger: Logger) => {
  if (error instanceof SessionsPrivilegesError) {
    return forbidden(error.message, { missingPrivileges: error.missingPrivileges });
  }
  if (error instanceof SessionsRestrictedReadError) {
    return forbidden(error.message, {
      restrictedIndices: error.restrictedIndices,
      reason: error.reason,
    });
  }
  logger.error(`Could not enable sessions: ${describeError(error)}`);
  if (error instanceof SessionsEnableError) {
    return internal(ENABLE_STEP_FAILED_MESSAGES[error.step], { step: error.step });
  }
  return internal(ENABLE_FAILED_MESSAGE);
};

const needsSetUp = ({ installed, apiKeyInvalid, disabled }: SessionsStatus): boolean =>
  !installed || (apiKeyInvalid && !disabled);

/** The status of each task that writes summaries, by its platform's or rollups' name. */
const producerStatusesOf = (status: SessionsStatusResponse): Record<string, SessionsStatus> => ({
  [BROWSER_SESSIONS_PLATFORM.name]: status,
  [MOBILE_SESSIONS_PLATFORM.name]: status.mobile,
  [MOBILE_REQUESTS_ROLLUPS.name]: status.mobileRequests,
});

/**
 * The tasks any reader may set up: each platform's summaries task, rollups' task, and with
 * `retention` the retention task, that is not set up yet or whose key no longer works. Tasks that
 * work keep their keys and schedules, as changing whose access they run with is for managers.
 * Nothing once sessions were turned off, which only managers turn back on.
 */
const selectionToSetUp = (
  status: SessionsStatusResponse,
  retention: boolean
): SessionsSetUpSelection => {
  if (sessionsTurnedOff(status)) {
    return NO_SET_UP;
  }
  const statuses = producerStatusesOf(status);
  const producerNeedsSetUp = ({ name }: { name: string }) => needsSetUp(statuses[name]);
  return {
    platforms: SESSIONS_PLATFORMS.filter(producerNeedsSetUp),
    rollups: SESSIONS_PLATFORMS.flatMap(({ rollups }) => rollups).filter(producerNeedsSetUp),
    retention,
  };
};

/** `selectionToSetUp`, with whether the retention task needs setting up read from Task Manager. */
const readSelectionToSetUp = async (
  status: SessionsStatusResponse,
  taskManager: TaskManagerStartContract | undefined,
  logger: Logger
): Promise<SessionsSetUpSelection> => {
  try {
    const retention = taskManager ? await retentionTaskNeedsSetUp(taskManager) : false;
    return selectionToSetUp(status, retention);
  } catch (error) {
    throw toReadError(error, logger, 'the sessions retention task');
  }
};

/** Whether the selection sets up a mobile task: the mobile summaries or their rollups. */
const selectsMobile = ({ platforms, rollups }: SessionsSetUpSelection): boolean =>
  platforms.includes(MOBILE_SESSIONS_PLATFORM) ||
  rollups.some((selected) => MOBILE_SESSIONS_PLATFORM.rollups.includes(selected));

/** Whether the selection sets up the mobile request rollups. */
const selectsMobileRequests = ({ rollups }: SessionsSetUpSelection): boolean =>
  rollups.includes(MOBILE_REQUESTS_ROLLUPS);

const statusRoute = createDigitalExperienceServerRoute({
  endpoint: SESSIONS_STATUS_ENDPOINT,
  options: { access: 'internal' },
  security: {
    authz: {
      requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.read],
      // Only users who manage sessions also see who set them up, whose access the task runs with.
      extendedPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.manageSessions],
    },
  },
  handler: async ({
    context,
    request,
    getSessionsSettings,
    getSessionsServices,
    sessionsSetUpBackoff,
    isServerless,
    logger,
  }): Promise<SessionsStatusResponse> => {
    const { taskManager, canEncrypt, authz } = await getSessionsServices();
    let status: SessionsStatusResponse;
    try {
      // The tasks and their state only; no session data is read with the internal user.
      status = await getSessionsStatusResponse({
        taskManager,
        settings: await getSessionsSettings(),
        canManage: await canManageSessionsInAllSpaces(authz, request),
      });
    } catch (error) {
      logger.error(`Could not read the sessions status: ${describeError(error)}`);
      throw internal(LOAD_FAILED_MESSAGE);
    }
    const { elasticsearch } = await context.core;
    const client = elasticsearch.client.asCurrentUser;
    const { mobile } = status;
    // Read once: the status reports it, and setting sessions up by itself needs events.
    const mobileHasEvents =
      mobile.installed && !mobile.rebuilding
        ? undefined
        : await hasPlatformsSourceData(client, logger, [MOBILE_SESSIONS_PLATFORM]);
    const withMobileEvents = (response: SessionsStatusResponse): SessionsStatusResponse =>
      mobileHasEvents === undefined ? response : { ...response, mobileHasEvents };
    // What setting up would do, each producer and the retention task on its own.
    const toSetUp = await readSelectionToSetUp(status, taskManager, logger);
    if (!selectsAnyTask(toSetUp)) {
      return withMobileEvents(status);
    }
    // Mirrored on the mobile statuses when their tasks are among those being set up.
    const { mobileRequests } = status;
    if (!taskManager || !canEncrypt) {
      const setUpBlocker = taskManager ? 'encryptionKey' : 'taskManager';
      return withMobileEvents({
        ...status,
        setUpBlocker,
        mobile: selectsMobile(toSetUp) ? { ...mobile, setUpBlocker } : mobile,
        mobileRequests: selectsMobileRequests(toSetUp)
          ? { ...mobileRequests, setUpBlocker }
          : mobileRequests,
      });
    }
    // The tasks this user can set up, as the app's repair sets up exactly those.
    const enableable = await enableableSelectionOf({
      client,
      canEncrypt,
      isServerless,
      logger,
      selection: toSetUp,
    });
    const canEnable = selectsAnyTask(enableable);
    // Only set up by itself with events to summarize, and not again on every visit while it fails.
    const autoEnable =
      canEnable &&
      !sessionsSetUpBackoff.isBackingOff() &&
      (mobileHasEvents === undefined
        ? await hasSessionsSourceData(client, logger)
        : mobileHasEvents ||
          (await hasPlatformsSourceData(
            client,
            logger,
            SESSIONS_PLATFORMS.filter((platform) => platform !== MOBILE_SESSIONS_PLATFORM)
          )));
    return withMobileEvents({
      ...status,
      canEnable,
      autoEnable,
      mobile: {
        ...mobile,
        canEnable: selectsMobile(enableable),
        autoEnable: selectsMobile(enableable) && autoEnable,
      },
      mobileRequests: {
        ...mobileRequests,
        canEnable: selectsMobileRequests(enableable),
        autoEnable: selectsMobileRequests(enableable) && autoEnable,
      },
    });
  },
});

/** Logs turning sessions on or off to the audit log, as the user it's done as. */
const sessionsAudit = (security: SecurityRequestHandlerContext, verb: 'enable' | 'disable') => {
  const username = security.authc.getCurrentUser()?.username ?? null;
  return {
    username,
    log: (outcome: 'success' | 'failure', error?: Error) =>
      security.audit.logger.log({
        message:
          outcome === 'success'
            ? `User [${username}] ${verb}d Digital Experience sessions`
            : `Failed attempt by user [${username}] to ${verb} Digital Experience sessions`,
        event: {
          action: `digital_experience_sessions_${verb}`,
          category: ['configuration'],
          type: ['change'],
          outcome,
        },
        ...(error ? { error: { code: error.name, message: error.message } } : {}),
      }),
  };
};

/**
 * `status` with whether there are mobile events to summarize while the mobile summaries aren't
 * ready, as the status route reports it: the app opens the Mobile tab on it.
 */
const withMobileEventsOf = async (
  client: ElasticsearchClient,
  logger: Logger,
  status: SessionsStatusResponse
): Promise<SessionsStatusResponse> =>
  status.mobile.installed && !status.mobile.rebuilding
    ? status
    : {
        ...status,
        mobileHasEvents: await hasPlatformsSourceData(client, logger, [MOBILE_SESSIONS_PLATFORM]),
      };

const enableRoute = createDigitalExperienceServerRoute({
  endpoint: SESSIONS_ENABLE_ENDPOINT,
  options: { access: 'internal' },
  security: {
    authz: {
      // Setting sessions up is gated by the index privileges the task needs, which it checks.
      requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.read],
      extendedPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.manageSessions],
    },
  },
  params: lazySchema(() =>
    z.object({
      body: z.object({ mode: z.enum(SESSIONS_ENABLE_MODES).optional() }).optional(),
    })
  ),
  handler: async ({
    context,
    params,
    request,
    getSessionsSettings,
    getSessionsServices,
    sessionsSetUpBackoff,
    isServerless,
    logger,
  }): Promise<SessionsStatusResponse> => {
    const { elasticsearch, security } = await context.core;
    const { taskManager, canEncrypt, authz } = await getSessionsServices();
    if (!taskManager) {
      throw internal(NO_TASK_MANAGER_MESSAGE);
    }
    const canManage = await canManageSessionsInAllSpaces(authz, request);
    const settings = await getSessionsSettings();
    const getStatus = async () => {
      try {
        return await getSessionsStatusResponse({
          taskManager,
          settings,
          canManage,
        });
      } catch (error) {
        throw toReadError(error, logger, 'the sessions status');
      }
    };

    // Anyone can set up a missing task or give one a working key again, which is all a repair
    // does, the app's own included. Turning sessions back on, or changing whose access a working
    // task runs with, is for managers, and only when they ask for it: the Enable button asks for
    // `all` for everyone, which runs as a repair for anyone else.
    const mode: SessionsEnableMode = canManage && params?.body?.mode === 'all' ? 'all' : 'repair';
    const current = await getStatus();
    // The tasks the status offered to set up; with none of them allowed, all of them, so the
    // privilege check says what is missing.
    const repairSelection = async (): Promise<SessionsSetUpSelection> => {
      const toSetUp = await readSelectionToSetUp(current, taskManager, logger);
      const enableable = await enableableSelectionOf({
        client: elasticsearch.client.asCurrentUser,
        canEncrypt,
        isServerless,
        logger,
        selection: toSetUp,
      });
      return selectsAnyTask(enableable) ? enableable : toSetUp;
    };
    const selection = mode === 'all' ? fullSetUpOf() : await repairSelection();
    if (!selectsAnyTask(selection)) {
      if (sessionsTurnedOff(current)) {
        throw forbidden(TURNED_OFF_MESSAGE);
      }
      // Set up by someone else since the app asked, as when two users open it at once.
      return withMobileEventsOf(elasticsearch.client.asCurrentUser, logger, current);
    }

    const audit = sessionsAudit(security, 'enable');
    try {
      await enableSessions({
        esClient: elasticsearch.client,
        request,
        taskManager,
        canEncrypt,
        settings,
        isServerless,
        logger,
        selection,
        mode,
      });
    } catch (error) {
      audit.log('failure', error);
      const clientError = toEnableError(error, logger);
      // Privilege failures are already caught by the status checks, before setting up by itself.
      if (clientError.output.statusCode >= 500) {
        sessionsSetUpBackoff.failed();
      }
      throw clientError;
    }
    sessionsSetUpBackoff.succeeded();
    audit.log('success');
    logger.info(`Sessions enabled by [${audit.username}]`);
    // Turned off by a manager while a repair created a missing task: off it goes too.
    const turnOffAgain = async (): Promise<SessionsStatusResponse> => {
      try {
        await disableSessions({ taskManager, request });
      } catch (error) {
        throw toEnableError(error, logger);
      }
      return getStatus();
    };
    const enabled = await getStatus();
    const result = mode === 'repair' && sessionsTurnedOff(enabled) ? await turnOffAgain() : enabled;
    // The app replaces its status with this one, so it keeps the Mobile tab while it builds.
    return withMobileEventsOf(elasticsearch.client.asCurrentUser, logger, result);
  },
});

const disableRoute = createDigitalExperienceServerRoute({
  endpoint: SESSIONS_DISABLE_ENDPOINT,
  options: { access: 'internal' },
  security: {
    authz: { requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.manageSessions] },
  },
  handler: async ({
    context,
    request,
    getSessionsSettings,
    getSessionsServices,
    logger,
  }): Promise<SessionsStatusResponse> => {
    const { security } = await context.core;
    const { taskManager, authz } = await getSessionsServices();
    if (!taskManager) {
      throw internal(NO_TASK_MANAGER_MESSAGE);
    }
    if (!(await canManageSessionsInAllSpaces(authz, request))) {
      throw forbidden(MANAGE_IN_ALL_SPACES_MESSAGE);
    }

    const audit = sessionsAudit(security, 'disable');
    let disabled: boolean;
    try {
      disabled = await disableSessions({ taskManager, request });
    } catch (error) {
      audit.log('failure', error);
      logger.error(`Could not disable sessions: ${describeError(error)}`);
      throw internal(DISABLE_FAILED_MESSAGE);
    }
    if (!disabled) {
      throw notFound(NOT_SET_UP_MESSAGE);
    }
    audit.log('success');
    logger.info(`Sessions disabled by [${audit.username}]`);
    try {
      return await getSessionsStatusResponse({
        taskManager,
        settings: await getSessionsSettings(),
        canManage: true,
      });
    } catch (error) {
      throw toReadError(error, logger, 'the sessions status');
    }
  },
});

/**
 * Runs the browser summaries task now, for a user waiting for the first sessions of an application
 * to show up. Best effort: it answers whether it started, and never fails, as the task runs on its
 * interval anyway.
 */
const runRoute = createDigitalExperienceServerRoute({
  endpoint: SESSIONS_RUN_ENDPOINT,
  options: { access: 'internal' },
  security: { authz: { requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.read] } },
  handler: async ({ getSessionsServices, logger }): Promise<{ started: boolean }> => {
    const { taskManager } = await getSessionsServices();
    if (!taskManager) {
      return { started: false };
    }
    try {
      return { started: await runSessionsSoon({ taskManager, logger }) };
    } catch (error) {
      // Every open empty tab asks every few seconds, so a task that can't be read doesn't flood the log.
      logger.debug(`Could not run the sessions task now: ${describeError(error)}`);
      return { started: false };
    }
  },
});

const facetValue = (maxLength: number) => z.string().min(1).max(maxLength).optional();
const durationMs = () =>
  z.coerce.number().int().min(0).max(SESSIONS_LIST_MAX_DURATION_MS).optional();

const listRoute = createDigitalExperienceServerRoute({
  endpoint: SESSIONS_LIST_ENDPOINT,
  options: { access: 'internal' },
  security: { authz: { requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.read] } },
  params: lazySchema(() =>
    z.object({
      path: z.object({ serviceName: serviceNameParam() }),
      query: z
        .object({
          start: isoDateTime(),
          end: isoDateTime(),
          query: z.string().max(SESSIONS_LIST_MAX_SEARCH_LENGTH).optional(),
          browser: facetValue(SESSIONS_LIST_MAX_FACET_LENGTHS.browser),
          os: facetValue(SESSIONS_LIST_MAX_FACET_LENGTHS.os),
          country: facetValue(SESSIONS_LIST_MAX_FACET_LENGTHS.country),
          entryPage: facetValue(SESSIONS_LIST_MAX_FACET_LENGTHS.entryPage),
          // All environments when left out, as in the applications list.
          environment: z.string().min(1).max(MAX_ENVIRONMENT_LENGTH).optional(),
          withJsErrors: z.stringbool().optional(),
          withFailedRequests: z.stringbool().optional(),
          withFrustration: z.stringbool().optional(),
          withReplay: z.stringbool().optional(),
          withoutUser: z.stringbool().optional(),
          frustrationTarget: facetValue(SESSIONS_LIST_MAX_FRUSTRATION_FILTER_LENGTH),
          frustrationPage: facetValue(SESSIONS_LIST_MAX_FRUSTRATION_FILTER_LENGTH),
          minDurationMs: durationMs(),
          maxDurationMs: durationMs(),
          sortField: z.enum(SESSION_SORT_FIELDS).default('start_time'),
          sortDirection: z.enum(['asc', 'desc']).default('desc'),
          page: z.coerce.number().int().min(0).max(SESSIONS_LIST_MAX_PAGE).default(0),
          perPage: z.coerce
            .number()
            .int()
            .min(1)
            .max(SESSIONS_LIST_MAX_PER_PAGE)
            .default(SESSIONS_LIST_DEFAULT_PER_PAGE),
        })
        .refine(({ start, end }) => Date.parse(start) < Date.parse(end), {
          message: '`start` must be before `end`',
          path: ['end'],
        })
        .refine(
          ({ minDurationMs, maxDurationMs }) =>
            minDurationMs === undefined ||
            maxDurationMs === undefined ||
            minDurationMs < maxDurationMs,
          { message: '`minDurationMs` must be below `maxDurationMs`', path: ['maxDurationMs'] }
        ),
    })
  ),
  handler: async ({ context, params, logger }): Promise<SessionListResponse> => {
    const { elasticsearch } = await context.core;
    const indices = await getIndices(context.core, logger);
    const {
      browser,
      os,
      country,
      entryPage,
      withJsErrors,
      withFailedRequests,
      withFrustration,
      withReplay,
      withoutUser,
      frustrationTarget,
      frustrationPage,
      minDurationMs,
      maxDurationMs,
      ...query
    } = params.query;
    try {
      return await listSessions(elasticsearch.client.asCurrentUser, {
        ...query,
        indices,
        serviceName: params.path.serviceName,
        facets: { browsers: browser, os, countries: country, entryPages: entryPage },
        filters: {
          withJsErrors,
          withFailedRequests,
          withFrustration,
          withReplay,
          withoutUser,
          frustrationTarget,
          frustrationPage,
          minDurationMs,
          maxDurationMs,
        },
      });
    } catch (error) {
      throw toReadError(error, logger, 'the sessions list');
    }
  },
});

const detailRoute = createDigitalExperienceServerRoute({
  endpoint: SESSION_DETAIL_ENDPOINT,
  options: { access: 'internal' },
  security: { authz: { requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.read] } },
  params: lazySchema(() =>
    z.object({
      path: z.object({
        serviceName: serviceNameParam(),
        sessionId: z.string().min(1).max(SESSIONS_MAX_ID_LENGTH),
      }),
    })
  ),
  handler: async ({ context, params, logger }): Promise<SessionDetailResponse> => {
    const { elasticsearch } = await context.core;
    const indices = await getIndices(context.core, logger);
    let session: SessionDetailResponse | null;
    try {
      session = await getSession(elasticsearch.client.asCurrentUser, { ...params.path, indices });
    } catch (error) {
      throw toReadError(error, logger, `session [${params.path.sessionId}]`);
    }
    if (!session) {
      throw notFound(sessionNotFoundMessage(params.path.sessionId));
    }
    return session;
  },
});

/** What happened in some of a session's page visits, loaded as the user opens them. */
const visitsRoute = createDigitalExperienceServerRoute({
  endpoint: SESSION_VISITS_ENDPOINT,
  options: { access: 'internal' },
  security: { authz: { requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.read] } },
  params: lazySchema(() =>
    z.object({
      path: z.object({
        serviceName: serviceNameParam(),
        sessionId: z.string().min(1).max(SESSIONS_MAX_ID_LENGTH),
      }),
      body: z.object({
        /** The `startTime` of each page visit, which names it. */
        startTimes: z.array(z.string().min(1).max(64)).min(1).max(SESSION_VISITS_MAX_PER_REQUEST),
      }),
    })
  ),
  handler: async ({ context, params, logger, plugins }): Promise<SessionVisitsResponse> => {
    const { elasticsearch } = await context.core;
    const indices = await getIndices(context.core, logger);
    let visits: SessionVisitsResponse | null;
    try {
      visits = await getSessionVisits(
        elasticsearch.client.asCurrentUser,
        { ...params.path, indices },
        params.body.startTimes
      );
    } catch (error) {
      throw toReadError(error, logger, `the page visits of session [${params.path.sessionId}]`);
    }
    if (!visits) {
      throw notFound(sessionNotFoundMessage(params.path.sessionId));
    }
    return withBackendSpans(visits, {
      esClient: createDigitalExperienceTracedEsClient({
        client: elasticsearch.client.asCurrentUser,
        logger,
      }),
      getBackendIndices: async () => {
        const { savedObjects } = await context.core;
        return getBackendTraceIndices(plugins.apmDataAccess, savedObjects.client);
      },
      logger,
    });
  },
});

/** Which of a session's page visits have activity matching a search, across the whole session. */
const visitMatchesRoute = createDigitalExperienceServerRoute({
  endpoint: SESSION_VISIT_MATCHES_ENDPOINT,
  options: { access: 'internal' },
  security: { authz: { requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.read] } },
  params: lazySchema(() =>
    z.object({
      path: z.object({
        serviceName: serviceNameParam(),
        sessionId: z.string().min(1).max(SESSIONS_MAX_ID_LENGTH),
      }),
      body: z.object({
        search: z.string().min(1).max(SESSIONS_LIST_MAX_SEARCH_LENGTH),
        kinds: z.array(z.enum(SESSION_ACTIVITY_KINDS)).max(SESSION_ACTIVITY_KINDS.length),
      }),
    })
  ),
  handler: async ({ context, params, logger }): Promise<SessionVisitMatchesResponse> => {
    const { elasticsearch } = await context.core;
    const indices = await getIndices(context.core, logger);
    let matches: SessionVisitMatchesResponse | null;
    try {
      matches = await getSessionVisitMatches(
        elasticsearch.client.asCurrentUser,
        { ...params.path, indices },
        params.body
      );
    } catch (error) {
      throw toReadError(error, logger, `a search of session [${params.path.sessionId}]`);
    }
    if (!matches) {
      throw notFound(sessionNotFoundMessage(params.path.sessionId));
    }
    return matches;
  },
});

/** A cursor holds a tab id and the sort values of one record, far below this. */
const REPLAY_CURSOR_MAX_LENGTH = 2048;

const replayEventsRoute = createDigitalExperienceServerRoute({
  endpoint: SESSION_REPLAY_EVENTS_ENDPOINT,
  options: { access: 'internal' },
  security: { authz: { requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.read] } },
  params: lazySchema(() =>
    z.object({
      path: z.object({
        serviceName: serviceNameParam(),
        sessionId: z.string().min(1).max(SESSIONS_MAX_ID_LENGTH),
      }),
      // Optional as a request without a query string has none; the first page has no cursor.
      query: z
        .object({
          cursor: z.string().min(1).max(REPLAY_CURSOR_MAX_LENGTH).optional(),
          /** The remote cluster the session lives on, whose records the recording is read from. */
          cluster: z
            .string()
            .min(1)
            .max(REMOTE_CLUSTER_NAME_MAX_LENGTH)
            .regex(REMOTE_CLUSTER_NAME_PATTERN)
            .optional(),
        })
        .optional(),
    })
  ),
  handler: async ({ context, params, logger }): Promise<SessionReplayEventsResponse> => {
    const { elasticsearch } = await context.core;
    const indices = await getIndices(context.core, logger);
    const cluster = params.query?.cluster;
    // A session lives on one cluster, so its recording is read from that one alone: another
    // cluster being down must not fail it, a session of this cluster included, which names none.
    // Only a cluster the space searches can be named. Under
    // cross-project search the name is the prefix of a linked project, which the space's routing
    // scopes, so there is no list of clusters to hold it against.
    if (
      cluster !== undefined &&
      !indices.isCrossProjectSearch &&
      !searchesCluster(indices, cluster)
    ) {
      throw badRequest(`The space does not search the cluster [${cluster}]`);
    }
    try {
      return await getSessionReplayEvents(elasticsearch.client.asCurrentUser, {
        ...params.path,
        indices: indicesOfSession(indices, cluster),
        cursor: params.query?.cursor,
        logger,
      });
    } catch (error) {
      if (error instanceof InvalidReplayCursorError) {
        throw badRequest(error.message);
      }
      throw toReadError(error, logger, `the replay of session [${params.path.sessionId}]`);
    }
  },
});

/** The sessions routes, keyed by endpoint; `plugin.ts` registers them. */
export const sessionsRouteRepository = {
  ...statusRoute,
  ...enableRoute,
  ...disableRoute,
  ...runRoute,
  ...listRoute,
  ...detailRoute,
  ...replayEventsRoute,
  ...visitsRoute,
  ...visitMatchesRoute,
};
