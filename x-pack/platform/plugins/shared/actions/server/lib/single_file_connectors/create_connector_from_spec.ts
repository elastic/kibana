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

import type {
  ActionTypeParams,
  ActionTypeSecrets,
  ActionTypeConfig,
  ActionType,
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

  const agentHooks: Pick<
    ActionType<ActionTypeConfig, ActionTypeSecrets, ActionTypeParams, unknown>,
    'preSaveHook' | 'postSaveHook' | 'preDeleteHook' | 'postDeleteHook'
  > = {
    preSaveHook: async ({
      connectorId,
      config,
      secrets,
      request,
      previousConfig,
      isOutboundActionsEnabled,
    }) => {
      const agentPolicyId = getActiveAgentPolicyId(config, isOutboundActionsEnabled);
      if (!agentPolicyId) {
        // Moving a connector off the agent deletes its integration.
        if (getActiveAgentPolicyId(previousConfig)) {
          await actions.getAgentConnectorRunner()?.ensureAuthorized({ request });
        }
        return;
      }
      await getRequiredAgentRunner().ensureAuthorized({ request });
      const authTypeId = typeof secrets.authType === 'string' ? secrets.authType : 'none';
      if (!authTypeRunsOnAgent(authTypeId)) {
        throw new Error(`Auth type "${authTypeId}" cannot run on Elastic Agent`);
      }
      await getRequiredAgentRunner().syncConnector({
        connectorId,
        connectorTypeId: spec.metadata.id,
        agentPolicyId,
        baseUrl: getBaseUrl(config),
        secrets,
        request,
      });
    },
    postSaveHook: async ({
      connectorId,
      config,
      isUpdate,
      wasSuccessful,
      request,
      previousConfig,
      isOutboundActionsEnabled,
    }) => {
      const runner = actions.getAgentConnectorRunner();
      const agentPolicyId = getActiveAgentPolicyId(config, isOutboundActionsEnabled);
      const failedCreate = !wasSuccessful && !isUpdate && agentPolicyId;
      const movedOffAgent =
        wasSuccessful && !agentPolicyId && getActiveAgentPolicyId(previousConfig);
      if (runner && (failedCreate || movedOffAgent)) {
        await runner.deleteConnector({ connectorId, request });
      }
    },
    preDeleteHook: async ({ config, request }) => {
      if (getAgentPolicyId(config)) {
        await actions.getAgentConnectorRunner()?.ensureAuthorized({ request });
      }
    },
    postDeleteHook: async ({ connectorId, config, request }) => {
      if (getAgentPolicyId(config)) {
        await actions.getAgentConnectorRunner()?.deleteConnector({ connectorId, request });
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
