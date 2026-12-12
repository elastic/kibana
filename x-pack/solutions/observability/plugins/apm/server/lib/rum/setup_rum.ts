/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { defer, EMPTY, retry, switchMap, tap } from 'rxjs';
import { boundedString, schema } from '@kbn/config-schema';
import type { CoreSetup, KibanaRequest, Logger, RequestHandlerContext } from '@kbn/core/server';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import type { RunContext, TaskManagerSetupContract } from '@kbn/task-manager-plugin/server';
import { throwRetryableError } from '@kbn/task-manager-plugin/server';
import { APM_MANAGED_RUM_ENABLED_FEATURE_FLAG_KEY } from '../../../common/apm_feature_flags';
import type { APMPluginStartDependencies } from '../../types';
import { assertDeploymentWideRumWrite } from './rum_authz';
import {
  RumPolicyService,
  RUM_POLICY_TYPE,
  rumPolicySavedObject,
  rumSettingsSchema,
} from './rum_policy_service';

const TASK_TYPE = 'apm:republish_rum_policy';
const RUM_PATH = '/internal/apm/rum';
const readSecurity = { authz: { requiredPrivileges: ['apm'] } };
const writeSecurity = { authz: { requiredPrivileges: ['apm', 'apm_settings_write'] } };

export const setupRum = (
  core: CoreSetup<APMPluginStartDependencies>,
  taskManager: TaskManagerSetupContract | undefined,
  logger: Logger
): (() => void) | undefined => {
  core.savedObjects.registerType(rumPolicySavedObject);
  if (!taskManager) {
    logger.debug('Managed RUM requires Task Manager');
    return;
  }

  const startServices = core.getStartServices();
  // Latest value of the flag for code that runs outside an HTTP request, kept up to date by
  // the subscription below. HTTP handlers read the flag from their request context instead.
  let enabled = false;
  const service = startServices
    .then(([coreStart, plugins]) => {
      const agentless = plugins.fleet?.agentless.createRumClient();
      if (!agentless || !plugins.taskManager) {
        return;
      }
      return new RumPolicyService(
        coreStart.savedObjects.getUnsafeInternalClient({
          includedHiddenTypes: [RUM_POLICY_TYPE],
        }),
        agentless,
        logger
      );
    })
    .catch((error) => {
      logger.error(`Failed to initialize the Managed RUM Agentless client: ${error.message}`);
      return undefined;
    });

  taskManager.registerTaskDefinitions({
    [TASK_TYPE]: {
      title: 'Republish the APM RUM policy',
      description: 'Restores the latest saved RUM policy in Agentless API',
      timeout: '30s',
      createTaskRunner: ({ signal }: RunContext) => ({
        async run() {
          if (!enabled) {
            return;
          }
          const policy = await service;
          // The Fleet config can be reloaded, so check it on every run.
          if (!policy?.isConfigured()) {
            return;
          }
          if (!(await policy.publishLatest(signal)) && !signal.aborted) {
            throwRetryableError(new Error('Could not republish the RUM policy'), true);
          }
        },
      }),
    },
  });

  let scheduled: Promise<void> | undefined;
  const ensureRecoveryScheduled = () =>
    (scheduled ??= Promise.all([startServices, service])
      .then(async ([[, plugins], policy]) => {
        if (policy) {
          await plugins.taskManager?.ensureScheduled({
            id: TASK_TYPE,
            taskType: TASK_TYPE,
            scope: ['apm'],
            schedule: { interval: '1m' },
            params: {},
            state: {},
          });
        }
      })
      .catch(() => {
        scheduled = undefined;
        logger.error('Failed to schedule Managed RUM policy publishing');
        throw Boom.serverUnavailable('Managed RUM policy recovery is unavailable');
      }));

  const warnIfUnavailable = (policy: RumPolicyService | undefined) => {
    if (!policy) {
      logger.warn('Managed RUM requires Fleet and Task Manager');
    } else if (!policy.isConfigured()) {
      logger.warn('Managed RUM requires the Fleet Agentless mTLS configuration');
    }
  };

  // Follow the flag on idle deployments too, where no request will trigger scheduling.
  const startup = defer(() => startServices)
    .pipe(
      switchMap(([coreStart]) =>
        coreStart.featureFlags.getBooleanValue$(APM_MANAGED_RUM_ENABLED_FEATURE_FLAG_KEY, false)
      ),
      tap((on) => {
        enabled = on;
      }),
      switchMap((on) =>
        on
          ? defer(() => service).pipe(
              tap(warnIfUnavailable),
              switchMap(() => defer(ensureRecoveryScheduled).pipe(retry({ delay: 60_000 })))
            )
          : EMPTY
      )
    )
    .subscribe();

  const getService = async (
    context: RequestHandlerContext,
    request: KibanaRequest,
    { write }: { write: boolean }
  ): Promise<RumPolicyService> => {
    const [, plugins] = await startServices;
    const { featureFlags } = await context.core;
    if (!(await featureFlags.getBooleanValue(APM_MANAGED_RUM_ENABLED_FEATURE_FLAG_KEY, false))) {
      throw Boom.notFound();
    }
    // Keeps the settings in one place; authorization for writes is checked globally below.
    const space = plugins.spaces?.spacesService.getSpaceId(request) ?? DEFAULT_SPACE_ID;
    if (space !== DEFAULT_SPACE_ID) {
      throw Boom.forbidden('Managed RUM settings are available in the default space only');
    }
    if (write) {
      await assertDeploymentWideRumWrite(plugins.security?.authz, request);
    }
    const policy = await service;
    if (!policy?.isConfigured()) {
      throw Boom.serverUnavailable('Managed RUM is unavailable');
    }
    await ensureRecoveryScheduled();
    return policy;
  };

  const router = core.http.createRouter();
  router.get(
    { path: RUM_PATH, validate: false, security: readSecurity, options: { access: 'internal' } },
    router.handleLegacyErrors(async (context, request, response) =>
      response.ok({
        body: await (await getService(context, request, { write: false })).getSettings(),
      })
    )
  );

  router.put(
    {
      path: RUM_PATH,
      validate: { body: rumSettingsSchema },
      security: writeSecurity,
      options: { access: 'internal' },
    },
    router.handleLegacyErrors(async (context, request, response) =>
      response.ok({
        body: {
          published: await (
            await getService(context, request, { write: true })
          ).updateSettings(request.body),
        },
      })
    )
  );

  router.delete(
    { path: RUM_PATH, validate: false, security: writeSecurity, options: { access: 'internal' } },
    router.handleLegacyErrors(async (context, request, response) =>
      response.ok({
        body: {
          published: await (await getService(context, request, { write: true })).deleteSettings(),
        },
      })
    )
  );

  router.post(
    {
      path: `${RUM_PATH}/client_tokens`,
      validate: false,
      security: writeSecurity,
      options: { access: 'internal' },
    },
    router.handleLegacyErrors(async (context, request, response) =>
      response.created({
        body: await (await getService(context, request, { write: true })).createToken(),
        headers: { 'cache-control': 'no-store' },
      })
    )
  );

  router.delete(
    {
      path: `${RUM_PATH}/client_tokens/{id}`,
      validate: {
        params: schema.object({ id: boundedString({ minLength: 1, maxLength: 128 }) }),
      },
      security: writeSecurity,
      options: { access: 'internal' },
    },
    router.handleLegacyErrors(async (context, request, response) =>
      response.ok({
        body: {
          published: await (
            await getService(context, request, { write: true })
          ).revokeToken(request.params.id),
        },
      })
    )
  );

  return () => startup.unsubscribe();
};
