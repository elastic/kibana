/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import Boom from '@hapi/boom';
import {
  routeDefinitions,
  TAIL_SAMPLING_PROCESSOR,
  type TailSamplingResponse,
  type ValidateTailSamplingResponse,
} from '@kbn/apm-api-shared';
import { APM_MANAGED_TAIL_SAMPLING_ENABLED_FEATURE_FLAG_KEY } from '../../../../common/apm_feature_flags';
import { createApmServerRoute } from '../../apm_routes/create_apm_server_route';
import type { APMRouteHandlerResources } from '../../apm_routes/register_apm_server_routes';
import {
  getTailSamplingControlApi,
  LocalTailSamplingControlApi,
  type LocalControlApiMode,
  type TailSamplingControlApi,
} from './control_api';
import {
  getTailSamplingStore,
  TailSamplingVersionConflictError,
  type StoredTailSampling,
  type TailSamplingPolicyState,
  type TailSamplingStore,
} from './tail_sampling_store';
import { assertDeploymentWideTailSamplingWrite } from './tail_sampling_authz';

async function throwNotFoundIfUnavailable({
  context,
}: Pick<APMRouteHandlerResources, 'context'>): Promise<void> {
  const { featureFlags } = await context.core;
  if (!featureFlags.getBooleanValue(APM_MANAGED_TAIL_SAMPLING_ENABLED_FEATURE_FLAG_KEY, false)) {
    throw Boom.notFound();
  }
}

/**
 * A config with no policies is what DELETE leaves behind. The document is kept, not removed,
 * so writes stay version-checked and sampling stays recorded as off (the control API contract
 * keeps a disabled resource too). It reads as nothing saved, with its version, so the next
 * first save replaces it.
 */
function isCleared(stored: StoredTailSampling): boolean {
  // Only a disabled config counts. An enabled one with no policies would be dropping every
  // trace, so it must stay visible as saved and on.
  return !stored.enabled && stored.config.policies.length === 0;
}

function toResponse(stored: StoredTailSampling | undefined): TailSamplingResponse {
  if (!stored || isCleared(stored)) {
    return {
      saved: false,
      enabled: false,
      processor: TAIL_SAMPLING_PROCESSOR,
      config: { policies: [] },
      hash: null,
      ...(stored ? { version: stored.version } : {}),
    };
  }
  return {
    saved: true,
    enabled: stored.enabled,
    processor: stored.processor,
    config: stored.config,
    hash: stored.configHash,
    policyState: stored.policyState,
    version: stored.version,
    updatedBy: stored.updatedBy,
    updatedAt: stored.updatedAt,
  };
}

async function getCurrentUsername({
  core,
  request,
}: APMRouteHandlerResources): Promise<string | undefined> {
  const coreStart = await core.start();
  return coreStart.security.authc.getCurrentUser(request)?.username;
}

const getTailSamplingRoute = createApmServerRoute({
  endpoint: routeDefinitions.tailSampling.get.endpoint,
  security: { authz: { requiredPrivileges: ['apm'] } },
  handler: async (resources): Promise<TailSamplingResponse> => {
    await throwNotFoundIfUnavailable(resources);
    return toResponse(await (await getTailSamplingStore(resources)).get());
  },
});

/**
 * Records the outcome of a control API call. If the document was written since, a newer
 * write owns the state, so the conflict is ignored and the newer document is returned.
 *
 * A call that succeeded after the document was replaced may have overwritten what the newer
 * write already applied (calls can finish in a different order than they started). The store
 * is the source of truth, so the current document is applied again. If that fails, the state
 * becomes 'failed' rather than leaving 'synced' next to a config the control API does not run.
 */
async function recordPolicyState({
  store,
  stored,
  policyState,
  controlApi,
  resources,
}: {
  store: TailSamplingStore;
  stored: StoredTailSampling;
  policyState: TailSamplingPolicyState;
  controlApi: TailSamplingControlApi;
  resources: APMRouteHandlerResources;
}): Promise<StoredTailSampling> {
  try {
    return await store.updatePolicyState(policyState, stored.version);
  } catch (error) {
    if (!(error instanceof TailSamplingVersionConflictError)) {
      throw error;
    }
    const current = (await store.get()) ?? stored;
    if (policyState !== 'synced') {
      resources.logger.debug('Tail sampling: a newer save replaced this one, state not updated');
      return current;
    }
    return reapplyCurrent({ store, current, controlApi, resources });
  }
}

async function reapplyCurrent({
  store,
  current,
  controlApi,
  resources,
}: {
  store: TailSamplingStore;
  current: StoredTailSampling;
  controlApi: TailSamplingControlApi;
  resources: APMRouteHandlerResources;
}): Promise<StoredTailSampling> {
  resources.logger.debug('Tail sampling: a newer save replaced this one, applying it again');
  try {
    if (current.enabled) {
      await controlApi.apply(current.config, current.configHash);
    } else {
      await controlApi.deactivate();
    }
    // The newer write records its own outcome.
    return current;
  } catch (error) {
    resources.logger.warn(
      `Tail sampling: applying the current config again failed: ${error.message}`
    );
    try {
      return await store.updatePolicyState('failed', current.version);
    } catch (conflict) {
      if (conflict instanceof TailSamplingVersionConflictError) {
        return (await store.get()) ?? current;
      }
      throw conflict;
    }
  }
}

const validateTailSamplingRoute = createApmServerRoute({
  endpoint: routeDefinitions.tailSampling.validate.endpoint,
  params: routeDefinitions.tailSampling.validate.params,
  security: { authz: { requiredPrivileges: ['apm'] } },
  handler: async (resources): Promise<ValidateTailSamplingResponse> => {
    await throwNotFoundIfUnavailable(resources);
    const { config } = resources.params.body;
    const validation = await getTailSamplingControlApi(resources.logger).validate(config);
    return {
      ...validation,
      // The warning rules arrive in a separate change.
      warnings: [],
    };
  },
});

const saveTailSamplingRoute = createApmServerRoute({
  endpoint: routeDefinitions.tailSampling.save.endpoint,
  params: routeDefinitions.tailSampling.save.params,
  security: { authz: { requiredPrivileges: ['apm', 'apm_settings_write'] } },
  handler: async (resources): Promise<TailSamplingResponse> => {
    await throwNotFoundIfUnavailable(resources);
    await assertDeploymentWideTailSamplingWrite(resources);
    const { processor, config, version } = resources.params.body;
    // Sampling on with no policies drops every trace. The control API accepts that, so Kibana
    // checks it here rather than relying on the validator. A stored config with no policies
    // also reads as cleared (nothing saved), so it must never be written as enabled.
    if (config.policies.length === 0) {
      throw Boom.badRequest(
        'Add at least one policy. To stop tail-based sampling, delete the last policy or turn sampling off.'
      );
    }
    const controlApi = getTailSamplingControlApi(resources.logger);

    const validation = await controlApi.validate(config);
    if (!validation.valid) {
      throw Boom.badRequest('The config did not pass validation.');
    }

    const store = await getTailSamplingStore(resources);
    let stored: StoredTailSampling;
    try {
      stored = await store.save(
        {
          enabled: true,
          processor,
          config,
          configHash: validation.hash,
          policyState: 'pending',
          updatedBy: await getCurrentUsername(resources),
        },
        version
      );
    } catch (error) {
      if (error instanceof TailSamplingVersionConflictError) {
        throw Boom.conflict('The config was changed by someone else. Reload and try again.');
      }
      throw error;
    }

    // The stored config is authoritative, so a failed control API call does not fail the save.
    let policyState: TailSamplingPolicyState = 'synced';
    try {
      await controlApi.apply(config, validation.hash);
    } catch (error) {
      policyState = 'failed';
      resources.logger.warn(`Tail sampling: apply failed: ${error.message}`);
    }

    return toResponse(
      await recordPolicyState({ store, stored, policyState, controlApi, resources })
    );
  },
});

const disableTailSamplingRoute = createApmServerRoute({
  endpoint: routeDefinitions.tailSampling.disable.endpoint,
  security: { authz: { requiredPrivileges: ['apm', 'apm_settings_write'] } },
  handler: async (resources): Promise<TailSamplingResponse> => {
    await throwNotFoundIfUnavailable(resources);
    await assertDeploymentWideTailSamplingWrite(resources);
    const store = await getTailSamplingStore(resources);
    const stored = await store.get();
    if (!stored?.enabled) {
      return toResponse(stored);
    }

    // Disable goes through 'pending' like a save, so a failed call can be retried.
    let disabled: StoredTailSampling;
    try {
      disabled = await store.save(
        {
          enabled: false,
          processor: stored.processor,
          config: stored.config,
          configHash: stored.configHash,
          policyState: 'pending',
          updatedBy: await getCurrentUsername(resources),
        },
        stored.version
      );
    } catch (error) {
      if (error instanceof TailSamplingVersionConflictError) {
        throw Boom.conflict('The config was changed by someone else. Reload and try again.');
      }
      throw error;
    }

    const controlApi = getTailSamplingControlApi(resources.logger);
    let policyState: TailSamplingPolicyState = 'synced';
    try {
      await controlApi.deactivate();
    } catch (error) {
      policyState = 'failed';
      resources.logger.warn(`Tail sampling: deactivate failed: ${error.message}`);
    }

    return toResponse(
      await recordPolicyState({ store, stored: disabled, policyState, controlApi, resources })
    );
  },
});

/**
 * Clears the config after turning sampling off. The disabled state is written first, so if
 * the control API call fails, the policies are kept with policyState 'failed' and nothing runs
 * without a record of it. Only after a successful deactivate are the policies cleared.
 *
 * Clearing writes an empty, disabled config instead of removing the document, so the write is
 * version-checked like every other one. A save that lands meanwhile makes it conflict instead
 * of being lost, and a slower call that finishes afterwards still finds a document to conflict
 * with, so it is reconciled.
 */
const clearTailSamplingRoute = createApmServerRoute({
  endpoint: routeDefinitions.tailSampling.clear.endpoint,
  params: routeDefinitions.tailSampling.clear.params,
  security: { authz: { requiredPrivileges: ['apm', 'apm_settings_write'] } },
  handler: async (resources): Promise<TailSamplingResponse> => {
    await throwNotFoundIfUnavailable(resources);
    await assertDeploymentWideTailSamplingWrite(resources);
    const { version } = resources.params.query;
    const store = await getTailSamplingStore(resources);
    const stored = await store.get();
    if (!stored || isCleared(stored)) {
      return toResponse(stored);
    }
    if (version !== undefined && version !== stored.version) {
      throw Boom.conflict('The config was changed by someone else. Reload and try again.');
    }

    let disabled: StoredTailSampling;
    try {
      disabled = await store.save(
        {
          enabled: false,
          processor: stored.processor,
          config: stored.config,
          configHash: stored.configHash,
          policyState: 'pending',
          updatedBy: await getCurrentUsername(resources),
        },
        stored.version
      );
    } catch (error) {
      if (error instanceof TailSamplingVersionConflictError) {
        throw Boom.conflict('The config was changed by someone else. Reload and try again.');
      }
      throw error;
    }

    const controlApi = getTailSamplingControlApi(resources.logger);
    try {
      await controlApi.deactivate();
    } catch (error) {
      resources.logger.warn(
        `Tail sampling: deactivate failed, so the config is kept: ${error.message}`
      );
      return toResponse(
        await recordPolicyState({
          store,
          stored: disabled,
          policyState: 'failed',
          controlApi,
          resources,
        })
      );
    }

    try {
      const cleared = await store.save(
        {
          enabled: false,
          processor: stored.processor,
          config: { policies: [] },
          configHash: '',
          policyState: 'synced',
          updatedBy: disabled.updatedBy,
        },
        disabled.version
      );
      return toResponse(cleared);
    } catch (error) {
      if (!(error instanceof TailSamplingVersionConflictError)) {
        throw error;
      }
      // A newer save landed during the call. It owns the config, and the deactivate may have
      // undone what it applied, so apply it again.
      const current = await store.get();
      return toResponse(
        current ? await reapplyCurrent({ store, current, controlApi, resources }) : undefined
      );
    }
  },
});

/**
 * Development only: switches how the LOCAL control API answers (see LocalControlApiMode), so the
 * failed and pending states can be tried without a real control API. They answer 404 unless
 * Kibana runs in dev mode, and when a real control API is configured, because only the local one
 * can be switched.
 */
async function simulateLocalControlApi(
  resources: APMRouteHandlerResources,
  mode: LocalControlApiMode
): Promise<{ mode: LocalControlApiMode }> {
  if (!resources.isDev) {
    throw Boom.notFound();
  }
  await throwNotFoundIfUnavailable(resources);
  const controlApi = getTailSamplingControlApi(resources.logger);
  if (!(controlApi instanceof LocalTailSamplingControlApi)) {
    throw Boom.notFound();
  }
  controlApi.simulate(mode);
  return { mode };
}

const simulateOkRoute = createApmServerRoute({
  endpoint: 'POST /internal/tail_sampling/_local_control_api/ok',
  security: { authz: { requiredPrivileges: ['apm', 'apm_settings_write'] } },
  handler: (resources): Promise<{ mode: LocalControlApiMode }> =>
    simulateLocalControlApi(resources, 'ok'),
});

const simulateFailRoute = createApmServerRoute({
  endpoint: 'POST /internal/tail_sampling/_local_control_api/fail',
  security: { authz: { requiredPrivileges: ['apm', 'apm_settings_write'] } },
  handler: (resources): Promise<{ mode: LocalControlApiMode }> =>
    simulateLocalControlApi(resources, 'fail'),
});

const simulateSlowRoute = createApmServerRoute({
  endpoint: 'POST /internal/tail_sampling/_local_control_api/slow',
  security: { authz: { requiredPrivileges: ['apm', 'apm_settings_write'] } },
  handler: (resources): Promise<{ mode: LocalControlApiMode }> =>
    simulateLocalControlApi(resources, 'slow'),
});

export const tailSamplingRouteRepository = {
  ...getTailSamplingRoute,
  ...validateTailSamplingRoute,
  ...saveTailSamplingRoute,
  ...disableTailSamplingRoute,
  ...clearTailSamplingRoute,
  ...simulateOkRoute,
  ...simulateFailRoute,
  ...simulateSlowRoute,
};
