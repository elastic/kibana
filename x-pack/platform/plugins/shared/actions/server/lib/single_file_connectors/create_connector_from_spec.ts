/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConnectorSpec } from '@kbn/connector-specs';
import {
  OUTBOUND_ENABLED_CONFIG_KEY,
  TEST_CONNECTOR_SUB_ACTION,
  authTypeRunsOnAgent,
  connectorSpecHasEvents,
  getDeclaredTokenUrls,
  getSandboxHosts,
  getSandboxSupportedAuthTypeIds,
} from '@kbn/connector-specs';
import { ACTION_TYPE_SOURCES } from '@kbn/actions-types';
import { lazyImmutableGCableObject, z as z4 } from '@kbn/zod/v4';
import pRetry from 'p-retry';

import type {
  ActionTypeParams,
  ActionTypeSecrets,
  ActionTypeConfig,
  ActionType,
  PreSaveConnectorHookParams,
} from '../../types';
import type { PluginSetupContract as ActionsPluginSetupContract } from '../../plugin';

import { generateParamsSchema } from './generate_params_schema';
import { generateSecretsSchema } from './generate_secrets_schema';
import { generateExecutorFunction } from './generate_executor_function';
import { generateConfigSchema } from './generate_config_schema';
import { getAllowedHostsKeysFromShape } from './allowed_hosts_validation';
import {
  createConnectorNetworkSettings,
  createPlatformServices,
} from './create_connector_network_settings';

const assertNoReservedConfigKeys = (spec: ConnectorSpec): void => {
  if (spec.schema && OUTBOUND_ENABLED_CONFIG_KEY in spec.schema.shape) {
    throw new Error(
      `Connector spec "${spec.metadata.id}" defines a reserved config key "${OUTBOUND_ENABLED_CONFIG_KEY}".`
    );
  }
};

// Nobody retries these: they run after the user's request has already failed.
const FLEET_RETRY_OPTIONS = { retries: 2, minTimeout: 500 };

const buildExecutableActions = (spec: ConnectorSpec): ConnectorSpec['actions'] => {
  if (spec.actions?.[TEST_CONNECTOR_SUB_ACTION]) {
    throw new Error(
      `Connector spec "${spec.metadata.id}" defines a reserved action key "${TEST_CONNECTOR_SUB_ACTION}".`
    );
  }

  const baseActions = spec.actions ?? {};

  if (!spec.test.enabled) {
    return baseActions;
  }

  return {
    ...baseActions,
    [TEST_CONNECTOR_SUB_ACTION]: {
      scope: 'read',
      handler: spec.test.handler,
      input: z4.unknown().optional(),
    },
  };
};

export const createConnectorTypeFromSpec = (
  spec: ConnectorSpec,
  actions: ActionsPluginSetupContract
): ActionType<ActionTypeConfig, ActionTypeSecrets, ActionTypeParams, unknown> => {
  const configUtils = actions.getActionsConfigurationUtilities();
  const networkSettings = createConnectorNetworkSettings(configUtils);
  const platform = createPlatformServices(configUtils);

  const hasTest = Boolean(spec.test.enabled);
  const hasActions = Object.keys(spec.actions ?? {}).length > 0;
  const hasEvents = connectorSpecHasEvents(spec);

  if (hasTest && !hasActions && hasEvents) {
    throw new Error(
      `Connector spec "${spec.metadata.id}" cannot enable test without outbound actions.`
    );
  }

  if (!hasActions && !hasEvents && !hasTest) {
    throw new Error('No actions or events defined');
  }

  assertNoReservedConfigKeys(spec);

  const { signingKey } = spec;
  const executableActions = buildExecutableActions(spec);
  const hasExecutableActions = hasActions || hasTest;
  const schemaForConfig = spec.schema;

  const executor = hasExecutableActions
    ? generateExecutorFunction({
        connectorTypeId: spec.metadata.id,
        actions: executableActions,
        getAxiosInstanceWithAuth: actions.getAxiosInstanceWithAuth,
        getCredential: actions.getCredential,
        getClientLeasePool: actions.getClientLeasePool,
        getRelayClient: actions.getRelayClient,
        getAgentConnectorRunner: actions.getAgentConnectorRunner,
        configurationUtilities: configUtils,
        declaredTokenUrls: getDeclaredTokenUrls(spec.auth),
        networkSettings,
        platform,
        ...(signingKey
          ? {
              getJwtSigner: (connectorId: string) =>
                actions.getConnectorJwtSigner(connectorId, signingKey),
            }
          : {}),
      })
    : undefined;

  const getAgentPolicyId = (config: ActionTypeConfig): string | undefined =>
    typeof config.agentPolicyId === 'string' && config.agentPolicyId
      ? config.agentPolicyId
      : undefined;

  // With outbound actions off, the connector runs nothing and can be saved without secrets.
  const getActiveAgentPolicyId = (
    config: ActionTypeConfig | undefined,
    isOutboundActionsEnabled = config?.[OUTBOUND_ENABLED_CONFIG_KEY] !== false
  ): string | undefined =>
    config && isOutboundActionsEnabled ? getAgentPolicyId(config) : undefined;

  const getRequiredAgentRunner = () => {
    const runner = actions.getAgentConnectorRunner();
    if (!runner) {
      throw new Error('Running connectors on Elastic Agent requires Fleet');
    }
    return runner;
  };

  // The agent may only call the connector's base URL: the first config field
  // checked against allowed hosts.
  const getBaseUrl = (config: ActionTypeConfig): string => {
    const [key] = schemaForConfig ? getAllowedHostsKeysFromShape(schemaForConfig.shape) : [];
    const value = key ? config[key] : undefined;
    if (typeof value !== 'string' || !value) {
      throw new Error(
        `Connector type "${spec.metadata.id}" has no URL setting, so it can't run on Elastic Agent`
      );
    }
    return value;
  };

  const syncIntegration = async ({
    connectorId,
    config,
    secrets,
    request,
    isUpdate,
    agentPolicyId,
  }: Pick<PreSaveConnectorHookParams, 'connectorId' | 'config' | 'secrets' | 'request' | 'isUpdate'> & {
    agentPolicyId: string;
  }) =>
    getRequiredAgentRunner().syncConnector({
      connectorId,
      connectorTypeId: spec.metadata.id,
      agentPolicyId,
      baseUrl: getBaseUrl(config),
      secrets,
      request,
      isUpdate,
    });

  // Fleet deletes replaced secrets, so the old integration can't be put back. It is rebuilt from
  // the stored connector instead, which is also right if another update was saved in the meantime.
  const restoreIntegration = async ({
    connectorId,
    request,
    getSavedConnector,
  }: Pick<PreSaveConnectorHookParams, 'connectorId' | 'request' | 'getSavedConnector'>) => {
    try {
      await pRetry(async () => {
        const saved = await getSavedConnector?.();
        const agentPolicyId =
          saved && !saved.isMissingSecrets ? getActiveAgentPolicyId(saved.config) : undefined;
        if (saved && agentPolicyId) {
          await syncIntegration({ ...saved, connectorId, request, isUpdate: true, agentPolicyId });
        } else {
          await actions.getAgentConnectorRunner()?.deleteConnector({ connectorId, request });
        }
      }, FLEET_RETRY_OPTIONS);
    } catch (error) {
      throw new Error(
        `the Fleet integration may not match the saved connector. Save the connector again to fix it: ${error.message}`
      );
    }
  };

  const agentHooks: Pick<
    ActionType<ActionTypeConfig, ActionTypeSecrets, ActionTypeParams, unknown>,
    'preSaveHook' | 'postSaveHook' | 'preDeleteHook'
  > = {
    preSaveHook: async (params) => {
      const { connectorId, config, secrets, request, logger, isUpdate } = params;
      const agentPolicyId = getActiveAgentPolicyId(config, params.isOutboundActionsEnabled);
      if (!agentPolicyId && !getActiveAgentPolicyId(params.previousConfig)) {
        return;
      }
      const runner = agentPolicyId ? getRequiredAgentRunner() : actions.getAgentConnectorRunner();
      await runner?.ensureAuthorized({ request });
      if (agentPolicyId) {
        const authTypeId = typeof secrets.authType === 'string' ? secrets.authType : 'none';
        if (!authTypeRunsOnAgent(authTypeId)) {
          throw new Error(`Auth type "${authTypeId}" cannot run on Elastic Agent`);
        }
      }

      try {
        if (agentPolicyId) {
          await syncIntegration({ connectorId, config, secrets, request, isUpdate, agentPolicyId });
        } else {
          // Before the save, so that a failure is reported and leaves no credentials behind.
          await runner?.deleteConnector({ connectorId, request });
        }
      } catch (error) {
        // Fleet can fail after it saved the change.
        if (isUpdate) {
          await restoreIntegration(params).catch((restoreError) =>
            logger.error(`Connector "${connectorId}": ${restoreError.message}`)
          );
        }
        throw error;
      }
    },
    postSaveHook: async (params) => {
      const { connectorId, config, request, isUpdate, wasSuccessful } = params;
      const agentPolicyId = getActiveAgentPolicyId(config, params.isOutboundActionsEnabled);
      if (wasSuccessful || (!agentPolicyId && !getActiveAgentPolicyId(params.previousConfig))) {
        return;
      }
      if (isUpdate) {
        await restoreIntegration(params);
        return;
      }
      await pRetry(
        async () => actions.getAgentConnectorRunner()?.deleteConnector({ connectorId, request }),
        FLEET_RETRY_OPTIONS
      );
    },
    // Before the connector is deleted, so that a failure keeps it and the delete can be retried.
    preDeleteHook: async ({ connectorId, config, request }) => {
      if (getAgentPolicyId(config)) {
        const runner = actions.getAgentConnectorRunner();
        await runner?.ensureAuthorized({ request });
        await runner?.deleteConnector({ connectorId, request });
      }
    },
  };

  // ActionTypeRegistry keeps these validators until process exit. Build each Zod
  // graph on first use so it can be collected after the validation call returns.
  const actionNames = Object.keys(spec.actions ?? {});
  const paramsValidator = hasExecutableActions
    ? lazyImmutableGCableObject(() => generateParamsSchema(executableActions))
    : undefined;

  return {
    id: spec.metadata.id,
    minimumLicenseRequired: spec.metadata.minimumLicense,
    name: spec.metadata.displayName,
    supportedFeatureIds: spec.metadata.supportedFeatureIds,
    validate: {
      config: lazyImmutableGCableObject(() => generateConfigSchema(schemaForConfig, actionNames)),
      secrets: lazyImmutableGCableObject(() => generateSecretsSchema(spec.auth, configUtils)),
      ...(paramsValidator ? { params: paramsValidator } : {}),
    },
    ...(executor ? { executor, ...agentHooks } : {}),
    globalAuthHeaders: spec.auth?.headers,
    source: ACTION_TYPE_SOURCES.spec,
    spec,
    description: spec.metadata.description,
    isExperimental: spec.metadata.isTechnicalPreview,
    isTestable: Boolean(spec.test.enabled),
    sandboxSupportedAuthTypes: getSandboxSupportedAuthTypeIds(spec.auth),
    getSandboxHosts: ({ config }) => getSandboxHosts(spec.sandbox, config),
  };
};
