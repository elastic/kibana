/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import type {
  RawAction,
  ActionTypeExecutorResult,
  ActionTypeExecutorRawResult,
} from '../../../../types';
import { getActionKibanaPrivileges } from '../../../../lib/get_action_kibana_privileges';
import { isPreconfigured } from '../../../../lib/is_preconfigured';
import { isSystemAction } from '../../../../lib/is_system_action';
import type { ConnectorExecuteParams } from './types';
import { ACTION_SAVED_OBJECT_TYPE } from '../../../../constants/saved_objects';
import type { ActionsClientContext } from '../../../../actions_client';
import { ConnectorAuditAction, connectorAuditEvent } from '../../../../lib/audit_events';

export async function execute(
  context: ActionsClientContext,
  connectorExecuteParams: ConnectorExecuteParams
): Promise<ActionTypeExecutorResult<unknown>> {
  const log = context.logger;
  const { actionId, params, source, relatedSavedObjects, signal } = connectorExecuteParams;
  let actionTypeId: string | undefined;

  try {
    if (isPreconfigured(context, actionId) || isSystemAction(context, actionId)) {
      const connector = context.inMemoryConnectors.find(
        (inMemoryConnector) => inMemoryConnector.id === actionId
      );

      actionTypeId = connector?.actionTypeId;
    } else {
      const { attributes } = await context.unsecuredSavedObjectsClient.get<RawAction>(
        ACTION_SAVED_OBJECT_TYPE,
        actionId
      );

      actionTypeId = attributes.actionTypeId;
    }
  } catch (err) {
    log.debug(`Failed to retrieve actionTypeId for action [${actionId}]`, err);
  }

  const additionalPrivileges = getActionKibanaPrivileges(
    context,
    actionTypeId,
    params,
    source?.type
  );
  const auditExecute = (specVersion?: string, error?: Error) => {
    context.auditLogger?.log(
      connectorAuditEvent({
        action: ConnectorAuditAction.EXECUTE,
        savedObject: { type: ACTION_SAVED_OBJECT_TYPE, id: actionId },
        specVersion,
        error,
      })
    );
  };

  let result: ActionTypeExecutorRawResult<unknown>;
  try {
    await context.authorization.ensureAuthorized({
      operation: 'execute',
      additionalPrivileges,
      actionTypeId,
    });

    result = await context.actionExecutor.execute({
      actionId,
      params,
      source,
      request: context.request,
      spaceId: context.spaceId,
      relatedSavedObjects,
      actionExecutionId: uuidv4(),
      connectorTokenClient: context.connectorTokenClient,
      signal,
    });
  } catch (error) {
    // Authorization and executor failures that throw. The spec version is not known here.
    auditExecute(undefined, error);
    throw error;
  }

  // The raw upstream `serviceMessage` is deliberately not copied into the audit log.
  const resultError =
    result.status === 'error'
      ? (result.error ??
        Object.assign(new Error(result.message ?? 'Connector execution failed'), {
          name: result.errorName ?? 'ConnectorExecutionError',
        }))
      : undefined;
  auditExecute(result.specVersion, resultError);

  return result;
}
