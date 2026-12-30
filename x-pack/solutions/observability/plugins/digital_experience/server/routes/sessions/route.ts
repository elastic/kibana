/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { badRequest, forbidden, internal, notFound } from '@hapi/boom';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { SecurityRequestHandlerContext } from '@kbn/core-security-server';
import { i18n } from '@kbn/i18n';
import { isoDateTime, lazySchema, z } from '@kbn/zod/v4';
import { DIGITAL_EXPERIENCE_API_PRIVILEGES } from '../../../common/feature';
import {
  decodeSessionFacets,
  SESSION_FACETS_PARAM_MAX_LENGTH,
  sessionFacetsParamIssue,
} from '../../../common/session_facets';
import {
  SESSIONS_LIST_DEFAULT_PER_PAGE,
  SESSIONS_LIST_MAX_DURATION_MS,
  SESSIONS_LIST_MAX_FACET_LENGTHS,
  SESSIONS_LIST_MAX_FRUSTRATION_FILTER_LENGTH,
  SESSIONS_LIST_MAX_SESSION_IDS,
  decodeSessionIds,
  SESSIONS_LIST_MAX_PAGE,
  SESSIONS_LIST_MAX_PER_PAGE,
  SESSIONS_LIST_MAX_SEARCH_LENGTH,
  SESSIONS_MAX_ID_LENGTH,
  SESSION_ACTIVITY_KINDS,
  SESSION_SORT_FIELDS,
  SESSION_VISITS_MAX_PER_REQUEST,
  type SessionDetailResponse,
  type SessionListResponse,
  type SessionsHistogramResponse,
  type SessionReplayEventsResponse,
  type SessionsStatus,
  type SessionsStatusResponse,
  type SessionVisitMatchesResponse,
  type SessionVisitsResponse,
} from '../../../common/sessions';
import {
  NO_ENCRYPTION_KEY_MESSAGE,
  SessionsEnableError,
  canEnableSessions,
  enableSessions,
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
  MOBILE_SESSIONS_PLATFORM,
  SESSIONS_PLATFORMS,
  type SessionsPlatform,
} from '../../services/sessions/sessions_platforms';
import { getSessionsStatusResponse } from '../../services/sessions/sessions_status';
import { comparisonFrom } from '../../services/sessions/summaries_reach';
import { canRateSessions } from '../overview/otel/summary_filters';
import { EXPERIENCE_RATINGS } from '../../../common/experience_rating';
import { getApdexThreshold } from '../../lib/apdex/apdex_thresholds';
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
import { getSummariesReachFor } from '../../lib/helpers/get_summaries_reach_for';
import { getSession, getSessionVisitMatches, getSessionVisits } from './get_session';
import { getSessionsHistogram, listSessions } from './list_sessions';
import {
  InvalidReplayCursorError,
  REPLAY_SEGMENT_ID_MAX_LENGTH,
  getSessionReplayEvents,
  getSessionReplayVideo,
  parseByteRange,
} from './session_replay';
import { withBackendSpans } from './with_backend_spans';

export const SESSIONS_STATUS_ENDPOINT = 'GET /internal/digital_experience/sessions/status';
export const SESSIONS_ENABLE_ENDPOINT = 'POST /internal/digital_experience/sessions/enable';
export const SESSIONS_DISABLE_ENDPOINT = 'POST /internal/digital_experience/sessions/disable';
export const SESSIONS_RUN_ENDPOINT = 'POST /internal/digital_experience/sessions/run';
export const SESSIONS_LIST_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/sessions';
/** Not under `sessions/`, where `{sessionId}` would take its name. */
export const SESSIONS_HISTOGRAM_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/sessions_histogram';
export const SESSION_DETAIL_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/sessions/{sessionId}';
export const SESSION_REPLAY_EVENTS_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/sessions/{sessionId}/replay/events';
export const SESSION_REPLAY_VIDEO_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/sessions/{sessionId}/replay/video/{segmentId}/{sequence}';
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

/**
 * The platforms any reader may set up: those not set up yet, or whose key no longer works. None
 * once sessions were turned off, which only managers turn back on.
 */
const platformsToSetUp = (status: SessionsStatusResponse): SessionsPlatform[] => {
  if (status.disabled) {
    return [];
  }
  const statuses: Record<string, SessionsStatus> = {
    [BROWSER_SESSIONS_PLATFORM.name]: status,
    [MOBILE_SESSIONS_PLATFORM.name]: status.mobile,
  };
  return SESSIONS_PLATFORMS.filter(({ name }) => needsSetUp(statuses[name]));
};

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
    if (platformsToSetUp(status).length === 0) {
      return withMobileEvents(status);
    }
    // Mirrored on the mobile status when it is one of the platforms being set up.
    const mobileNeedsSetUp = platformsToSetUp(status).some(
      ({ name }) => name === MOBILE_SESSIONS_PLATFORM.name
    );
    if (!taskManager || !canEncrypt) {
      const setUpBlocker = taskManager ? 'encryptionKey' : 'taskManager';
      return withMobileEvents({
        ...status,
        setUpBlocker,
        mobile: mobileNeedsSetUp ? { ...mobile, setUpBlocker } : mobile,
      });
    }
    const canEnable = await canEnableSessions({ client, canEncrypt, isServerless, logger });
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
        canEnable: mobileNeedsSetUp && canEnable,
        autoEnable: mobileNeedsSetUp && autoEnable,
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
  handler: async ({
    context,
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

    // Anyone can set sessions up or give them a working key again. Turning them back on, or
    // changing whose access a working task runs with, is for managers.
    const current = await getStatus();
    const platforms = canManage ? SESSIONS_PLATFORMS : platformsToSetUp(current);
    if (platforms.length === 0) {
      if (current.disabled) {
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
        platforms,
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
    // The app replaces its status with this one, so it keeps the Mobile tab while it builds.
    return withMobileEventsOf(elasticsearch.client.asCurrentUser, logger, await getStatus());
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

/** What the list and its chart filter the sessions by. */
const sessionFilterFields = () => ({
  start: isoDateTime(),
  end: isoDateTime(),
  query: z.string().max(SESSIONS_LIST_MAX_SEARCH_LENGTH).optional(),
  browser: facetValue(SESSIONS_LIST_MAX_FACET_LENGTHS.browser),
  os: facetValue(SESSIONS_LIST_MAX_FACET_LENGTHS.os),
  device: facetValue(SESSIONS_LIST_MAX_FACET_LENGTHS.device),
  country: facetValue(SESSIONS_LIST_MAX_FACET_LENGTHS.country),
  appVersion: facetValue(SESSIONS_LIST_MAX_FACET_LENGTHS.appVersion),
  entryPage: facetValue(SESSIONS_LIST_MAX_FACET_LENGTHS.entryPage),
  facets: z.string().max(SESSION_FACETS_PARAM_MAX_LENGTH).optional(),
  // All environments when left out, as in the applications list.
  environment: z.string().min(1).max(MAX_ENVIRONMENT_LENGTH).optional(),
  withJsErrors: z.stringbool().optional(),
  withFailedRequests: z.stringbool().optional(),
  withFrustration: z.stringbool().optional(),
  withReplay: z.stringbool().optional(),
  withoutUser: z.stringbool().optional(),
  experience: z.enum(EXPERIENCE_RATINGS).optional(),
  frustrationTarget: facetValue(SESSIONS_LIST_MAX_FRUSTRATION_FILTER_LENGTH),
  frustrationPage: facetValue(SESSIONS_LIST_MAX_FRUSTRATION_FILTER_LENGTH),
  visitedPage: facetValue(SESSIONS_LIST_MAX_FACET_LENGTHS.entryPage),
  failedRequestPage: facetValue(SESSIONS_LIST_MAX_FACET_LENGTHS.entryPage),
  exitPage: facetValue(SESSIONS_LIST_MAX_FACET_LENGTHS.entryPage),
  sessionIds: z
    .string()
    .max(SESSIONS_LIST_MAX_SESSION_IDS * (SESSIONS_MAX_ID_LENGTH + 1))
    .transform((value, ctx) => {
      const ids = decodeSessionIds(value);
      if (!ids) {
        ctx.addIssue({ code: 'custom', message: 'Invalid session ids' });
        return z.NEVER;
      }
      return ids;
    })
    .optional(),
  minDurationMs: durationMs(),
  maxDurationMs: durationMs(),
});

const refineSessionFilters = <
  T extends z.ZodType<{
    start: string;
    end: string;
    facets?: string;
    minDurationMs?: number;
    maxDurationMs?: number;
  }>,
>(
  schema: T
) =>
  schema
    .refine(({ start, end }) => Date.parse(start) < Date.parse(end), {
      message: '`start` must be before `end`',
      path: ['end'],
    })
    .refine(
      (query) => query.facets === undefined || !sessionFacetsParamIssue(query.facets, query),
      { message: 'Invalid or duplicate session facets', path: ['facets'] }
    )
    .refine(
      ({ minDurationMs, maxDurationMs }) =>
        minDurationMs === undefined || maxDurationMs === undefined || minDurationMs < maxDurationMs,
      { message: '`minDurationMs` must be below `maxDurationMs`', path: ['maxDurationMs'] }
    );

type SessionFilterQuery = z.infer<z.ZodObject<ReturnType<typeof sessionFilterFields>>>;

const filterParamsOf = ({
  browser,
  os,
  device,
  country,
  appVersion,
  entryPage,
  facets,
  withJsErrors,
  withFailedRequests,
  withFrustration,
  withReplay,
  withoutUser,
  experience,
  frustrationTarget,
  frustrationPage,
  visitedPage,
  failedRequestPage,
  exitPage,
  sessionIds,
  minDurationMs,
  maxDurationMs,
  ...rest
}: SessionFilterQuery) => {
  const complex = decodeSessionFacets({ facets });
  return {
    ...rest,
    facets: {
      browsers: browser ?? complex.browser,
      os: os ?? complex.os,
      devices: device ?? complex.device,
      countries: country ?? complex.country,
      appVersions: appVersion ?? complex.appVersion,
      entryPages: entryPage ?? complex.entryPage,
    },
    filters: {
      withJsErrors,
      withFailedRequests,
      withFrustration,
      withReplay,
      withoutUser,
      experience,
      frustrationTarget,
      frustrationPage,
      visitedPage,
      failedRequestPage,
      exitPage,
      sessionIds,
      minDurationMs,
      maxDurationMs,
    },
  };
};

const listRoute = createDigitalExperienceServerRoute({
  endpoint: SESSIONS_LIST_ENDPOINT,
  options: { access: 'internal' },
  security: { authz: { requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.read] } },
  params: lazySchema(() =>
    z.object({
      path: z.object({ serviceName: serviceNameParam() }),
      query: refineSessionFilters(
        z.object({
          ...sessionFilterFields(),
          preview: z.stringbool().optional(),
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
      ),
    })
  ),
  handler: async ({
    context,
    params,
    logger,
    getSessionsServices,
  }): Promise<SessionListResponse> => {
    const { elasticsearch, savedObjects } = await context.core;
    const indices = await getIndices(context.core, logger);
    const { sortField, sortDirection, page, perPage, preview, ...filterQuery } = params.query;
    try {
      // Read on every request, so a changed T applies to past sessions at once.
      const [reach, apdexThreshold] = await Promise.all([
        preview ? null : getSummariesReachFor({ indices, getSessionsServices, logger }),
        getApdexThreshold(savedObjects.client, params.path.serviceName, logger),
      ]);
      const end = Date.parse(filterQuery.end);
      const summariesFrom = canRateSessions(Date.parse(filterQuery.start), reach)
        ? comparisonFrom(reach, end)
        : null;
      const list = await listSessions(elasticsearch.client.asCurrentUser, {
        ...filterParamsOf(filterQuery),
        indices,
        summariesFrom,
        comparisonLagMs: reach ? Math.max(0, end - reach.until) : 0,
        serviceName: params.path.serviceName,
        apdexThresholdMs: apdexThreshold.thresholdMs,
        sortField,
        sortDirection,
        page: preview ? 0 : page,
        perPage: preview ? 0 : perPage,
      });
      return { ...list, apdexThreshold };
    } catch (error) {
      throw toReadError(error, logger, 'the sessions list');
    }
  },
});

/** The sessions over time, which the list's chart draws: the same filters as the list. */
const histogramRoute = createDigitalExperienceServerRoute({
  endpoint: SESSIONS_HISTOGRAM_ENDPOINT,
  options: { access: 'internal' },
  security: { authz: { requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.read] } },
  params: lazySchema(() =>
    z.object({
      path: z.object({ serviceName: serviceNameParam() }),
      query: refineSessionFilters(z.object(sessionFilterFields())),
    })
  ),
  handler: async ({ context, params, logger }): Promise<SessionsHistogramResponse> => {
    const { elasticsearch, savedObjects } = await context.core;
    const indices = await getIndices(context.core, logger);
    try {
      const apdexThreshold = await getApdexThreshold(
        savedObjects.client,
        params.path.serviceName,
        logger
      );
      return await getSessionsHistogram(elasticsearch.client.asCurrentUser, {
        ...filterParamsOf(params.query),
        indices,
        serviceName: params.path.serviceName,
        apdexThresholdMs: apdexThreshold.thresholdMs,
      });
    } catch (error) {
      throw toReadError(error, logger, 'the sessions chart');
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
    const { elasticsearch, savedObjects } = await context.core;
    const indices = await getIndices(context.core, logger);
    let session: SessionDetailResponse | null;
    try {
      const apdexThreshold = await getApdexThreshold(
        savedObjects.client,
        params.path.serviceName,
        logger
      );
      session = await getSession(elasticsearch.client.asCurrentUser, {
        ...params.path,
        indices,
        apdexThresholdMs: apdexThreshold.thresholdMs,
      });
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

const replayClusterParam = () =>
  z
    .string()
    .min(1)
    .max(REMOTE_CLUSTER_NAME_MAX_LENGTH)
    .regex(REMOTE_CLUSTER_NAME_PATTERN)
    .optional();

/**
 * Ensures a requested remote cluster is searched by the current space. Under cross-project search
 * the name is the prefix of a linked project, which the space's routing scopes, so there is no
 * list of clusters to check it against.
 */
const assertReplayClusterAllowed = (
  indices: Awaited<ReturnType<typeof getIndices>>,
  cluster: string | undefined
) => {
  if (
    cluster !== undefined &&
    !indices.isCrossProjectSearch &&
    !searchesCluster(indices, cluster)
  ) {
    throw badRequest(`The space does not search the cluster [${cluster}]`);
  }
};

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
          cluster: replayClusterParam(),
        })
        .optional(),
    })
  ),
  handler: async ({ context, params, request, logger }): Promise<SessionReplayEventsResponse> => {
    const { elasticsearch } = await context.core;
    const indices = await getIndices(context.core, logger);
    const cluster = params.query?.cluster;
    assertReplayClusterAllowed(indices, cluster);
    try {
      return await getSessionReplayEvents(elasticsearch.client.asCurrentUser, {
        ...params.path,
        indices: indicesOfSession(indices, cluster),
        cursor: params.query?.cursor,
        basePath: request.basePath ?? '',
        cluster,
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

const VIDEO_CACHE_CONTROL = 'private, no-store';

const replayVideoRoute = createDigitalExperienceServerRoute({
  endpoint: SESSION_REPLAY_VIDEO_ENDPOINT,
  options: { access: 'internal' },
  security: { authz: { requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.read] } },
  params: lazySchema(() =>
    z.object({
      path: z.object({
        serviceName: serviceNameParam(),
        sessionId: z.string().min(1).max(SESSIONS_MAX_ID_LENGTH),
        segmentId: z.string().min(1).max(REPLAY_SEGMENT_ID_MAX_LENGTH),
        sequence: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
      }),
      query: z
        .object({
          cluster: replayClusterParam(),
        })
        .optional(),
    })
  ),
  handler: async ({ context, params, request, response, logger }) => {
    const { elasticsearch } = await context.core;
    const indices = await getIndices(context.core, logger);
    const cluster = params.query?.cluster;
    assertReplayClusterAllowed(indices, cluster);

    let video: Buffer | null;
    try {
      video = await getSessionReplayVideo(elasticsearch.client.asCurrentUser, {
        ...params.path,
        indices: indicesOfSession(indices, cluster),
      });
    } catch (error) {
      throw toReadError(error, logger, `the replay video of session [${params.path.sessionId}]`);
    }

    if (!video) {
      throw notFound('Replay video segment not found');
    }

    const rawRange = request.headers?.range;
    const rangeHeader = Array.isArray(rawRange) ? rawRange[0] : rawRange;
    if (rangeHeader === undefined) {
      return response.ok({
        body: video,
        headers: {
          'content-type': 'video/mp4',
          'content-length': String(video.byteLength),
          'accept-ranges': 'bytes',
          'cache-control': VIDEO_CACHE_CONTROL,
          'x-content-type-options': 'nosniff',
        },
      });
    }

    const parsedRange = parseByteRange(rangeHeader, video.byteLength);
    if (parsedRange.kind === 'unsatisfiable') {
      return response.custom({
        statusCode: 416,
        body: '',
        bypassErrorFormat: true,
        headers: {
          'content-range': `bytes */${video.byteLength}`,
          'accept-ranges': 'bytes',
          'cache-control': 'private, no-store',
        },
      });
    }

    const slice = video.subarray(parsedRange.start, parsedRange.end + 1);
    return response.custom({
      statusCode: 206,
      body: slice,
      headers: {
        'content-type': 'video/mp4',
        'content-range': `bytes ${parsedRange.start}-${parsedRange.end}/${video.byteLength}`,
        'content-length': String(slice.byteLength),
        'accept-ranges': 'bytes',
        'cache-control': VIDEO_CACHE_CONTROL,
        'x-content-type-options': 'nosniff',
      },
    });
  },
});

/** The sessions routes, keyed by endpoint; `plugin.ts` registers them. */
export const sessionsRouteRepository = {
  ...statusRoute,
  ...enableRoute,
  ...disableRoute,
  ...runRoute,
  ...listRoute,
  ...histogramRoute,
  ...detailRoute,
  ...replayEventsRoute,
  ...replayVideoRoute,
  ...visitsRoute,
  ...visitMatchesRoute,
};
