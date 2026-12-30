/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { type DiagnosticResult, errors } from '@elastic/elasticsearch';
import Boom from '@hapi/boom';
import { setTimeout as delay } from 'timers/promises';

import {
  type CoreSetup,
  type CoreStart,
  type ElasticsearchClient,
  type KibanaRequest,
  type PluginInitializerContext,
  SavedObjectsErrorHelpers,
} from '@kbn/core/server';
import type { Headers } from '@kbn/core-http-server';
import { kibanaRequestFactory } from '@kbn/core-http-server-utils';
import {
  ES_CLIENT_AUTHENTICATION_HEADER,
  UIAM_INTERNAL_CALLER_ATTESTATION_HEADER,
  type UiamAPIKeysType,
} from '@kbn/core-security-server';
import { ROUTE_TAG_AUTH_FLOW } from '@kbn/security-plugin/server';
import { restApiKeySchema } from '@kbn/security-plugin-types-server';
import {
  type BulkUpdateTaskResult,
  type ConcreteTaskInstance,
  getUiamApiKeySecret,
  TaskCost,
  type TaskManagerSetupContract,
  type TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import { boundedString, z, lazySchema } from '@kbn/zod';

import type { PluginStartDependencies } from '.';
import {
  CredentialRecovery,
  credentialRecoverySchema,
  runConcurrentOperations,
} from './credential_recovery';
import { booleanSchema, durationSchema, numberSchema } from './validation';

export const SESSION_INDEX_CLEANUP_TASK_NAME = 'session_cleanup';

const SELF_CLIENT_ES_TARGET = '/internal/test_endpoints/self_client/fake_request';
const SELF_CLIENT_OAUTH_TARGET = '/internal/test_endpoints/self_client/oauth_me';
const SELF_CLIENT_PROFILE_TARGET = '/internal/test_endpoints/self_client/current_profile';
const SELF_CLIENT_OAUTH_PROFILE_TARGET =
  '/internal/test_endpoints/self_client/oauth_current_profile';
const SELF_CLIENT_TARGET_PATH = lazySchema(() =>
  z.enum([SELF_CLIENT_ES_TARGET, SELF_CLIENT_OAUTH_TARGET]).optional()
);

interface CurrentProfileBody {
  profileId: string | null;
  profileUid: string | null;
}

const getReceivedSelfCallHeaders = (headers: Headers, uiam: UiamAPIKeysType | null) => {
  const clientAuthentication = headers[ES_CLIENT_AUTHENTICATION_HEADER];
  const isOwn = [clientAuthentication ?? []]
    .flat()
    .some((value) => uiam?.isOwnClientAuthentication(value));

  return {
    clientAuthentication: clientAuthentication === undefined ? 'absent' : isOwn ? 'own' : 'other',
    attestation: headers[UIAM_INTERNAL_CALLER_ATTESTATION_HEADER] !== undefined,
  };
};

/**
 * A fake request that carries `credential`, for the routes that act on behalf of one. Without a
 * credential, the incoming request is used as it is.
 */
const withCredential = (
  request: KibanaRequest,
  { authcScheme = 'ApiKey', credential }: { authcScheme?: string; credential?: string }
): KibanaRequest =>
  credential
    ? kibanaRequestFactory({
        headers: { ...request.headers, authorization: `${authcScheme} ${credential}` },
        path: request.url.pathname,
      })
    : request;

export function initRoutes(
  initializerContext: PluginInitializerContext,
  core: CoreSetup<PluginStartDependencies>,
  taskManagerSetup: TaskManagerSetupContract
) {
  const logger = initializerContext.logger.get();
  // Capture once — reading esClient.openPointInTime on disable would recapture the mock.
  let unpatchedOpenPointInTime: ElasticsearchClient['openPointInTime'] | undefined;

  const authenticationAppOptions = { simulateUnauthorized: false };
  core.http.resources.register(
    {
      path: '/authentication/app',
      validate: false,
      security: { authz: { enabled: false, reason: '' } },
    },
    async (context, request, response) => {
      if (authenticationAppOptions.simulateUnauthorized) {
        return response.unauthorized();
      }
      return response.renderCoreApp();
    }
  );

  const router = core.http.createRouter();

  const PREAUTH_HOLD_HEADER = 'x-elastic-preauth-hold';
  const PREAUTH_HOLD_ID_MAX_LENGTH = 64;
  const PREAUTH_HOLD_TIMEOUT_MS = 10_000;
  const PREAUTH_HOLD_PATH_PREFIX = '/authentication/preauth_holds';

  interface PreauthHoldSocketSnapshot {
    authorized: boolean | null;
    peerCertificateNull: boolean;
  }

  interface PreauthHoldState {
    parked: boolean;
    continuedAfterHold: boolean;
    authCompleted: boolean;
    // Sticky: set once the client cancels the request (HTTP/2 RST_STREAM). Unlike the socket
    // snapshot this is not re-read per poll, so it survives the stream going away.
    aborted: boolean;
    snapshotSocket: () => PreauthHoldSocketSnapshot;
    release: () => void;
  }

  const preauthHolds = new Map<string, PreauthHoldState>();

  const readHoldId = (value: string | string[] | undefined): string | undefined => {
    if (value === undefined) {
      return undefined;
    }
    const holdId = Array.isArray(value) ? value[0] : value;
    if (!holdId || holdId.length > PREAUTH_HOLD_ID_MAX_LENGTH) {
      return undefined;
    }
    return holdId;
  };

  const snapshotSocket = (request: KibanaRequest): PreauthHoldSocketSnapshot => ({
    authorized: request.socket.authorized ?? null,
    peerCertificateNull: request.socket.getPeerCertificate(true) === null,
  });

  // Park inside PKIAuthenticationProvider.authenticate, not onPreAuth.
  // Hapi's request cycle bails when `_isReplied` is set (see @hapi/hapi Request._lifecycle).
  // RST_STREAM during onPreAuth emits `aborted`, Hapi replies immediately, and Auth never runs —
  // so PKI never sees the destroyed-stream socket and the Scout test false-greens.
  // Wrapping the already-loaded provider keeps us inside the in-flight Auth cycle function after
  // session lookup, which is the window that invalidates the shared ES token (kibana#258232).
  const findPkiAuthenticationProvider = () => {
    for (const [moduleId, cached] of Object.entries(require.cache)) {
      const normalizedId = moduleId.replaceAll('\\', '/');
      if (normalizedId.includes('.test.')) {
        continue;
      }
      if (
        !normalizedId.endsWith('/authentication/providers/pki.ts') &&
        !normalizedId.endsWith('/authentication/providers/pki.js')
      ) {
        continue;
      }
      const providerClass = (
        cached?.exports as
          | {
              PKIAuthenticationProvider?: {
                prototype: {
                  authenticate: (request: KibanaRequest, ...args: unknown[]) => Promise<unknown>;
                };
              };
            }
          | undefined
      )?.PKIAuthenticationProvider;
      if (typeof providerClass?.prototype.authenticate === 'function') {
        return providerClass;
      }
    }
    const pkiModules = Object.keys(require.cache)
      .filter((moduleId) => moduleId.includes('pki'))
      .join(', ');
    throw new Error(
      `security-test-endpoints could not locate PKIAuthenticationProvider to install the HTTP/2 preauth hold. pki modules in require.cache: ${
        pkiModules || '(none)'
      }`
    );
  };

  let pkiAuthenticateHoldInstalled = false;
  const installPkiAuthenticateHold = () => {
    if (pkiAuthenticateHoldInstalled) {
      return;
    }

    const pkiProviderClass = findPkiAuthenticationProvider();
    const originalPkiAuthenticate = pkiProviderClass.prototype.authenticate;
    // Preserve every argument, including the session reauthentication options, in both hold paths.
    pkiProviderClass.prototype.authenticate = async function wrappedPkiAuthenticate(
      this: unknown,
      ...args: Parameters<typeof originalPkiAuthenticate>
    ) {
      const [request] = args;
      const holdId = readHoldId(request.headers[PREAUTH_HOLD_HEADER]);
      if (!holdId) {
        return originalPkiAuthenticate.apply(this, args);
      }

      preauthHolds.get(holdId)?.release();

      const deferred: { resolve: () => void } = { resolve: () => undefined };
      const released = new Promise<void>((resolve) => {
        deferred.resolve = resolve;
      });

      const hold: PreauthHoldState = {
        parked: true,
        continuedAfterHold: false,
        authCompleted: false,
        aborted: false,
        snapshotSocket: () => snapshotSocket(request),
        release: () => deferred.resolve(),
      };
      preauthHolds.set(holdId, hold);

      // Subscribe before parking: `getEvents` only builds the observable, and the underlying
      // 'close' listener attaches on first subscribe. Under HTTP/2 this is how RST_STREAM
      // becomes observable server-side — the session socket itself is unaffected by a single
      // stream being destroyed, so it can no longer be used to detect the cancellation.
      const abortSubscription = request.events.aborted$.subscribe(() => {
        hold.aborted = true;
      });

      let timeoutId: NodeJS.Timeout | undefined;
      try {
        await Promise.race([
          released,
          new Promise<void>((resolve) => {
            timeoutId = setTimeout(resolve, PREAUTH_HOLD_TIMEOUT_MS);
          }),
        ]);
      } finally {
        if (timeoutId !== undefined) {
          clearTimeout(timeoutId);
        }
      }

      hold.continuedAfterHold = true;
      try {
        return await originalPkiAuthenticate.apply(this, args);
      } finally {
        hold.authCompleted = true;
        hold.parked = false;
        abortSubscription.unsubscribe();
        // Keep the completed hold around long enough for the test to observe `authCompleted`,
        // then evict so the map does not retain the request (and its socket) indefinitely.
        setTimeout(() => {
          if (preauthHolds.get(holdId) === hold) {
            preauthHolds.delete(holdId);
          }
        }, PREAUTH_HOLD_TIMEOUT_MS).unref();
      }
    };

    pkiAuthenticateHoldInstalled = true;
    logger.info('Installed PKI authenticate preauth hold for HTTP/2 stream-cancel tests.');
  };

  try {
    installPkiAuthenticateHold();
  } catch (err) {
    logger.warn(
      `PKI preauth hold was not installed during setup; will retry at start. ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  void core
    .getStartServices()
    .then(() => installPkiAuthenticateHold())
    .catch((err) => {
      logger.error(
        `PKI preauth hold could not be installed at start; the preauth hold test routes will not function. ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    });

  const unauthenticatedTestRouteSecurity = {
    authc: {
      enabled: false as const,
      reason:
        'This route is part of a security functional test plugin and does not require authentication.',
    },
    authz: {
      enabled: false as const,
      reason: 'This route is opted out from authorization',
    },
  };

  const holdIdParams = {
    params: z.strictObject({
      id: boundedString({ minLength: 1, maxLength: PREAUTH_HOLD_ID_MAX_LENGTH }),
    }),
  };

  router.get(
    {
      path: `${PREAUTH_HOLD_PATH_PREFIX}/{id}`,
      security: unauthenticatedTestRouteSecurity,
      validate: holdIdParams,
    },
    (_context, request, response) => {
      const hold = preauthHolds.get(request.params.id);
      const socket = hold?.snapshotSocket();
      return response.ok({
        body: {
          parked: hold?.parked ?? false,
          continuedAfterHold: hold?.continuedAfterHold ?? false,
          authCompleted: hold?.authCompleted ?? false,
          aborted: hold?.aborted ?? false,
          authorized: socket?.authorized ?? null,
          peerCertificateNull: socket?.peerCertificateNull ?? false,
        },
      });
    }
  );

  router.post(
    {
      path: `${PREAUTH_HOLD_PATH_PREFIX}/{id}/release`,
      security: unauthenticatedTestRouteSecurity,
      validate: holdIdParams,
      options: { xsrfRequired: false },
    },
    (_context, request, response) => {
      const hold = preauthHolds.get(request.params.id);
      if (!hold) {
        return response.notFound();
      }
      hold.release();
      return response.ok();
    }
  );

  for (const isAuthFlow of [true, false]) {
    router.get(
      {
        path: `/authentication/app/${isAuthFlow ? 'auth_flow' : 'not_auth_flow'}`,
        security: {
          ...(!isAuthFlow
            ? {
                authc: {
                  enabled: false as const,
                  reason:
                    'This route is part of a security functional test plugin and does not require authentication.',
                },
              }
            : {}),
          authz: {
            enabled: false,
            reason: 'This route is opted out from authorization',
          },
        },
        validate: {
          query: z
            .strictObject({
              statusCode: numberSchema.optional(),
              message: boundedString
                .warn({ maxLength: 4096, label: 'test_endpoints.authentication.message' })
                .optional(),
            })
            .prefault({}),
        },
        ...(isAuthFlow ? { options: { tags: [ROUTE_TAG_AUTH_FLOW] } } : {}),
      },
      (context, request, response) => {
        if (request.query.statusCode) {
          return response.customError({
            statusCode: request.query.statusCode,
            body: request.query.message ?? `${request.query.statusCode} response`,
          });
        }

        return response.ok({ body: isAuthFlow ? 'Auth flow complete' : 'Not auth flow complete' });
      }
    );
  }

  router.post(
    {
      path: '/authentication/app/setup',
      security: {
        authc: {
          enabled: false,
          reason:
            'This route is part of a security functional test plugin and does not require authentication.',
        },
        authz: {
          enabled: false,
          reason: 'This route is opted out from authorization',
        },
      },
      validate: { body: z.strictObject({ simulateUnauthorized: booleanSchema }) },
      options: { xsrfRequired: false },
    },
    (context, request, response) => {
      authenticationAppOptions.simulateUnauthorized = request.body.simulateUnauthorized;
      return response.ok();
    }
  );

  router.post(
    {
      path: '/authentication/slow/me',
      security: {
        authz: {
          enabled: false,
          reason: 'This route is opted out from authorization',
        },
      },
      validate: {
        body: z.strictObject({
          duration: durationSchema,
          client: z.enum(['request-context', 'start-contract', 'custom']),
        }),
      },
      options: { xsrfRequired: false },
    },
    async (context, request, response) => {
      const slowLog = logger.get('slow/me');
      slowLog.info(`Received request ${JSON.stringify(request.body)}.`);

      let scopedClient;
      if (request.body.client === 'start-contract') {
        scopedClient = (await core.getStartServices())[0].elasticsearch.client.asScoped(request);
      } else if (request.body.client === 'request-context') {
        scopedClient = (await context.core).elasticsearch.client;
      } else {
        scopedClient = (await core.getStartServices())[0].elasticsearch
          .createClient('custom')
          .asScoped(request);
      }

      await scopedClient.asCurrentUser.security.authenticate();
      slowLog.info(
        `Performed initial authentication request, waiting (${request.body.duration.asSeconds()}s)...`
      );

      // 2. Wait specified amount of time.
      await new Promise((resolve) => setTimeout(resolve, request.body.duration.asMilliseconds()));
      slowLog.info(`Waiting is done, performing final authentication request.`);

      // 3. Make authentication request once again and return result.
      try {
        const body = await scopedClient.asCurrentUser.security.authenticate();
        slowLog.info(
          `Successfully performed final authentication request: ${JSON.stringify(body)}`
        );
        return response.ok({ body });
      } catch (err) {
        slowLog.error(
          `Failed to perform final authentication request: ${
            err instanceof errors.ResponseError ? JSON.stringify(err.body) : err.message
          }`
        );

        throw err;
      }
    }
  );

  router.post(
    {
      path: '/internal/test_endpoints/authentication/credential_recovery',
      options: { access: 'internal', timeout: { idleSocket: 150_000 } },
      security: {
        authz: {
          enabled: false,
          reason:
            'Test endpoint exercising session recovery through scoped calls and API key grants',
        },
      },
      validate: { body: credentialRecoverySchema },
    },
    async (_context, request, response) => {
      const [coreStart] = await core.getStartServices();
      const recovery = new CredentialRecovery(coreStart, request, request.body);
      let failure: Error | undefined;

      try {
        await recovery.run();
      } catch (error) {
        logger.error(
          `Credential recovery scenario '${request.body.scenario}' failed: ${error.message}`
        );
        failure = error;
      } finally {
        await recovery.cleanup();
      }

      const body = recovery.getResult(failure);
      if (failure) {
        return response.customError({
          statusCode: Boom.isBoom(failure) ? failure.output.statusCode : 500,
          bypassErrorFormat: true,
          body: { ...body, message: failure.message },
        });
      }

      return response.ok({ body });
    }
  );

  const authenticationTaskType = 'securityTestEndpoints:authentication';
  taskManagerSetup.registerTaskDefinitions({
    [authenticationTaskType]: {
      title: 'Authentication test no-op',
      description: 'Tests API key grants during task scheduling without executing work.',
      timeout: '10s',
      cost: TaskCost.Tiny,
      maxAttempts: 1,
      createTaskRunner: () => ({ run: async () => undefined }),
    },
  });

  router.post(
    {
      path: '/internal/test_endpoints/authentication/tasks',
      options: { access: 'internal' },
      security: {
        authz: {
          enabled: false,
          reason: 'Test endpoint exercising session recovery during Task Manager API key grants',
        },
      },
      validate: {
        query: z
          .strictObject({
            waitMs: numberSchema.pipe(z.number().min(0).max(20_000)).default(0),
            count: numberSchema.pipe(z.number().min(1).max(3)).default(1),
            concurrent: booleanSchema.default(false),
            authenticateFirst: booleanSchema.default(false),
          })
          .prefault({}),
      },
    },
    async (context, request, response) => {
      const [, { taskManager }] = await core.getStartServices();
      const { waitMs, count, concurrent, authenticateFirst } = request.query;
      const tasks: Array<{ id: string; apiKeyId: string | undefined }> = [];

      const scheduleTask = async () => {
        const task = await taskManager.schedule(
          {
            taskType: authenticationTaskType,
            runAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
            params: {},
            state: {},
          },
          { request }
        );
        tasks.push({ id: task.id, apiKeyId: task.userScope?.apiKeyId });
      };

      try {
        // Expire the token inside this request, after HTTP authentication has completed.
        await delay(waitMs);
        if (authenticateFirst) {
          const { elasticsearch } = await context.core;
          await elasticsearch.client.asCurrentUser.security.authenticate();
        }

        if (concurrent) {
          await runConcurrentOperations(Array.from({ length: count }, scheduleTask));
        } else {
          for (let index = 0; index < count; index++) {
            await scheduleTask();
          }
        }
      } catch (error) {
        await runConcurrentOperations(tasks.map(({ id }) => taskManager.removeIfExists(id)));
        return response.customError({
          statusCode: Boom.isBoom(error) ? error.output.statusCode : 500,
          body: { message: error.message },
        });
      }

      const [task, ...additionalTasks] = tasks;
      return response.ok({
        body: { ...task, ...(additionalTasks.length ? { additionalTasks } : {}) },
      });
    }
  );

  router.delete(
    {
      path: '/internal/test_endpoints/authentication/tasks/{taskId}',
      options: { access: 'internal' },
      security: {
        authz: {
          enabled: false,
          reason: 'Test endpoint removing a task created by an authentication test',
        },
      },
      validate: {
        params: z.strictObject({ taskId: boundedString({ minLength: 1, maxLength: 128 }) }),
      },
    },
    async (_context, request, response) => {
      const [, { taskManager }] = await core.getStartServices();
      const { taskId } = request.params;
      try {
        // Remove only tasks this plugin scheduled, never unrelated background tasks.
        const { taskType } = await taskManager.get(taskId);
        if (taskType !== authenticationTaskType) {
          return response.forbidden({ body: { message: 'Only authentication test tasks.' } });
        }
      } catch (error) {
        if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
          return response.noContent();
        }
        throw error;
      }

      await taskManager.removeIfExists(taskId);
      return response.noContent();
    }
  );

  router.get(
    {
      path: '/authentication/fast/me',
      security: {
        authz: {
          enabled: false,
          reason: `This route delegates authorization to Core's security service; there must be an authenticated user for this route to return information`,
        },
        authc: {
          enabled: 'minimal',
          reason: `This route is optimized for performant retrieval of the current user's information`,
        },
      },
      validate: false,
      options: {
        access: 'public',
        excludeFromOAS: true,
      },
    },
    async (context, request, response) => {
      const { security: coreSecurity, elasticsearch } = await context.core;
      return response.ok({
        body: {
          principal: coreSecurity.authc.getCurrentUser()!,
          hasManage: await elasticsearch.client.asCurrentUser.security.hasPrivileges({
            cluster: ['manage'],
          }),
        },
      });
    }
  );

  router.post(
    {
      path: '/api_keys/_grant',
      security: {
        authz: {
          enabled: false,
          reason: 'This route is opted out from authorization',
        },
      },
      validate: { body: restApiKeySchema },
    },
    async (context, request, response) => {
      const [, { security }] = await core.getStartServices();
      const apiKey = await security.authc.apiKeys.grantAsInternalUser(request, request.body);
      if (!apiKey) {
        throw new Error(
          `Couldn't generate API key with the following parameters: ${JSON.stringify(request.body)}`
        );
      }

      return response.ok({ body: apiKey });
    }
  );

  async function waitUntilTaskIsIdle(taskManager: TaskManagerStartContract) {
    logger.info(`Waiting until session cleanup task is in idle.`);

    const RETRY_SCALE_DURATION = 1000;
    let retriesElapsed = 0;
    let taskInstance: ConcreteTaskInstance;
    while (retriesElapsed < 15 /** max around ~100s **/) {
      await new Promise((resolve) => setTimeout(resolve, retriesElapsed * RETRY_SCALE_DURATION));

      try {
        taskInstance = await taskManager.get(SESSION_INDEX_CLEANUP_TASK_NAME);
        if (taskInstance.status === 'idle') {
          logger.info(`Session cleanup task is in idle state: ${JSON.stringify(taskInstance)}.`);
          return;
        }
      } catch (err) {
        logger.error(`Failed to fetch task: ${err?.message || err}.`);
        throw err;
      }

      if (++retriesElapsed < 15) {
        logger.warn(
          `Session cleanup task is NOT in idle state (waiting for ${
            retriesElapsed * RETRY_SCALE_DURATION
          }ms before retrying): ${JSON.stringify(taskInstance)}.`
        );
      } else {
        logger.error(
          `Failed to wait until session cleanup tasks enters an idle state: ${JSON.stringify(
            taskInstance
          )}.`
        );
      }
    }
  }

  async function refreshTaskManagerIndex(
    enabled: boolean,
    coreStart: CoreStart,
    taskManager: TaskManagerStartContract
  ) {
    // Refresh task manager index before trying to modify a task document.
    // Might not be needed once https://github.com/elastic/kibana/pull/148985 is merged.
    try {
      logger.info(
        `Refreshing task manager index (enabled: ${enabled}), current task: ${JSON.stringify(
          await taskManager.get(SESSION_INDEX_CLEANUP_TASK_NAME)
        )}...`
      );

      const refreshResult = await coreStart.elasticsearch.client.asInternalUser.indices.refresh({
        index: '.kibana_task_manager',
        expand_wildcards: 'all',
      });

      logger.info(
        `Successfully refreshed task manager index (enabled: ${enabled}), refresh result: ${JSON.stringify(
          refreshResult
        )}, current task: ${JSON.stringify(
          await taskManager.get(SESSION_INDEX_CLEANUP_TASK_NAME)
        )}.`
      );
    } catch (err) {
      logger.error(
        `Failed to refresh task manager index (enabled: ${enabled}): ${err?.message || err}.`
      );
    }
  }

  router.post(
    {
      path: '/session/_run_cleanup',
      security: {
        authz: {
          enabled: false,
          reason: 'This route is opted out from authorization',
        },
      },
      validate: false,
    },
    async (context, request, response) => {
      const [, { taskManager }] = await core.getStartServices();
      await taskManager.runSoon(SESSION_INDEX_CLEANUP_TASK_NAME);
      return response.ok();
    }
  );

  router.post(
    {
      path: '/session/toggle_cleanup_task',
      security: {
        authz: {
          enabled: false,
          reason: 'This route is opted out from authorization',
        },
      },
      validate: { body: z.strictObject({ enabled: booleanSchema }) },
    },
    async (context, request, response) => {
      const [coreStart, { taskManager }] = await core.getStartServices();
      logger.info(`Toggle session cleanup task (enabled: ${request.body.enabled}).`);

      await refreshTaskManagerIndex(request.body.enabled, coreStart, taskManager);

      let bulkEnableDisableResult: BulkUpdateTaskResult;
      try {
        if (request.body.enabled) {
          logger.info(
            `Going to enable the following task: ${JSON.stringify(
              await taskManager.get(SESSION_INDEX_CLEANUP_TASK_NAME)
            )}.`
          );
          bulkEnableDisableResult = await taskManager.bulkEnable(
            [SESSION_INDEX_CLEANUP_TASK_NAME],
            true /** runSoon **/
          );
        } else {
          bulkEnableDisableResult = await taskManager.bulkDisable([
            SESSION_INDEX_CLEANUP_TASK_NAME,
          ]);
        }

        await refreshTaskManagerIndex(request.body.enabled, coreStart, taskManager);

        // Make sure that the task enters idle state before acknowledging that task was disabled.
        if (!request.body.enabled) {
          await waitUntilTaskIsIdle(taskManager);
        }
      } catch (err) {
        logger.error(
          `Failed to toggle session cleanup task (enabled: ${request.body.enabled}): ${
            err?.message || err
          }.`
        );
        throw err;
      }

      logger.info(
        `Successfully toggled session cleanup task (enabled: ${
          request.body.enabled
        }, enable/disable response: ${JSON.stringify(bulkEnableDisableResult)}).`
      );

      return response.ok();
    }
  );

  router.post(
    {
      path: '/session/_refresh_session_index',
      security: {
        authz: {
          enabled: false,
          reason: 'This route is opted out from authorization',
        },
      },
      validate: false,
    },
    async (context, request, response) => {
      const [coreStart] = await core.getStartServices();
      await coreStart.elasticsearch.client.asInternalUser.indices.refresh({
        index: '.kibana_security_session*',
        expand_wildcards: 'all',
        ignore_unavailable: true,
      });
      return response.ok();
    }
  );

  router.post(
    {
      path: '/session/_remove_created_at',
      security: {
        authz: {
          enabled: false,
          reason: 'This route is opted out from authorization',
        },
      },
      validate: {
        body: z.strictObject({
          ids: z.array(boundedString({ maxLength: 1024 })).max(100),
        }),
      },
    },
    async (context, request, response) => {
      const { ids } = request.body;
      const [coreStart] = await core.getStartServices();
      await coreStart.elasticsearch.client.asInternalUser.updateByQuery({
        index: '.kibana_security_session*',
        script: 'ctx._source.remove("createdAt")',
        query: { ids: { values: ids } },
        refresh: true,
      });
      return response.ok();
    }
  );

  router.post(
    {
      path: '/simulate_point_in_time_failure',
      security: {
        authc: {
          enabled: false,
          reason:
            'This route is part of a security functional test plugin and does not require authentication.',
        },
        authz: {
          enabled: false,
          reason: 'This route is opted out from authorization',
        },
      },
      validate: { body: z.strictObject({ simulateOpenPointInTimeFailure: booleanSchema }) },
      options: { xsrfRequired: false },
    },
    async (context, request, response) => {
      const esClient = (await context.core).elasticsearch.client.asInternalUser;
      const originalOpenPointInTime = unpatchedOpenPointInTime ?? esClient.openPointInTime;
      unpatchedOpenPointInTime = originalOpenPointInTime;

      if (request.body.simulateOpenPointInTimeFailure) {
        // @ts-expect-error
        esClient.openPointInTime = async function (params, options) {
          const { index } = params;
          if (index.includes('kibana_security_session')) {
            // Throw a ResponseError to match the real ES client behaviour: the client never
            // returns a plain 503 response object; it always throws for non-ignored status codes.
            // `cleanUp` in session_index.ts catches ResponseError with statusCode 503 and
            // message matching 'no_shard_available_action_exception' to increment the counter.
            throw new errors.ResponseError({
              statusCode: 503,
              body: {
                error: {
                  root_cause: [
                    {
                      type: 'no_shard_available_action_exception',
                      reason: 'no shard available for [open]',
                    },
                  ],
                  type: 'no_shard_available_action_exception',
                  reason: 'no shard available for [open]',
                },
                status: 503,
              },
              warnings: null,
              headers: {},
            } as DiagnosticResult);
          }
          return originalOpenPointInTime.call(this, params, options);
        };
      } else {
        esClient.openPointInTime = originalOpenPointInTime;
      }

      return response.ok();
    }
  );

  router.get(
    {
      path: '/cleanup_task_status',
      security: {
        authc: {
          enabled: false,
          reason:
            'This route is part of a security functional test plugin and does not require authentication.',
        },
        authz: {
          enabled: false,
          reason: 'This route is opted out from authorization',
        },
      },
      validate: false,
    },
    async (context, request, response) => {
      const [, { taskManager }] = await core.getStartServices();
      const res = await taskManager.get(SESSION_INDEX_CLEANUP_TASK_NAME);
      const { attempts, state, status } = res;
      return response.ok({ body: { attempts, state, status } });
    }
  );

  router.get(
    {
      path: SELF_CLIENT_ES_TARGET,
      security: {
        authz: {
          enabled: false,
          reason: 'Security test endpoint verifies API key authentication.',
        },
      },
      validate: false,
      options: { access: 'internal' },
    },
    async (context, request, response) => {
      const { elasticsearch, security } = await context.core;
      const [{ security: securityStart }] = await core.getStartServices();
      const { has_all_requested: hasManage } =
        await elasticsearch.client.asCurrentUser.security.hasPrivileges({ cluster: ['manage'] });

      return response.ok({
        body: {
          username: security.authc.getCurrentUser()?.username,
          hasManage,
          receivedHeaders: getReceivedSelfCallHeaders(
            request.headers,
            securityStart.authc.apiKeys.uiam
          ),
        },
      });
    }
  );

  router.post(
    {
      path: '/test_endpoints/self_client/fake_request',
      security: {
        authc: {
          enabled: false,
          reason: 'Security test endpoint constructs its own fake request credentials.',
        },
        authz: { enabled: false, reason: 'Security test endpoint verifies target authorization.' },
      },
      validate: {
        body: z
          .strictObject({
            apiKey: boundedString
              .warn({ maxLength: 4096, label: 'test_endpoints.self_client.apiKey' })
              .optional(),
          })
          .prefault({}),
      },
    },
    async (_context, request, response) => {
      const [coreStart] = await core.getStartServices();
      const fakeRequest = kibanaRequestFactory({
        headers: request.body.apiKey ? { authorization: `ApiKey ${request.body.apiKey}` } : {},
      });

      try {
        const body = await coreStart.http.selfClient
          .asScoped(fakeRequest)
          .fetch<{ username?: string; hasManage: boolean }>(SELF_CLIENT_ES_TARGET, {
            access: 'internal',
          });
        return response.ok({ body });
      } catch (error) {
        if (error instanceof Error && 'response' in error) {
          const { response: targetResponse } = error as Error & { response?: Response };
          if (targetResponse) {
            return response.custom({
              statusCode: targetResponse.status,
              body: targetResponse.statusText,
            });
          }
        }
        throw error;
      }
    }
  );

  router.get(
    {
      path: SELF_CLIENT_PROFILE_TARGET,
      security: {
        authz: {
          enabled: false,
          reason: 'Security test endpoint verifies how the profile of an API key request resolves.',
        },
      },
      validate: false,
      options: { access: 'internal' },
    },
    async (context, request, response) => {
      const { userProfile } = await context.core;
      const profile = await userProfile.getCurrent();
      const body: CurrentProfileBody = {
        profileId: await userProfile.getCurrentProfileId(),
        profileUid: profile?.uid ?? null,
      };
      return response.ok({ body });
    }
  );

  router.get(
    {
      path: SELF_CLIENT_OAUTH_PROFILE_TARGET,
      security: {
        authz: {
          enabled: false,
          reason:
            'Security test endpoint verifies how the profile of a UIAM OAuth Bearer request resolves.',
        },
      },
      validate: false,
      options: { access: 'internal', tags: ['security:acceptUiamOAuth'] },
    },
    async (context, _request, response) => {
      const { userProfile } = await context.core;
      const profile = await userProfile.getCurrent();
      const body: CurrentProfileBody = {
        profileId: await userProfile.getCurrentProfileId(),
        profileUid: profile?.uid ?? null,
      };
      return response.ok({ body });
    }
  );

  // Resolves the profile of an API key twice: in-process on a fake request, the way a background
  // task does, and through a real self HTTP call that is authenticated by the key.
  router.post(
    {
      path: '/test_endpoints/self_client/fake_request_profile',
      security: {
        authc: {
          enabled: false,
          reason: 'Security test endpoint constructs its own fake request credentials.',
        },
        authz: { enabled: false, reason: 'Security test endpoint verifies target authorization.' },
      },
      validate: { body: z.strictObject({ apiKey: boundedString({ maxLength: 1024 }) }) },
    },
    async (_context, request, response) => {
      const [coreStart] = await core.getStartServices();
      const fakeRequest = kibanaRequestFactory({
        headers: { authorization: `ApiKey ${request.body.apiKey}` },
      });

      const [profileId, profile] = await Promise.all([
        coreStart.userProfile.getCurrentProfileId({ request: fakeRequest }),
        coreStart.userProfile.getCurrent({ request: fakeRequest }),
      ]);
      const selfCall = await coreStart.http.selfClient
        .asScoped(fakeRequest)
        .fetch<CurrentProfileBody>(SELF_CLIENT_PROFILE_TARGET, { access: 'internal' });

      return response.ok({
        body: { inProcess: { profileId, profileUid: profile?.uid ?? null }, selfCall },
      });
    }
  );

  // Resolves the profile ID of any credential on a fake request, the way a background task does.
  // An Elasticsearch error is returned as its status code, so that a test can check how a
  // credential that no longer authenticates is handled.
  router.post(
    {
      path: '/test_endpoints/user_profile/fake_request_profile_id',
      security: {
        authc: {
          enabled: false,
          reason: 'Security test endpoint constructs its own fake request credentials.',
        },
        authz: { enabled: false, reason: 'Security test endpoint verifies target authorization.' },
      },
      validate: { body: z.strictObject({ authorization: boundedString({ maxLength: 2048 }) }) },
    },
    async (_context, request, response) => {
      const [coreStart] = await core.getStartServices();
      const fakeRequest = kibanaRequestFactory({
        headers: { authorization: request.body.authorization },
      });

      try {
        const profileId = await coreStart.userProfile.getCurrentProfileId({ request: fakeRequest });
        return response.ok({ body: { profileId } });
      } catch (error) {
        if (error instanceof errors.ResponseError) {
          return response.ok({ body: { errorStatusCode: error.statusCode ?? null } });
        }
        throw error;
      }
    }
  );

  router.get(
    {
      path: SELF_CLIENT_OAUTH_TARGET,
      security: {
        authz: {
          enabled: false,
          reason: 'Security test endpoint verifies UIAM self-call authentication.',
        },
      },
      validate: false,
      options: { access: 'internal', tags: ['security:acceptUiamOAuth'] },
    },
    async (context, request, response) => {
      const { elasticsearch, security } = await context.core;
      const [{ security: securityStart }] = await core.getStartServices();
      const { has_all_requested: hasManage } =
        await elasticsearch.client.asCurrentUser.security.hasPrivileges({ cluster: ['manage'] });

      return response.ok({
        body: {
          username: security.authc.getCurrentUser()?.username,
          hasManage,
          receivedHeaders: getReceivedSelfCallHeaders(
            request.headers,
            securityStart.authc.apiKeys.uiam
          ),
        },
      });
    }
  );

  const asScopedSelfCallRoutes: Array<{ path: string; tags?: string[] }> = [
    { path: '/test_endpoints/self_client/as_scoped' },
    {
      path: '/test_endpoints/self_client/as_scoped_oauth',
      tags: ['security:acceptUiamOAuth'],
    },
  ];

  for (const { path: routePath, tags } of asScopedSelfCallRoutes) {
    router.post(
      {
        path: routePath,
        security: {
          authz: {
            enabled: false,
            reason: 'Security test endpoint verifies self-call attestation on the inbound request.',
          },
        },
        validate: { body: z.strictObject({ path: SELF_CLIENT_TARGET_PATH }).prefault({}) },
        ...(tags ? { options: { tags } } : {}),
      },
      async (_context, request, response) => {
        const [coreStart] = await core.getStartServices();
        const path = request.body.path ?? SELF_CLIENT_ES_TARGET;

        try {
          const body = await coreStart.http.selfClient
            .asScoped(request)
            .fetch<{ username?: string; hasManage: boolean }>(path, { access: 'internal' });
          return response.ok({ body });
        } catch (error) {
          if (error instanceof Error && 'response' in error) {
            const { response: targetResponse } = error as Error & { response?: Response };
            if (targetResponse) {
              return response.custom({
                statusCode: targetResponse.status,
                body: targetResponse.statusText,
              });
            }
          }
          throw error;
        }
      }
    );
  }

  router.post(
    {
      path: '/test_endpoints/api_keys/_grant',
      validate: false,
      security: { authz: { enabled: false, reason: 'Mock IDP plugin for testing' } },
    },
    async (_, request, response) => {
      const [{ security }] = await core.getStartServices();

      const result = await security.authc.apiKeys.grantAsInternalUser(request, {
        name: 'mock-idp-api-key',
        kibana_role_descriptors: {},
      });

      return result
        ? response.ok({ body: result })
        : response.badRequest({ body: { message: 'Failed to grant API key' } });
    }
  );

  router.post(
    {
      path: '/test_endpoints/api_keys/_invalidate',
      validate: {
        body: z.strictObject({
          ids: z
            .array(boundedString.warn({ maxLength: 1024, label: 'test_endpoints.api_keys.ids' }))
            .min(1)
            .max(100),
        }),
      },
      security: { authz: { enabled: false, reason: 'Mock IDP plugin for testing' } },
    },
    async (_, request, response) => {
      const [{ security }] = await core.getStartServices();

      const result = await security.authc.apiKeys.invalidateAsInternalUser({
        ids: request.body.ids,
      });

      return result
        ? response.ok({ body: result })
        : response.badRequest({ body: { message: 'Failed to invalidate API key(s)' } });
    }
  );

  router.post(
    {
      path: '/test_endpoints/uiam/secondary_auth',
      validate: {
        body: z
          .strictObject({
            apiKey: boundedString
              .warn({ maxLength: 4096, label: 'test_endpoints.uiam.secondary_auth.apiKey' })
              .optional(),
          })
          .prefault({}),
      },
      security: {
        authc: {
          enabled: 'optional',
          reason:
            'UIAM test endpoints may use explicit API key credentials instead of session auth',
        },
        authz: { enabled: false, reason: 'Mock IDP plugin for testing' },
      },
    },
    async (_, request, response) => {
      const [{ elasticsearch }] = await core.getStartServices();

      const scopedClient = elasticsearch.client.asScoped(
        request.body.apiKey
          ? { headers: { authorization: `ApiKey ${request.body.apiKey}` } }
          : request
      );

      return response.ok({
        body: (await scopedClient.asSecondaryAuthUser.transport.request({
          method: 'GET',
          path: `/_metering/stats`,
        })) as Record<string, unknown>,
      });
    }
  );

  router.post(
    {
      path: '/test_endpoints/uiam/scoped_client/_call',
      validate: {
        body: z
          .strictObject({
            apiKey: boundedString
              .warn({ maxLength: 4096, label: 'test_endpoints.uiam.scoped_client.apiKey' })
              .optional(),
          })
          .prefault({}),
      },
      security: {
        authc: {
          enabled: 'optional',
          reason:
            'UIAM test endpoints may use explicit API key credentials instead of session auth',
        },
        authz: { enabled: false, reason: 'Mock IDP plugin for testing' },
      },
    },
    async (context, request, response) => {
      try {
        const [{ elasticsearch }] = await core.getStartServices();

        const scopedClient = elasticsearch.client.asScoped(
          request.body.apiKey
            ? { headers: { authorization: `ApiKey ${request.body.apiKey}` } }
            : request
        );

        return response.ok({ body: await scopedClient.asCurrentUser.security.authenticate() });
      } catch (err) {
        logger.error(`Failed to authenticate to ES with UIAM API Key: ${err}`, err);
        return response.customError({
          statusCode: 500,
          body: { message: err.message },
        });
      }
    }
  );

  // Mints an ephemeral UIAM token for Kibana's own identity (`authc.systemIdentity`), the
  // credential Kibana presents to cross-region Elastic services such as the Nightshift Relay.
  router.post(
    {
      path: '/test_endpoints/uiam/system_identity/_token',
      validate: false,
      security: {
        authc: { enabled: false, reason: "Test endpoint exercising Kibana's own UIAM identity" },
        authz: { enabled: false, reason: "Test endpoint exercising Kibana's own UIAM identity" },
      },
    },
    async (context, request, response) => {
      try {
        // The system identity lives on the security plugin's contract, not on Core's.
        const [, { security }] = await core.getStartServices();

        if (!security.authc.systemIdentity) {
          return response.badRequest({
            body: { message: 'UIAM system identity is not available' },
          });
        }

        const token = await security.authc.systemIdentity.createEphemeralToken();
        return response.ok({ body: { token } });
      } catch (err) {
        logger.error(`Failed to create a system identity token: ${err}`, err);
        return response.customError({
          statusCode: 500,
          body: { message: err.message },
        });
      }
    }
  );

  // Asks Core's security contract what the request's own credentials may do in Cloud, so tests
  // can observe UIAM's decision for each kind of user.
  router.get(
    {
      path: '/test_endpoints/uiam/access',
      validate: false,
      security: {
        authz: { enabled: false, reason: 'Test endpoint relaying UIAM access checks' },
      },
    },
    async (context, request, response) => {
      const { security } = await context.core;
      const { uiam } = security.authz;
      if (!uiam) {
        return response.badRequest({ body: { message: 'UIAM authorization is not available' } });
      }

      try {
        const [canViewBillingDetails, canInviteOrganizationMembers] = await Promise.all([
          uiam.canViewBillingDetails(),
          uiam.canInviteOrganizationMembers(),
        ]);
        return response.ok({ body: { canViewBillingDetails, canInviteOrganizationMembers } });
      } catch (err) {
        logger.error(`Failed to check access with UIAM: ${err}`, err);
        return response.customError({
          statusCode: Boom.isBoom(err) ? err.output.statusCode : 500,
          body: { message: err.message },
        });
      }
    }
  );

  // Reports how Core classified the request's principal. Authorization is intentionally off:
  // the point is to observe classification for every credential kind, including ones without
  // Kibana privileges.
  router.get(
    {
      path: '/test_endpoints/principal',
      validate: false,
      security: {
        authz: { enabled: false, reason: 'Test endpoint reporting the authenticated principal' },
      },
    },
    async (context, request, response) => {
      const { security: coreSecurity } = await context.core;
      return response.ok({ body: { principal: coreSecurity.authc.getPrincipal() } });
    }
  );

  // UIAM API Key Grant Route
  router.post(
    {
      path: '/test_endpoints/uiam/api_keys/_grant',
      validate: {
        body: z.strictObject({
          name: boundedString.warn({ maxLength: 256, label: 'test_endpoints.uiam.grant.name' }),
          expiration: boundedString
            .warn({ maxLength: 256, label: 'test_endpoints.uiam.grant.expiration' })
            .optional(),
          // Omit both to grant with the incoming request itself, which is how the callers that grant
          // on behalf of an end user do it, and the only way the request carries an authenticated
          // user.
          authcScheme: boundedString
            .warn({ maxLength: 32, label: 'test_endpoints.uiam.grant.authcScheme' })
            .optional(),
          credential: boundedString
            .warn({ maxLength: 4096, label: 'test_endpoints.uiam.grant.credential' })
            .optional(),
        }),
      },
      security: {
        authc: {
          enabled: 'optional',
          reason:
            'UIAM test endpoints may use explicit API key credentials instead of session auth',
        },
        authz: { enabled: false, reason: 'Test endpoint for UIAM API key operations' },
      },
    },
    async (context, request, response) => {
      try {
        const { name, expiration, authcScheme, credential } = request.body;
        const [{ security }] = await core.getStartServices();

        if (!security.authc.apiKeys.uiam) {
          return response.badRequest({
            body: { message: 'UIAM API keys service is not available' },
          });
        }

        const requestToUse = withCredential(request, { authcScheme, credential });

        const result = await security.authc.apiKeys.uiam.grant(requestToUse, {
          name,
          expiration,
        });

        if (!result) {
          return response.badRequest({
            body: { message: 'Failed to grant UIAM API key' },
          });
        }

        return response.ok({ body: result });
      } catch (err) {
        logger.error(`Failed to grant UIAM API key: ${err}`, err);
        return response.customError({
          statusCode: 500,
          body: { message: err.message },
        });
      }
    }
  );

  // UIAM API Key Grant Or Clone Route
  router.post(
    {
      path: '/test_endpoints/uiam/api_keys/_grant_or_clone',
      validate: {
        body: z.strictObject({
          name: boundedString({ maxLength: 256 }),
          // Omit both to use the incoming request's own credential, the way the callers that grant or
          // clone on behalf of an end user do it.
          authcScheme: boundedString({ maxLength: 32 }).optional(),
          credential: boundedString({ maxLength: 4096 }).optional(),
        }),
      },
      security: {
        authc: {
          enabled: 'optional',
          reason:
            'UIAM test endpoints may use explicit API key credentials instead of session auth',
        },
        authz: { enabled: false, reason: 'Test endpoint for UIAM API key operations' },
      },
    },
    async (context, request, response) => {
      try {
        const { name, authcScheme, credential } = request.body;
        const [{ security }] = await core.getStartServices();

        if (!security.authc.apiKeys.uiam) {
          return response.badRequest({
            body: { message: 'UIAM API keys service is not available' },
          });
        }

        const requestToUse = withCredential(request, { authcScheme, credential });

        const result = await security.authc.apiKeys.uiam.grantOrClone(requestToUse, { name });

        if (!result) {
          return response.badRequest({
            body: { message: 'Failed to grant or clone UIAM API key' },
          });
        }

        return response.ok({ body: result });
      } catch (err) {
        logger.error(`Failed to grant or clone UIAM API key: ${err}`, err);
        return response.customError({
          statusCode: 500,
          body: { message: err.message },
        });
      }
    }
  );

  // UIAM API Key Invalidate Route
  router.post(
    {
      path: '/test_endpoints/uiam/api_keys/_invalidate',
      validate: {
        body: z.strictObject({
          id: boundedString.warn({ maxLength: 1024, label: 'test_endpoints.uiam.invalidate.id' }),
          authcScheme: boundedString
            .warn({ maxLength: 32, label: 'test_endpoints.uiam.invalidate.authcScheme' })
            .default('ApiKey'),
          credential: boundedString
            .warn({ maxLength: 4096, label: 'test_endpoints.uiam.invalidate.credential' })
            .optional(),
          taskId: boundedString({ minLength: 1, maxLength: 1024 }).optional(),
        }),
      },
      security: {
        authc: {
          enabled: 'optional',
          reason:
            'UIAM test endpoints may use explicit API key credentials instead of session auth',
        },
        authz: { enabled: false, reason: 'Test endpoint for UIAM API key operations' },
      },
    },
    async (context, request, response) => {
      try {
        const { id, authcScheme, credential, taskId } = request.body;
        const [{ security }, { taskManager }] = await core.getStartServices();

        if (!security.authc.apiKeys.uiam) {
          return response.badRequest({
            body: { message: 'UIAM API keys service is not available' },
          });
        }

        let credentialToUse = credential;
        if (taskId) {
          const task = await taskManager.get(taskId);
          if (task.userScope?.uiamApiKeyId !== id || !task.uiamApiKey) {
            return response.badRequest({
              body: { message: 'Task does not contain the requested UIAM API key' },
            });
          }
          credentialToUse = getUiamApiKeySecret(task.uiamApiKey);
        }

        const requestToUse = withCredential(request, {
          authcScheme,
          credential: credentialToUse,
        });

        const result = await security.authc.apiKeys.uiam.invalidate(requestToUse, { id });

        if (!result) {
          return response.badRequest({
            body: { message: 'Failed to invalidate UIAM API key' },
          });
        }

        return response.ok({ body: result });
      } catch (err) {
        logger.error(`Failed to invalidate UIAM API key: ${err}`, err);
        return response.customError({
          statusCode: 500,
          body: { message: err.message },
        });
      }
    }
  );

  // UIAM API Key Convert Route
  router.post(
    {
      path: '/test_endpoints/uiam/api_keys/_convert',
      validate: {
        body: z.strictObject({
          keys: z
            .array(
              boundedString.warn({ maxLength: 4096, label: 'test_endpoints.uiam.convert.keys' })
            )
            .min(1)
            .max(100),
        }),
      },
      security: {
        authc: {
          enabled: 'optional',
          reason:
            'UIAM test endpoints may use explicit API key credentials instead of session auth',
        },
        authz: { enabled: false, reason: 'Test endpoint for UIAM API key operations' },
      },
    },
    async (context, request, response) => {
      try {
        const { keys } = request.body;
        const [{ security }] = await core.getStartServices();

        if (!security.authc.apiKeys.uiam) {
          return response.badRequest({
            body: { message: 'UIAM API keys service is not available' },
          });
        }

        const result = await security.authc.apiKeys.uiam.convert(keys);

        if (!result) {
          return response.badRequest({
            body: { message: 'Failed to convert API keys' },
          });
        }

        return response.ok({ body: result });
      } catch (err) {
        logger.error(`Failed to convert UIAM API keys: ${err}`, err);
        return response.customError({
          statusCode: 500,
          body: { message: err.message },
        });
      }
    }
  );
}
