/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConnectorSpec } from '@kbn/connector-specs';
import {
  authTypeUsesRelay,
  getAuthModeForAuthTypeId,
  getConnectorActionErrorMeta,
  getConnectorAuthType,
  getFinitePositiveNumber,
  getHeaderValue,
  isActionSupportedForAuthType,
  TEST_CONNECTOR_SUB_ACTION,
  isSelectedActionEnabled,
  type SelectedActions,
} from '@kbn/connector-specs';
import { clientTypes as defaultClientTypes } from '@kbn/connector-specs/server';
import type {
  ActionContext,
  ClientTypeSpec,
  ConnectorNetworkSettings,
  PlatformServices,
} from '@kbn/connector-specs';
import { createTaskRunError, TaskErrorSource } from '@kbn/task-manager-plugin/server';
import { getErrorSource, isUserError } from '@kbn/task-manager-plugin/server/task_running';
import type { ExecutorParams } from '../../sub_action_framework/types';
import { isAgentBuilderExecutionSource } from '../action_execution_source';
import type { RelayClientContract } from '../relay';
import type {
  ActionTypeExecutorOptions as ConnectorTypeExecutorOptions,
  ActionTypeExecutorRawResult as ConnectorTypeExecutorRawResult,
} from '../../types';
import type { GetAxiosInstanceWithAuthFn, GetCredentialFn } from '../get_axios_instance';
import type { ActionsConfigurationUtilities } from '../../actions_config';
import { createAgentAxiosInstance, type AgentConnectorRunner } from '../agent_connector_runner';
import type { LeasePool } from '../lease_pool';
import { buildClientLeaseKey } from './build_client_lease_key';
import { AllowlistDeniedError } from './connector_network_errors';
import {
  classifyConnectorFailure,
  getHttpStatus,
  getVendorStatus,
} from './classify_connector_failure';
import { createSessionCache } from './create_session_cache';

type RecordUnknown = Record<string, unknown>;
interface FetchOptions {
  max_content_length?: number;
}

const DEFAULT_RESPONSE_SIZE_HEADER = 'content-length';
const RATE_LIMIT_RESET_HEADERS = ['x-ratelimit-reset', 'ratelimit-reset'] as const;
const RATE_LIMIT_REMAINING_HEADERS = ['x-ratelimit-remaining', 'ratelimit-remaining'] as const;
// Reset headers above this are epoch seconds (e.g. GitHub's `x-ratelimit-reset`), not a delay.
const MIN_EPOCH_SECONDS = 1_000_000_000;

interface AxiosLikeError {
  response?: { status?: unknown; headers?: unknown };
  request?: { res?: { headers?: unknown } };
}

const getErrorHeaderValue = ({
  error,
  headerName,
}: {
  error: unknown;
  headerName: string;
}): unknown => {
  const { response, request } = (error ?? {}) as AxiosLikeError;
  const headerValue =
    getHeaderValue({ headers: response?.headers, headerName }) ??
    getHeaderValue({ headers: request?.res?.headers, headerName });

  return Array.isArray(headerValue) ? headerValue[0] : headerValue;
};

const getResponseSizeHeaderBytes = ({
  error,
  headerName,
}: {
  error: unknown;
  headerName: string;
}): number | undefined => getFinitePositiveNumber(getErrorHeaderValue({ error, headerName }));

// A time in the past means the service can be called again now. Dates beyond the JS range are
// dropped: they would make `retry.toISOString()` throw downstream.
const toRetryDate = (epochMs: number): Date | undefined => {
  const date = new Date(Math.max(epochMs, Date.now()));
  return Number.isNaN(date.getTime()) ? undefined : date;
};

// Reset headers (GitHub sends them on every response) only mean "wait" once the quota is used up.
const hasQuotaRemaining = (error: unknown): boolean =>
  RATE_LIMIT_REMAINING_HEADERS.some((headerName) => {
    const remaining = Number(getErrorHeaderValue({ error, headerName }));
    return Number.isFinite(remaining) && remaining > 0;
  });

/**
 * When the service says it can be called again, from `Retry-After` (delta-seconds or an HTTP
 * date), else from a rate-limit reset header while no quota remains, for errors that carry an
 * HTTP response.
 */
const getRetryDate = (error: unknown): Date | undefined => {
  if (getHttpStatus(error) === undefined) return undefined;

  const retryAfter = getErrorHeaderValue({ error, headerName: 'retry-after' });
  if (typeof retryAfter === 'string' && retryAfter.trim() !== '') {
    const seconds = getFinitePositiveNumber(retryAfter.trim());
    if (seconds !== undefined) return toRetryDate(Date.now() + seconds * 1000);
    const dateMs = Date.parse(retryAfter);
    if (!Number.isNaN(dateMs)) return toRetryDate(dateMs);
  }

  if (hasQuotaRemaining(error)) return undefined;

  for (const headerName of RATE_LIMIT_RESET_HEADERS) {
    const reset = getFinitePositiveNumber(getErrorHeaderValue({ error, headerName }));
    if (reset !== undefined) {
      return reset >= MIN_EPOCH_SECONDS
        ? toRetryDate(reset * 1000)
        : toRetryDate(Date.now() + reset * 1000);
    }
  }

  return undefined;
};

const getErrorMeta = ({
  error,
  contentLengthBytes,
}: {
  error: unknown;
  contentLengthBytes?: number;
}): Record<string, unknown> | undefined => {
  const connectorActionErrorMeta = getConnectorActionErrorMeta(error);
  const statusCode = getHttpStatus(error);
  // Connector-provided metadata (e.g. file size from provider API) takes
  // precedence over generic header-derived values.
  const errorMeta = {
    ...(contentLengthBytes !== undefined ? { contentLengthBytes } : {}),
    ...(statusCode !== undefined ? { statusCode } : {}),
    ...connectorActionErrorMeta,
  };

  return Object.keys(errorMeta).length > 0 ? errorMeta : undefined;
};

const isClientUserError = (error: unknown, clientType: ClientTypeSpec<unknown>): boolean => {
  return (
    error instanceof AllowlistDeniedError ||
    (error instanceof Error && isUserError(error)) ||
    (clientType.isUserError?.(error) ?? false)
  );
};

export const generateExecutorFunction = ({
  connectorTypeId,
  actions,
  getAxiosInstanceWithAuth,
  getCredential,
  getClientLeasePool,
  getRelayClient,
  getAgentConnectorRunner,
  configurationUtilities,
  networkSettings,
  platform,
  clientTypes = defaultClientTypes,
  getJwtSigner,
  declaredTokenUrls = {},
}: {
  connectorTypeId?: string;
  actions: ConnectorSpec['actions'];
  /** The spec's declared token URLs, by auth type id, from `getDeclaredTokenUrls`. */
  declaredTokenUrls?: Readonly<Record<string, readonly string[]>>;
  getJwtSigner?: (connectorId: string) => ActionContext['signJwt'];
  getAxiosInstanceWithAuth: GetAxiosInstanceWithAuthFn;
  getCredential: GetCredentialFn;
  getClientLeasePool: () => LeasePool<unknown>;
  getRelayClient?: () => RelayClientContract | undefined;
  getAgentConnectorRunner?: () => AgentConnectorRunner | undefined;
  configurationUtilities?: ActionsConfigurationUtilities;
  networkSettings: ConnectorNetworkSettings;
  platform: PlatformServices;
  clientTypes?: Readonly<Record<string, ClientTypeSpec<unknown>>>;
}) =>
  async function (
    execOptions: ConnectorTypeExecutorOptions<RecordUnknown, RecordUnknown, RecordUnknown>
  ): Promise<ConnectorTypeExecutorRawResult<unknown>> {
    const {
      actionId: connectorId,
      config,
      connectorTokenClient,
      globalAuthHeaders,
      params,
      secrets,
      logger,
      signal,
      authMode,
      profileUid,
      connectorVersion,
      source,
    } = execOptions;
    const { subAction, subActionParams, fetchOptions } = params as ExecutorParams & {
      fetchOptions?: FetchOptions;
    };

    if (!actions[subAction]) {
      const errorMessage = `[Action][ExternalService] Unsupported subAction type ${subAction}.`;
      logger.error(errorMessage);
      throw new Error(errorMessage);
    }

    const selectedActions = config.selectedActions as SelectedActions;
    if (!isSelectedActionEnabled(subAction, selectedActions)) {
      const errorMessage = `[Action][ExternalService] Action '${subAction}' is not enabled for this connector.`;
      logger.error(errorMessage);
      throw new Error(errorMessage);
    }

    const action = actions[subAction];
    const authType = getConnectorAuthType({ secrets, config });
    if (!isActionSupportedForAuthType(action, authType)) {
      const customMessage =
        authType === undefined ? undefined : action.unsupportedAuthTypeMessages?.[authType];
      const availableSubActions = Object.entries(actions)
        .filter(
          ([name, candidate]) =>
            name !== TEST_CONNECTOR_SUB_ACTION &&
            isSelectedActionEnabled(name, selectedActions) &&
            isActionSupportedForAuthType(candidate, authType)
        )
        .map(([name]) => `"${name}"`);
      const availableSubActionsMessage =
        availableSubActions.length > 0
          ? ` Available sub-actions: ${availableSubActions.join(', ')}.`
          : '';
      const errorMessage =
        customMessage ??
        `Sub-action "${subAction}" is not supported by authentication type "${
          authType ?? 'unknown'
        }".${availableSubActionsMessage}`;
      logger.error(`error on ${connectorId} event: ${errorMessage}`);
      return {
        status: 'error',
        message: errorMessage,
        actionId: connectorId,
        retry: false,
        errorSource: TaskErrorSource.USER,
        failure: { class: 'user' },
      };
    }

    // Shared by getClient (authMode) and the Relay gate. Specs that route through the Relay
    // (isRelayAuth) read this same secrets.authType, so the two cannot disagree: the discriminated
    // union makes authType mandatory on saved connectors and buildConnector sets it on the
    // in-memory one. We read the auth type from `secrets` rather than the connector's persisted
    // `authMode`, which is inferred once when the connector is created and so can be absent (no
    // `authType` field, an auth type unknown at creation time, or an in-memory connector) and
    // would then fall back to `shared`.
    const authTypeId = (secrets as { authType?: string }).authType ?? 'none';

    const agentPolicyId = typeof config.agentPolicyId === 'string' ? config.agentPolicyId : '';
    const agentRunner = agentPolicyId ? getAgentConnectorRunner?.() : undefined;
    if (agentPolicyId && (!agentRunner || !configurationUtilities || !connectorTypeId)) {
      throw new Error(
        `[Action][ExternalService] Connector ${connectorId} runs on Elastic Agent, but no agent connector runner is available.`
      );
    }

    const axiosInstance = agentRunner
      ? createAgentAxiosInstance({
          runner: agentRunner,
          connectorId,
          connectorTypeId: connectorTypeId!,
          agentPolicyId,
          configurationUtilities: configurationUtilities!,
          kibanaRequest: execOptions.request,
          signal,
        })
      : await getAxiosInstanceWithAuth({
          connectorId,
          connectorTypeId,
          connectorTokenClient,
          additionalHeaders: globalAuthHeaders,
          secrets,
          signal,
          authMode,
          profileUid,
          ...(fetchOptions?.max_content_length
            ? { maxContentLength: fetchOptions.max_content_length }
            : {}),
          ...(declaredTokenUrls[authTypeId]
            ? { declaredTokenUrls: declaredTokenUrls[authTypeId] }
            : {}),
        });

    const pool = getClientLeasePool();
    const acquiredClients: Array<{
      clientType: ClientTypeSpec<unknown>;
      key: string;
      promise: Promise<unknown>;
      release: () => void;
    }> = [];

    // Release before invalidating: termination waits for every active use, including ours.
    const releaseAcquiredClients = (): void => {
      acquiredClients.forEach(({ release }) => release());
    };

    const invalidateAcquiredClientsForError = async (error: unknown): Promise<void> => {
      await Promise.all(
        acquiredClients.map(async ({ clientType, key, promise }) => {
          if (clientType.shouldInvalidateOnError?.(error)) {
            await pool.invalidate(key, promise);
          }
        })
      );
    };

    const derivedAuthMode = getAuthModeForAuthTypeId(authTypeId);
    const getClient = async (id: string): Promise<unknown> => {
      if (agentRunner) {
        throw createTaskRunError(
          new Error(
            `[Action][ExternalService] Client type ${id} is not supported for connectors that run on Elastic Agent.`
          ),
          TaskErrorSource.USER
        );
      }
      const clientType = clientTypes[id];
      if (!clientType) {
        throw new Error(`[Action][ExternalService] Unknown client type ${id}.`);
      }
      // The lease key uses this derived mode, not the persisted `authMode`: a per-user credential
      // leased under a `shared` identity would serve one user's warm client, and its captured
      // credential accessor, to every other user.

      if (derivedAuthMode === 'per-user' && authMode !== 'per-user') {
        throw createTaskRunError(
          new Error(
            `[Action][ExternalService] Refusing to lease a pooled client: auth type "${authTypeId}" is per-user but connector "${connectorId}" resolved to "${
              authMode ?? 'shared'
            }".`
          ),
          TaskErrorSource.FRAMEWORK
        );
      }

      if (derivedAuthMode === 'per-user' && !profileUid) {
        throw createTaskRunError(
          new Error('A profile UID is required to lease a per-user connector client.'),
          TaskErrorSource.USER
        );
      }
      try {
        if (!connectorVersion) {
          throw new Error(`Missing saved-object version for persisted connector "${connectorId}".`);
        }
        const key = buildClientLeaseKey({
          connectorId,
          clientTypeId: id,
          authMode: derivedAuthMode,
          profileUid,
          connectorVersion,
        });
        const { promise, release } = pool.acquire(
          key,
          () =>
            clientType.build({
              logger,
              config,
              networkSettings,
              platform,
              credential: getCredential({
                connectorId,
                connectorTypeId,
                secrets,
                connectorTokenClient,
                authMode,
                profileUid,
              }),
            }),
          (client) => clientType.terminate(client)
        );
        acquiredClients.push({ clientType, key, promise, release });
        return await promise;
      } catch (err) {
        const isUser = isClientUserError(err, clientType);
        const error = err instanceof Error ? err : new Error(String(err));
        throw createTaskRunError(error, isUser ? TaskErrorSource.USER : TaskErrorSource.FRAMEWORK);
      }
    };

    const sessionCache =
      connectorId &&
      connectorTokenClient &&
      authMode !== 'per-user' &&
      derivedAuthMode !== 'per-user'
        ? createSessionCache({ connectorId, connectorTokenClient, logger })
        : undefined;

    const relayClient =
      !agentRunner && authTypeUsesRelay(authTypeId) ? getRelayClient?.() : undefined;
    const runContext = isAgentBuilderExecutionSource(source) ? source.source.runContext : undefined;

    const actionContext: ActionContext = {
      log: logger,
      client: axiosInstance,
      // Agent-based connectors are authenticated by the agent only.
      secrets: agentRunner ? { authType: authTypeId } : secrets,
      config,
      getClient: getClient as ActionContext['getClient'],
      relay: runContext ? relayClient?.withRunContext(runContext) : relayClient,
      signJwt: getJwtSigner?.(connectorId),
      sessionCache,
    };

    try {
      let data = {};
      const res = await action.handler(actionContext, subActionParams);

      if (res != null) {
        data = res as Record<string, unknown>;
      }

      return { status: 'ok', data, actionId: connectorId };
    } catch (error) {
      releaseAcquiredClients();
      await invalidateAcquiredClientsForError(error);
      const errorSource = error instanceof Error ? getErrorSource(error) : undefined;
      if (errorSource === TaskErrorSource.FRAMEWORK) throw error;
      const errorMessage = error instanceof Error ? error.message : String(error);
      const contentLengthBytes = getResponseSizeHeaderBytes({
        error,
        headerName: action.responseSizeHeader ?? DEFAULT_RESPONSE_SIZE_HEADER,
      });
      const errorMeta = getErrorMeta({ error, contentLengthBytes });
      const retryDate = getRetryDate(error);
      const vendorStatusCode = getVendorStatus(error);
      // Splits a `handler` failure that crashed on the data (a TypeError on a field that
      // wasn't there) from one the connector raised deliberately. Kept separate from the
      // public `errorName`, which callers branch on and which carries its own `errorMeta`.
      const failureErrorName = error instanceof Error ? error.name : undefined;
      logger.error(`error on ${connectorId} event: ${errorMessage}`);
      return {
        status: 'error',
        message: errorMessage,
        actionId: connectorId,
        failure: {
          class: classifyConnectorFailure(error),
          ...(vendorStatusCode !== undefined ? { statusCode: vendorStatusCode } : {}),
          ...(failureErrorName ? { errorName: failureErrorName } : {}),
        },
        ...(errorMeta ? { errorMeta } : {}),
        ...(errorSource === TaskErrorSource.USER
          ? { retry: false, errorSource: TaskErrorSource.USER }
          : retryDate
            ? { retry: retryDate }
            : {}),
      };
    } finally {
      releaseAcquiredClients();
    }
  };
