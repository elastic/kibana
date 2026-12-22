/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActionTypeExecutorResult } from '@kbn/actions-plugin/common';
import {
  asNotificationExecutionSource,
  asWorkflowExecutionSource,
  WORKFLOWS_NOTIFICATION_REQUESTER_ID,
} from '@kbn/actions-plugin/server';
import type { ActionsClient } from '@kbn/actions-plugin/server';
import type { ConnectorWithExtraFindData } from '@kbn/actions-plugin/server/application/connector/types';
import { asServiceAccountIdentity } from '@kbn/workflows';
import type { EsWorkflowExecution } from '@kbn/workflows';

const stripLeadingDot = (type: string): string => type.replace(/^\./, '');

const isSameConnectorType = (a: string, b: string): boolean =>
  stripLeadingDot(a) === stripLeadingDot(b);

type WorkflowRun = Pick<
  EsWorkflowExecution,
  'id' | 'workflowId' | 'executedByUser' | 'effectiveIdentity'
>;

function getWorkflowConnectorExecutionSource(
  actionTypeId: string,
  actionId: string,
  { id, workflowId, executedByUser, effectiveIdentity }: WorkflowRun
) {
  if (actionTypeId === 'mcp') {
    return asWorkflowExecutionSource(
      { workflowId, executionId: id },
      {
        'co.elastic.kibana/username': executedByUser?.username,
        'co.elastic.kibana/user_profile_uid': executedByUser?.profileUid,
        'co.elastic.kibana/workflow_id': workflowId,
        'co.elastic.kibana/workflow_execution_id': id,
        'co.elastic.kibana/run_as': asServiceAccountIdentity(effectiveIdentity)?.id,
      }
    );
  }
  // Email keeps the notification source: the email connector only sends attachments from notifications.
  if (stripLeadingDot(actionTypeId) === 'email') {
    return asNotificationExecutionSource({
      requesterId: WORKFLOWS_NOTIFICATION_REQUESTER_ID,
      connectorId: actionId,
    });
  }

  // Without `meta`, so nothing is forwarded to the vendor. Marks the execution as coming from
  // Workflows, which reports `connector.origin: workflow` instead of `none`.
  return asWorkflowExecutionSource({ workflowId, executionId: id });
}

interface ResolvedConnector {
  id: string;
  actionTypeId: string;
}

export class ConnectorExecutor {
  // The lifespan of this cache is one workflow execution, then it gets destroyed
  // the probability of connectors change is pretty low in this span so it should be acceptable
  private allConnectorsCache: Map<string, ConnectorWithExtraFindData> | undefined;

  constructor(
    private actionsClient: ActionsClient,
    private workflowRun: WorkflowRun
  ) {}

  // Execute a regular connector with a saved object. It will resolve the connector ID from saved objects.
  public async execute(params: {
    connectorType: string;
    connectorNameOrId: string;
    input: Record<string, unknown>;
    abortController: AbortController;
  }): Promise<ActionTypeExecutorResult<unknown>> {
    const { connectorType, connectorNameOrId, input, abortController } = params;
    if (!connectorType) {
      throw new Error('Connector type is required');
    }

    const { id: actionId, actionTypeId } = await this.resolveConnector(
      connectorNameOrId,
      connectorType
    );
    if (!isSameConnectorType(actionTypeId, connectorType)) {
      throw new Error(
        `Connector ${connectorNameOrId} has type "${actionTypeId}", but the step expects type "${connectorType}"`
      );
    }

    return this.runConnector({ actionTypeId: connectorType, actionId, input, abortController });
  }

  // Execute a system connector. It will use the provided connector ID directly.
  public async executeSystemConnector(params: {
    connectorType: string;
    input: Record<string, unknown>;
    abortController: AbortController;
  }): Promise<ActionTypeExecutorResult<unknown>> {
    const { connectorType, input, abortController } = params;
    if (!connectorType) {
      throw new Error('Connector type is required');
    }
    // The InMemoryConnector with prefixed "system-connector-" is created by the actions framework
    const actionId = `system-connector-${connectorType}`;

    return this.runConnector({ actionTypeId: connectorType, actionId, input, abortController });
  }

  // Execute a connector. It listens for the abort signal and rejects the promise if it is triggered.
  private async runConnector(params: {
    actionTypeId: string;
    actionId: string;
    input: Record<string, unknown>;
    abortController: AbortController;
  }): Promise<ActionTypeExecutorResult<unknown>> {
    const { actionTypeId, actionId, input, abortController } = params;
    const source = getWorkflowConnectorExecutionSource(actionTypeId, actionId, this.workflowRun);

    const executeActionPromise = this.actionsClient.execute({
      actionId,
      params: input,
      ...(source ? { source } : {}),
      signal: abortController.signal,
    });

    const abortPromise = new Promise<ActionTypeExecutorResult<unknown>>((_resolve, reject) => {
      abortController.signal.addEventListener(
        'abort',
        () => reject(this.createAbortError(actionTypeId, actionId)),
        { once: true }
      );
    });

    // If the abort signal is triggered, the abortPromise will reject first
    // Otherwise, the executeActionPromise will resolve first
    // This ensures that we handle cancellation properly.
    // In the future, if all connectors support cancellation, we can remove this logic.
    return Promise.race([abortPromise, executeActionPromise]);
  }

  private createAbortError(actionTypeId: string, actionId: string): Error {
    return new Error(`Action type "${actionTypeId}" with ID "${actionId}" execution was aborted`);
  }

  private async resolveConnector(
    connectorNameOrId: string,
    connectorType: string
  ): Promise<ResolvedConnector> {
    if (this.allConnectorsCache) {
      const connector = this.allConnectorsCache.get(connectorNameOrId);
      if (connector) {
        return { id: connector.id, actionTypeId: connector.actionTypeId };
      }
    }

    // Prefer direct ID lookup: try to fetch by ID first, which is unambiguous
    try {
      const connector = await this.actionsClient.get({ id: connectorNameOrId });
      return { id: connector.id, actionTypeId: connector.actionTypeId };
    } catch {
      // Not found by ID -- fall through to name-based lookup
    }

    if (!this.allConnectorsCache) {
      const allConnectors = await this.actionsClient.getAll();
      this.allConnectorsCache = new Map(
        allConnectors.map((connector) => [connector.id, connector])
      );
    }
    const connectors = Array.from(this.allConnectorsCache.values()).filter(
      (c: ConnectorWithExtraFindData) => c.name === connectorNameOrId
    );

    if (connectors.length === 0) {
      throw new Error(`Connector ${connectorNameOrId} not found`);
    }
    // Names are not unique. Prefer a connector of the step's type, else use the first one.
    const connector =
      connectors.find((c) => isSameConnectorType(c.actionTypeId, connectorType)) ?? connectors[0];

    return { id: connector.id, actionTypeId: connector.actionTypeId };
  }
}
