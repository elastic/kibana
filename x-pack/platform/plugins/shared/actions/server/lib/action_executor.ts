/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { PublicMethodsOf } from '@kbn/utility-types';
import type { AnalyticsServiceStart, KibanaRequest, Logger } from '@kbn/core/server';
import {
  type AuthenticatedUser,
  type SecurityServiceStart,
  SavedObjectsErrorHelpers,
} from '@kbn/core/server';
import { cloneDeep, startsWith } from 'lodash';
import { set } from '@kbn/safer-lodash-set';
import { addSpanLabels, withSpan } from '@kbn/apm-utils';
import type { EncryptedSavedObjectsClient } from '@kbn/encrypted-saved-objects-plugin/server';
import type { SpacesServiceStart } from '@kbn/spaces-plugin/server';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import type { SpaceId } from '@kbn/core-spaces-common';
import type { CoreScopedOlsService } from '@kbn/core-security-server';
import { generalAccessPermits } from '@kbn/ols';
import type { IEventLogger } from '@kbn/event-log-plugin/server';
import { SAVED_OBJECT_REL_PRIMARY } from '@kbn/event-log-plugin/server';
import { createTaskRunError, TaskErrorSource } from '@kbn/task-manager-plugin/server';
import {
  getErrorSource as getTaskManagerErrorSource,
  isRetryableError,
} from '@kbn/task-manager-plugin/server/task_running';
import {
  EARS_AUTH_ID,
  isConnectorAuthorizationError,
  isConnectorOutboundActionsEnabled,
} from '@kbn/connector-specs';
import { IN_MEMORY_CONNECTOR_REVISION } from './single_file_connectors/build_client_lease_key';
import { GEN_AI_TOKEN_COUNT_EVENT } from './event_based_telemetry';
import { logEarsEvent } from './ears/log_ears_event';
import { ConnectorUsageCollector } from '../usage/connector_usage_collector';
import type { ConnectorExecuteErrorType } from './connector_metrics';
import {
  DEFAULT_SUB_ACTION,
  getConnectorAuthType,
  getConnectorExecuteOrigin,
  recordConnectorAuth,
  recordConnectorExecute,
} from './connector_metrics';
import {
  getGenAiTokenTracking,
  shouldTrackGenAiToken,
} from './token_tracking/gen_ai_token_tracking';
import {
  validateConfig,
  validateConnector,
  validateParams,
  validateSecrets,
} from './validate_with_schema';
import type {
  ActionType,
  ActionTypeConfig,
  ActionTypeExecutorRawResult,
  ActionTypeExecutorResult,
  ActionTypeRegistryContract,
  ActionTypeSecrets,
  ConnectorTokenClientContract,
  GetServicesFunction,
  GetUnsecuredServicesFunction,
  InMemoryConnector,
  RawAction,
  Services,
  UnsecuredServices,
  ValidatorServices,
} from '../types';
import { UNALLOWED_FOR_UNSECURE_EXECUTION_CONNECTOR_TYPE_IDS } from '../types';
import { EVENT_LOG_ACTIONS } from '../constants/event_log';
import { ACTION_SAVED_OBJECT_TYPE } from '../constants/saved_objects';
import type { ActionExecutionSource, ActionExecutionSourceType } from './action_execution_source';
import type { RelatedSavedObjects } from './related_saved_objects';
import { createActionEventLogRecordObject } from './create_action_event_log_record_object';
import { ActionExecutionError, ActionExecutionErrorReason } from './errors/action_execution_error';
import { SpecVersionUnavailableError } from './errors/spec_version_unavailable_error';
import { OUTBOUND_ACTIONS_DISABLED_MESSAGE } from './outbound_actions_enabled';
import type { ActionsAuthorization } from '../authorization/actions_authorization';
import type { ConnectorRateLimiter } from './connector_rate_limiter';
import type { ConnectorAclReader } from './connector_acl_reader';
import { getConnectorOls } from './connector_access';
import { CONNECTOR_ACCESS_POLICY } from '../../common/access_policy';

// 1,000,000 nanoseconds in 1 millisecond
const Millis2Nanos = 1000 * 1000;

export interface ActionExecutorContext {
  logger: Logger;
  spaces?: SpacesServiceStart;
  security: SecurityServiceStart;
  getServices: GetServicesFunction;
  getUnsecuredServices: GetUnsecuredServicesFunction;
  encryptedSavedObjectsClient: EncryptedSavedObjectsClient;
  actionTypeRegistry: ActionTypeRegistryContract;
  analyticsService: AnalyticsServiceStart;
  eventLogger: IEventLogger;
  inMemoryConnectors: InMemoryConnector[];
  getActionsAuthorizationWithRequest: (request: KibanaRequest) => ActionsAuthorization;
  readConnectorAcls: ConnectorAclReader;
  getCurrentUserProfileIdFromAPIKey: (request: KibanaRequest) => Promise<string | undefined>;
  kibanaVersion: string;
}

export interface TaskInfo {
  scheduled: Date;
  attempts: number;
}

export interface ExecuteOptions<Source = unknown> {
  actionExecutionId: string;
  actionId: string;
  consumer?: string;
  executionId?: string;
  params: Record<string, unknown>;
  relatedSavedObjects?: RelatedSavedObjects;
  request: KibanaRequest;
  /**
   * Optional space override. When provided, Action execution will be scoped to this spaceId.
   */
  spaceId?: SpaceId;
  source?: ActionExecutionSource<Source>;
  taskInfo?: TaskInfo;
  connectorTokenClient?: ConnectorTokenClientContract;
  signal?: AbortSignal;
  /**
   * Internal. Skips the object-level security check of the stored connector, for callers that
   * already ran it for the same request. Queued executions must not set it.
   */
  skipConnectorAccessCheck?: boolean;
}

type ExecuteHelperOptions<Source = unknown> = Omit<
  ExecuteOptions<Source>,
  'request' | 'skipConnectorAccessCheck'
> & {
  currentUser?: AuthenticatedUser | null;
  connectorTokenClient?: ConnectorTokenClientContract;
  checkCanExecuteFn?: (connectorTypeId: string, actionInfo: ActionInfo) => Promise<void>;
  executeLabel: string;
  namespace: { namespace?: string };
  request?: KibanaRequest;
  services: Services | UnsecuredServices;
  spaceId?: SpaceId;
};

type UnsecuredExecuteOptions<Source = unknown> = Pick<
  ExecuteOptions<Source>,
  'actionExecutionId' | 'actionId' | 'params' | 'relatedSavedObjects' | 'source'
> & {
  spaceId: SpaceId;
};

export type ActionExecutorContract = PublicMethodsOf<ActionExecutor>;

export class ActionExecutor {
  private isInitialized = false;
  private actionExecutorContext?: ActionExecutorContext;
  private readonly isESOCanEncrypt: boolean;
  private connectorRateLimiter: ConnectorRateLimiter;
  private actionInfo: ActionInfo | undefined;

  constructor({
    isESOCanEncrypt,
    connectorRateLimiter,
  }: {
    isESOCanEncrypt: boolean;
    connectorRateLimiter: ConnectorRateLimiter;
  }) {
    this.isESOCanEncrypt = isESOCanEncrypt;
    this.connectorRateLimiter = connectorRateLimiter;
  }

  public initialize(actionExecutorContext: ActionExecutorContext) {
    if (this.isInitialized) {
      throw new Error('ActionExecutor already initialized');
    }
    this.isInitialized = true;
    this.actionExecutorContext = actionExecutorContext;
  }

  public async execute({
    actionExecutionId,
    actionId,
    connectorTokenClient,
    consumer,
    executionId,
    request,
    params,
    relatedSavedObjects,
    spaceId: spaceIdOverride,
    source,
    taskInfo,
    signal,
    skipConnectorAccessCheck,
  }: ExecuteOptions): Promise<ActionTypeExecutorResult<unknown>> {
    const {
      actionTypeRegistry,
      getActionsAuthorizationWithRequest,
      getServices,
      readConnectorAcls,
      security,
      spaces,
    } = this.actionExecutorContext!;

    const services = getServices(request);
    const spaceId = spaceIdOverride ?? (spaces && request.spaceId);
    const namespace = spaceId && spaceId !== 'default' ? { namespace: spaceId } : {};
    const authorization = getActionsAuthorizationWithRequest(request);
    const currentUser = security?.authc.getCurrentUser(request);

    return await this.executeHelper({
      actionExecutionId,
      actionId,
      connectorTokenClient,
      consumer,
      currentUser,
      checkCanExecuteFn: async (connectorTypeId: string, actionInfo: ActionInfo) => {
        /**
         * Ensures correct permissions for execution and
         * performs authorization checks for system actions.
         * It will thrown an error in case of failure.
         */
        await ensureAuthorizedToExecute({
          params,
          actionId,
          actionTypeId: connectorTypeId,
          actionTypeRegistry,
          authorization,
          source: source?.type,
        });

        if (actionInfo.isInMemory) {
          return;
        }
        await ensureAllowedToUseConnector({
          actionId,
          actionName: actionInfo.name,
          actionTypeId: connectorTypeId,
          authorization,
          ols: skipConnectorAccessCheck
            ? undefined
            : getConnectorOls({ request, securityService: security }),
          readConnectorAcls,
          spaceId: spaceId ?? DEFAULT_SPACE_ID,
        });
      },
      executeLabel: `execute_action`,
      executionId,
      namespace,
      params,
      relatedSavedObjects,
      request,
      services,
      source,
      spaceId,
      taskInfo,
      signal,
    });
  }

  public async executeUnsecured({
    actionExecutionId,
    actionId,
    params,
    relatedSavedObjects,
    spaceId,
    source,
  }: UnsecuredExecuteOptions): Promise<ActionTypeExecutorResult<unknown>> {
    const { actionTypeRegistry, getUnsecuredServices, readConnectorAcls, security } =
      this.actionExecutorContext!;

    const services = getUnsecuredServices();
    const namespace = spaceId && spaceId !== 'default' ? { namespace: spaceId } : {};

    return await this.executeHelper({
      actionExecutionId,
      actionId,
      checkCanExecuteFn: async (connectorTypeId: string, actionInfo: ActionInfo) => {
        let errorMessage: string | null = null;
        if (UNALLOWED_FOR_UNSECURE_EXECUTION_CONNECTOR_TYPE_IDS.includes(connectorTypeId)) {
          errorMessage = `Cannot execute unsecured "${connectorTypeId}" action - execution of this type is not allowed`;
        }

        // We don't allow execute system actions in unsecured manner because they require a request
        if (actionTypeRegistry.isSystemActionType(connectorTypeId)) {
          errorMessage = `Cannot execute unsecured system action`;
        }

        // There is no request to scope the OLS service to, so only a connector that general access
        // permits can run.
        if (!errorMessage && !actionInfo.isInMemory && security?.authz.ols) {
          const acls = await readConnectorAcls({
            spaceId: spaceId ?? DEFAULT_SPACE_ID,
            ids: [actionId],
          });
          if (
            !acls.has(actionId) ||
            !generalAccessPermits(CONNECTOR_ACCESS_POLICY, acls.get(actionId), 'execute')
          ) {
            errorMessage = `Cannot execute unsecured action on a restricted connector`;
          }
        }

        if (errorMessage) {
          throw new ActionExecutionError(errorMessage, ActionExecutionErrorReason.Authorization, {
            actionId,
            status: 'error',
            message: errorMessage,
            retry: false,
            errorSource: TaskErrorSource.USER,
          });
        }
      },
      executeLabel: `execute_unsecured_action`,
      namespace,
      params,
      relatedSavedObjects,
      services,
      source,
      spaceId,
    });
  }

  public async logCancellation<Source = unknown>({
    actionId,
    request,
    relatedSavedObjects,
    source,
    executionId,
    taskInfo,
    consumer,
    actionExecutionId,
    spaceId: spaceIdOverride,
  }: {
    actionId: string;
    actionExecutionId: string;
    request: KibanaRequest;
    taskInfo?: TaskInfo;
    executionId?: string;
    relatedSavedObjects: RelatedSavedObjects;
    source?: ActionExecutionSource<Source>;
    consumer?: string;
    spaceId?: SpaceId;
  }) {
    const { spaces, eventLogger } = this.actionExecutorContext!;

    const spaceId = spaceIdOverride ?? (spaces && request.spaceId);
    const namespace = spaceId && spaceId !== 'default' ? { namespace: spaceId } : {};

    if (!this.actionInfo || this.actionInfo.actionId !== actionId) {
      this.actionInfo = await this.getActionInfoInternal(actionId, namespace.namespace);
    }

    const task = taskInfo
      ? {
          task: {
            scheduled: taskInfo.scheduled.toISOString(),
            scheduleDelay: Millis2Nanos * (Date.now() - taskInfo.scheduled.getTime()),
          },
        }
      : {};
    // Write event log entry
    const event = createActionEventLogRecordObject({
      actionId,
      consumer,
      action: EVENT_LOG_ACTIONS.executeTimeout,
      message: `action: ${this.actionInfo.actionTypeId}:${actionId}: '${
        this.actionInfo.name ?? ''
      }' execution cancelled due to timeout - exceeded default timeout of "5m"`,
      ...namespace,
      ...task,
      executionId,
      spaceId,
      savedObjects: [
        {
          type: 'action',
          id: actionId,
          typeId: this.actionInfo.actionTypeId,
          relation: SAVED_OBJECT_REL_PRIMARY,
        },
      ],
      relatedSavedObjects,
      actionExecutionId,
      isInMemory: this.actionInfo.isInMemory,
      ...(source ? { source } : {}),
      actionTypeId: this.actionInfo.actionTypeId,
    });

    eventLogger.logEvent(event);
  }

  private async getActionInfoInternal(
    actionId: string,
    namespace: string | undefined
  ): Promise<ActionInfo> {
    const { encryptedSavedObjectsClient, inMemoryConnectors } = this.actionExecutorContext!;

    // check to see if it's in memory connector first
    const inMemoryAction = inMemoryConnectors.find(
      (inMemoryConnector) => inMemoryConnector.id === actionId
    );
    if (inMemoryAction) {
      return {
        actionTypeId: inMemoryAction.actionTypeId,
        name: inMemoryAction.name,
        config: inMemoryAction.config,
        secrets: inMemoryAction.secrets,
        actionId,
        isInMemory: true,
        connectorVersion: IN_MEMORY_CONNECTOR_REVISION,
        rawAction: { ...inMemoryAction, isMissingSecrets: false },
      };
    }

    if (!this.isESOCanEncrypt) {
      throw createTaskRunError(
        new Error(
          `Unable to execute action because the Encrypted Saved Objects plugin is missing encryption key. Please set xpack.encryptedSavedObjects.encryptionKey in the kibana.yml or use the bin/kibana-encryption-keys command.`
        ),
        TaskErrorSource.FRAMEWORK
      );
    }

    try {
      const rawAction = await encryptedSavedObjectsClient.getDecryptedAsInternalUser<RawAction>(
        'action',
        actionId,
        {
          namespace: namespace === 'default' ? undefined : namespace,
        }
      );
      const {
        attributes: { secrets, actionTypeId, config, name },
      } = rawAction;

      return {
        actionTypeId,
        name,
        config,
        secrets,
        actionId,
        connectorVersion: rawAction.version,
        rawAction: rawAction.attributes,
      };
    } catch (e) {
      if (SavedObjectsErrorHelpers.isNotFoundError(e)) {
        throw createTaskRunError(e, TaskErrorSource.USER);
      }
      throw createTaskRunError(e, TaskErrorSource.FRAMEWORK);
    }
  }

  private async executeHelper({
    actionExecutionId,
    actionId,
    connectorTokenClient,
    consumer,
    currentUser,
    checkCanExecuteFn,
    executeLabel,
    executionId,
    namespace,
    params,
    relatedSavedObjects,
    request,
    services,
    source,
    spaceId,
    taskInfo,
    signal,
  }: ExecuteHelperOptions): Promise<ActionTypeExecutorResult<unknown>> {
    if (!this.isInitialized) {
      throw new Error('ActionExecutor not initialized');
    }

    const providedProfileUid = request
      ? await this.actionExecutorContext!.getCurrentUserProfileIdFromAPIKey(request)
      : undefined;

    return withSpan(
      {
        name: executeLabel,
        type: 'actions',
        labels: {
          actions_connector_id: actionId,
        },
      },
      async (span) => {
        const { actionTypeRegistry, analyticsService, eventLogger } = this.actionExecutorContext!;

        const actionInfo = await this.getActionInfoInternal(actionId, namespace.namespace);

        const { actionTypeId, name, config, secrets, rawAction, connectorVersion, isInMemory } =
          actionInfo;
        const authMode = rawAction.authMode;
        const profileUid = providedProfileUid || currentUser?.profile_uid;
        const loggerId = actionTypeId.startsWith('.') ? actionTypeId.substring(1) : actionTypeId;
        const logger = this.actionExecutorContext!.logger.get(loggerId);

        const connectorUsageCollector = new ConnectorUsageCollector({
          logger,
          connectorId: actionId,
          connectorTypeId: actionTypeId,
        });

        if (!this.actionInfo || this.actionInfo.actionId !== actionId) {
          this.actionInfo = actionInfo;
        }

        if (this.connectorRateLimiter.isRateLimited(actionTypeId)) {
          recordConnectorExecute({
            connectorType: actionTypeId,
            specBased: actionTypeRegistry.isSpecActionType(actionTypeId),
            origin: getConnectorExecuteOrigin(source?.type),
            errorType: 'rate_limited',
            errorSource: 'user',
          });
          return {
            actionId,
            status: 'error',
            message: `Action execution rate limit exceeded for connector: ${actionTypeId}`,
            retry: true,
            errorSource: TaskErrorSource.USER,
          };
        }

        if (
          !actionTypeRegistry.isActionExecutable(actionId, actionTypeId, {
            notifyUsage: true,
          })
        ) {
          try {
            actionTypeRegistry.ensureActionTypeEnabled(actionTypeId);
          } catch (e) {
            recordConnectorExecute({
              connectorType: actionTypeId,
              specBased: actionTypeRegistry.isSpecActionType(actionTypeId),
              origin: getConnectorExecuteOrigin(source?.type),
              errorType: 'disabled',
              errorSource: 'framework',
            });
            throw createTaskRunError(e, TaskErrorSource.FRAMEWORK);
          }
        }
        const configurationUtilities = actionTypeRegistry.getUtils();
        let resolved:
          | { ok: true; actionType: ActionType; executor: NonNullable<ActionType['executor']> }
          | { ok: false; error: ActionExecutionError };
        try {
          const matchedType = actionTypeRegistry.get(actionTypeId, rawAction.specVersion, {
            requireMajorOne: true,
          });
          if (!matchedType.executor) {
            throw new Error(
              `Connector type "${actionTypeId}" does not have an execute function and cannot be executed.`
            );
          }
          if (!matchedType.validate.params) {
            throw new Error(
              `Connector type "${actionTypeId}" does not have a params validator and cannot be executed.`
            );
          }
          resolved = { ok: true, actionType: matchedType, executor: matchedType.executor };
        } catch (err) {
          if (!(err instanceof SpecVersionUnavailableError)) {
            throw err;
          }
          resolved = {
            ok: false,
            error: createSpecVersionExecutionError({
              actionId,
              err,
              kibanaVersion: this.actionExecutorContext!.kibanaVersion,
            }),
          };
        }

        if (span) {
          span.name = `${executeLabel} ${actionTypeId}`;
          addSpanLabels({
            actions_connector_type_id: actionTypeId,
          });
        }

        const actionLabel = `${actionTypeId}:${actionId}: ${name}`;
        logger.debug(`executing action ${actionLabel}`, {
          labels: {
            actionLabel,
            actionTypeId,
            actionId,
            spaceId,
          },
        });

        const task = taskInfo
          ? {
              task: {
                scheduled: taskInfo.scheduled.toISOString(),
                scheduleDelay: Millis2Nanos * (Date.now() - taskInfo.scheduled.getTime()),
              },
            }
          : {};

        const executedSpecVersion = resolved.ok
          ? resolved.actionType.spec?.metadata.specVersion
          : undefined;

        const event = createActionEventLogRecordObject({
          actionId,
          action: EVENT_LOG_ACTIONS.execute,
          consumer,
          ...namespace,
          ...task,
          executionId,
          spaceId,
          savedObjects: [
            {
              type: 'action',
              id: actionId,
              typeId: actionTypeId,
              relation: SAVED_OBJECT_REL_PRIMARY,
            },
          ],
          relatedSavedObjects,
          name,
          actionExecutionId,
          isInMemory: this.actionInfo.isInMemory,
          ...(source ? { source } : {}),
          actionTypeId,
          specVersion: executedSpecVersion,
        });

        eventLogger.startTiming(event);

        const startEvent = cloneDeep({
          ...event,
          event: {
            ...event.event,
            action: EVENT_LOG_ACTIONS.executeStart,
          },
          message: `action started: ${actionLabel}`,
        });

        eventLogger.logEvent(startEvent);

        let actionType: ActionType;
        let executor: NonNullable<ActionType['executor']>;
        let validatedParams: Record<string, unknown>;
        let validatedConfig: Record<string, unknown>;
        let validatedSecrets: Record<string, unknown>;
        try {
          if (!resolved.ok) {
            throw resolved.error;
          }
          ({ actionType, executor } = resolved);

          ensureOutboundActionsEnabled({ actionId, actionTypeId, config });
          const validationResult = validateAction(
            {
              actionId,
              actionType,
              params,
              config,
              secrets,
              taskInfo,
            },
            { configurationUtilities }
          );
          validatedParams = validationResult.validatedParams;
          validatedConfig = validationResult.validatedConfig;
          validatedSecrets = validationResult.validatedSecrets;
        } catch (err) {
          if (!(err instanceof ActionExecutionError)) {
            throw err;
          }
          eventLogger.stopTiming(event);
          span?.setOutcome('failure');
          event.event!.outcome = 'failure';
          event.message = `action execution failure: ${actionLabel}`;
          event.error = { message: err.message };
          logger.warn(`action execution failure: ${actionLabel}: ${err.message}`, {
            labels: {
              actionTypeId,
              actionLabel,
              actionId,
              spaceId,
              name,
            },
          });
          eventLogger.logEvent(event);
          recordConnectorExecute({
            connectorType: actionTypeId,
            specBased: actionTypeRegistry.isSpecActionType(actionTypeId),
            origin: getConnectorExecuteOrigin(source?.type),
            errorType: err.reason === ActionExecutionErrorReason.SpecVersion ? 'other' : 'invalid',
            errorSource: err.result?.errorSource === TaskErrorSource.USER ? 'user' : 'framework',
          });
          return err.result;
        }

        // secrets (and config) can be undefined for connectors without them, so read via the null-safe helper
        const isEarsPerUserExecution =
          authMode === 'per-user' &&
          getConnectorAuthType({ config: validatedConfig, secrets: validatedSecrets }) ===
            EARS_AUTH_ID;

        let rawResult: ActionTypeExecutorRawResult<unknown>;
        let errorType: ConnectorExecuteErrorType = 'other';
        const executionStartedAt = Date.now();
        try {
          if (checkCanExecuteFn) {
            await checkCanExecuteFn(actionTypeId, actionInfo);
          }

          rawResult = await executor({
            actionId,
            services,
            params: validatedParams,
            config: validatedConfig,
            secrets: validatedSecrets,
            taskInfo,
            globalAuthHeaders: actionType.globalAuthHeaders,
            configurationUtilities,
            logger,
            source,
            ...(actionType.isSystemActionType ? { request } : {}),
            connectorUsageCollector,
            connectorTokenClient,
            signal,
            authMode,
            profileUid,
            connectorVersion: isInMemory ? IN_MEMORY_CONNECTOR_REVISION : connectorVersion,
          });

          if (rawResult && rawResult.status === 'error') {
            rawResult.errorSource = TaskErrorSource.USER;
          }
        } catch (err) {
          const errorSource = getErrorSource(err) || TaskErrorSource.FRAMEWORK;
          if (err.reason === ActionExecutionErrorReason.Authorization) {
            errorType = 'unauthorized';
            rawResult = err.result;
          } else if (isConnectorAuthorizationError(err)) {
            errorType = 'auth_failed';
            recordConnectorAuth({
              phase: 'execute',
              authType: getConnectorAuthType({ config, secrets }),
              connectorType: actionTypeId,
              errorType: 'authorization_failed',
            });
            rawResult = {
              actionId,
              status: 'error',
              message: 'an error occurred while running the action',
              serviceMessage: err.message,
              errorName: 'ConnectorAuthorizationError',
              errorMeta: {
                connectorName: name,
                authMethod: err.authMethod,
                reason: err.reason,
              },
              error: err,
              retry: false,
              errorSource: TaskErrorSource.USER,
            };
          } else {
            rawResult = {
              actionId,
              status: 'error',
              message: 'an error occurred while running the action',
              serviceMessage: err.message,
              error: err,
              retry: isRetryableError(err) ?? true,
              errorSource,
            };
          }
        }

        this.connectorRateLimiter.log(actionTypeId);

        // allow null-ish return to indicate success
        const result = rawResult || {
          actionId,
          status: 'ok',
        };

        const { subAction } = validatedParams;
        recordConnectorExecute({
          connectorType: actionTypeId,
          specBased: actionTypeRegistry.isSpecActionType(actionTypeId),
          origin: getConnectorExecuteOrigin(source?.type),
          // Validated against the connector's params schema, so the value is bounded.
          // Connectors without sub-actions have a single operation, reported as "default".
          subAction: typeof subAction === 'string' ? subAction : DEFAULT_SUB_ACTION,
          ...(result.status === 'ok'
            ? {}
            : {
                errorType,
                errorSource: result.errorSource === TaskErrorSource.USER ? 'user' : 'framework',
                failureClass: result.failure?.class,
                statusCode: result.failure?.statusCode,
                // The public `errorName` for failures the framework names itself, else the
                // name the handler threw.
                errorName: result.failure?.errorName ?? result.errorName,
              }),
          durationMs: Date.now() - executionStartedAt,
        });

        event.event = event.event || {};

        // `failure` is telemetry only and is dropped here with `error`, so it never reaches a caller.
        const { error, failure: _failure, ...resultWithoutError } = result;

        function completeEventLogging() {
          eventLogger.stopTiming(event);

          event.user = event.user || {};
          event.user.name = currentUser?.username;
          event.user.id = currentUser?.profile_uid;
          if (currentUser?.api_key) {
            event.kibana!.user_api_key = {
              name: currentUser.api_key?.name,
              id: currentUser.api_key?.id,
            };
          }

          set(
            event,
            'kibana.action.execution.usage.request_body_bytes',
            connectorUsageCollector.getRequestBodyByte()
          );

          if (result.status === 'ok') {
            span?.setOutcome('success');
            event.event!.outcome = 'success';
            event.message = `action executed: ${actionLabel}`;
          } else if (result.status === 'error') {
            span?.setOutcome('failure');
            event.event!.outcome = 'failure';
            event.message = `action execution failure: ${actionLabel}`;
            event.error = event.error || {};
            event.error.message = actionErrorToMessage(result);
            if (result.error) {
              logger.error(result.error, {
                labels: {
                  actionLabel,
                  actionTypeId,
                  actionId,
                  spaceId,
                  name,
                  alertId: validatedParams.alertId,
                  alertExecutionId: validatedParams.alertExecutionId,
                  ruleId: validatedParams.ruleId,
                },
                tags: ['action-run-failed', `${result.errorSource}-error`],
                error: { stack_trace: result.error.stack },
              });
            }
            logger.warn(`action execution failure: ${actionLabel}: ${event.error.message}`, {
              labels: {
                actionLabel,
                actionTypeId,
                actionId,
                spaceId,
                name,
                alertId: validatedParams.alertId,
                alertExecutionId: validatedParams.alertExecutionId,
                ruleId: validatedParams.ruleId,
              },
            });
          } else {
            span?.setOutcome('failure');
            event.event!.outcome = 'failure';
            event.message = `action execution returned unexpected result: ${actionLabel}: "${result.status}"`;
            event.error = event.error || {};
            event.error.message = 'action execution returned unexpected result';
            logger.warn(
              `action execution failure: ${actionLabel}: returned unexpected result "${result.status}"`,
              {
                labels: {
                  actionLabel,
                  actionTypeId,
                  actionId,
                  spaceId,
                  name,
                  alertId: validatedParams.alertId,
                  alertExecutionId: validatedParams.alertExecutionId,
                  ruleId: validatedParams.ruleId,
                },
              }
            );
          }

          eventLogger.logEvent(event);

          if (isEarsPerUserExecution) {
            logEarsEvent(logger, {
              step: 'execute',
              outcome: result.status === 'ok' ? 'success' : 'failure',
              connectorId: actionId,
              profileUid,
              spaceId,
              executionId: actionExecutionId,
              extra: { actionTypeId },
            });
          }
        }

        // start genai extension
        if (
          result.status === 'ok' &&
          shouldTrackGenAiToken(actionTypeId, `${validatedParams.subAction}`)
        ) {
          getGenAiTokenTracking({
            actionTypeId,
            logger,
            result,
            validatedParams,
          })
            .then((tokenTracking) => {
              if (tokenTracking != null) {
                set(event, 'kibana.action.execution.gen_ai.usage', {
                  total_tokens: tokenTracking.total_tokens ?? 0,
                  prompt_tokens: tokenTracking.prompt_tokens ?? 0,
                  completion_tokens: tokenTracking.completion_tokens ?? 0,
                });

                analyticsService.reportEvent(GEN_AI_TOKEN_COUNT_EVENT.eventType, {
                  actionTypeId,
                  total_tokens: tokenTracking.total_tokens ?? 0,
                  prompt_tokens: tokenTracking.prompt_tokens ?? 0,
                  completion_tokens: tokenTracking.completion_tokens ?? 0,
                  aggregateBy: tokenTracking?.telemetry_metadata?.aggregateBy,
                  pluginId: tokenTracking?.telemetry_metadata?.pluginId,
                  ...(actionTypeId === '.gen-ai' && config?.apiProvider != null
                    ? { provider: config?.apiProvider }
                    : {}),
                  ...(config?.defaultModel != null ? { model: config?.defaultModel } : {}),
                });
              }
            })
            .catch((err) => {
              logger.error('Failed to calculate tokens from streaming response', {
                labels: {
                  actionLabel,
                  actionTypeId,
                  actionId,
                  spaceId,
                  name,
                  alertId: validatedParams.alertId,
                  alertExecutionId: validatedParams.alertExecutionId,
                },
              });
              logger.error(err, {
                labels: {
                  actionLabel,
                  actionTypeId,
                  actionId,
                  spaceId,
                  name,
                  alertId: validatedParams.alertId,
                  alertExecutionId: validatedParams.alertExecutionId,
                  ruleId: validatedParams.ruleId,
                },
              });
            })
            .finally(() => {
              completeEventLogging();
            });
          return resultWithoutError;
        }
        // end genai extension

        completeEventLogging();

        return resultWithoutError;
      }
    );
  }
}

export interface ActionInfo {
  actionTypeId: string;
  name: string;
  config: ActionTypeConfig;
  secrets: ActionTypeSecrets;
  actionId: string;
  isInMemory?: boolean;
  connectorVersion?: string;
  rawAction: RawAction;
}

function getErrorSource(error: Error): TaskErrorSource | undefined {
  const SOCKET_DISCONNECTED_ERROR_MESSAGE = 'Client network socket disconnected';

  if (startsWith(error.message, SOCKET_DISCONNECTED_ERROR_MESSAGE)) {
    return TaskErrorSource.USER;
  }

  return getTaskManagerErrorSource(error);
}

function actionErrorToMessage(result: ActionTypeExecutorRawResult<unknown>): string {
  let message = result.message || 'unknown error running action';

  if (result.serviceMessage) {
    message = `${message}: ${result.serviceMessage}`;
  }

  if (result.retry instanceof Date) {
    message = `${message}; retry at ${result.retry.toISOString()}`;
  } else if (result.retry) {
    message = `${message}; retry: ${JSON.stringify(result.retry)}`;
  }

  return message;
}

/**
 * Converts a `SpecVersionUnavailableError` into an `ActionExecutionError` with the right retry flag.
 * A retry helps only when the version is not loaded yet. The text is in `message` because the task
 * runner keeps only the message.
 */
function createSpecVersionExecutionError({
  actionId,
  err,
  kibanaVersion,
}: {
  actionId: string;
  err: SpecVersionUnavailableError;
  kibanaVersion: string;
}): ActionExecutionError {
  const { reason, specVersion, actionTypeId } = err;
  const isNotLoaded = reason === 'not_loaded';
  let message: string;
  if (isNotLoaded) {
    message = `Spec version "${specVersion}" of connector type "${actionTypeId}" is not loaded on this node. Retry the execution.`;
  } else if (reason === 'invalid_version') {
    message = `Spec version "${specVersion}" of connector type "${actionTypeId}" is not a valid "major.minor" version. The execution will not be retried.`;
  } else {
    message = `Spec version "${specVersion}" of connector type "${actionTypeId}" could not be built by Kibana ${kibanaVersion}. The execution will not be retried.`;
  }
  return new ActionExecutionError(message, ActionExecutionErrorReason.SpecVersion, {
    actionId,
    status: 'error',
    message,
    retry: isNotLoaded,
    errorSource: TaskErrorSource.FRAMEWORK,
  });
}

/** A dual connector with outbound off cannot run or test actions. This runs before any schema validation. */
function ensureOutboundActionsEnabled({
  actionId,
  actionTypeId,
  config,
}: {
  actionId: string;
  actionTypeId: string;
  config: Record<string, unknown>;
}): void {
  if (isConnectorOutboundActionsEnabled({ actionTypeId, config })) {
    return;
  }
  throw new ActionExecutionError(
    OUTBOUND_ACTIONS_DISABLED_MESSAGE,
    ActionExecutionErrorReason.Validation,
    {
      actionId,
      status: 'error',
      message: OUTBOUND_ACTIONS_DISABLED_MESSAGE,
      retry: false,
      errorSource: TaskErrorSource.USER,
    }
  );
}

interface ValidateActionOpts {
  actionId: string;
  actionType: ActionType;
  params: Record<string, unknown>;
  config: Record<string, unknown>;
  secrets: Record<string, unknown>;
  taskInfo?: TaskInfo;
}

function validateAction(
  { actionId, actionType, params, config, secrets, taskInfo }: ValidateActionOpts,
  validatorServices: ValidatorServices
) {
  let validatedParams: Record<string, unknown>;
  let validatedConfig: Record<string, unknown>;
  let validatedSecrets: Record<string, unknown>;

  try {
    // Params validator is guaranteed to exist at this point (validated in execute method)
    validatedParams = validateParams(actionType, params, validatorServices);
  } catch (err) {
    throw new ActionExecutionError(err.message, ActionExecutionErrorReason.Validation, {
      actionId,
      status: 'error',
      message: err.message,
      retry: !!taskInfo,
      errorSource: TaskErrorSource.USER,
    });
  }

  try {
    validatedConfig = validateConfig(actionType, config, validatorServices);
    validatedSecrets = validateSecrets(actionType, secrets, validatorServices);
    if (actionType.validate?.connector) {
      validateConnector(actionType, {
        config,
        secrets,
      });
    }

    return { validatedParams, validatedConfig, validatedSecrets };
  } catch (err) {
    throw new ActionExecutionError(err.message, ActionExecutionErrorReason.Validation, {
      actionId,
      status: 'error',
      message: err.message,
      retry: !!taskInfo,
      errorSource: TaskErrorSource.FRAMEWORK,
    });
  }
}

interface EnsureAuthorizedToExecuteOpts {
  actionId: string;
  actionTypeId: string;
  params: Record<string, unknown>;
  actionTypeRegistry: ActionTypeRegistryContract;
  authorization: ActionsAuthorization;
  source?: ActionExecutionSourceType;
}

const toConnectorAccessError = (actionId: string, message: string) =>
  new ActionExecutionError(message, ActionExecutionErrorReason.Authorization, {
    actionId,
    status: 'error',
    message,
    retry: false,
    errorSource: TaskErrorSource.USER,
  });

const isForbiddenError = (error: unknown): error is Boom.Boom =>
  Boom.isBoom(error) && error.output.statusCode === 403;

/**
 * Throws a non-retryable authorization error when the execution's credential cannot run a
 * restricted stored connector. Other errors propagate unchanged.
 */
const ensureAllowedToUseConnector = async ({
  actionId,
  actionName,
  actionTypeId,
  authorization,
  ols,
  readConnectorAcls,
  spaceId,
}: {
  actionId: string;
  actionName?: string;
  actionTypeId: string;
  authorization: ActionsAuthorization;
  ols?: CoreScopedOlsService;
  readConnectorAcls: ConnectorAclReader;
  spaceId: string;
}): Promise<void> => {
  if (!ols) {
    return;
  }

  const acls = await readConnectorAcls({ spaceId, ids: [actionId] });
  // A connector without a document is handled as not found, the same as a hidden connector.
  if (!acls.has(actionId)) {
    throw toConnectorAccessError(actionId, `Connector [${actionId}] not found`);
  }

  const acl = acls.get(actionId);
  if (generalAccessPermits(CONNECTOR_ACCESS_POLICY, acl, 'execute')) {
    return;
  }

  // A grant must not give more than the credential's feature privileges.
  try {
    await authorization.ensureAuthorized({ operation: 'execute', actionTypeId });
  } catch (error) {
    if (isForbiddenError(error)) {
      throw toConnectorAccessError(actionId, error.message);
    }
    throw error;
  }

  const decisions = await ols.authorizeObjectAccess({
    type: ACTION_SAVED_OBJECT_TYPE,
    spaceId,
    operation: 'execute',
    objects: [{ id: actionId, name: actionName, acl }],
  });
  if (decisions.get(actionId)?.status !== 'allowed') {
    throw toConnectorAccessError(
      actionId,
      `Unable to execute connector [${actionId}]: missing "execute" access`
    );
  }
};

const ensureAuthorizedToExecute = async ({
  actionId,
  actionTypeId,
  params,
  actionTypeRegistry,
  authorization,
  source,
}: EnsureAuthorizedToExecuteOpts) => {
  try {
    if (
      actionTypeRegistry.isSystemActionType(actionTypeId) ||
      actionTypeRegistry.hasSubFeature(actionTypeId)
    ) {
      const additionalPrivileges = actionTypeRegistry.getActionKibanaPrivileges(
        actionTypeId,
        params,
        source
      );

      await authorization.ensureAuthorized({
        operation: 'execute',
        additionalPrivileges,
        actionTypeId,
      });
    }
  } catch (error) {
    throw new ActionExecutionError(error.message, ActionExecutionErrorReason.Authorization, {
      actionId,
      status: 'error',
      message: error.message,
      retry: false,
      errorSource: TaskErrorSource.USER,
    });
  }
};
