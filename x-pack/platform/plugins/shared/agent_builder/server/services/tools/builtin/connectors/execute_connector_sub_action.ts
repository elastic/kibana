/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { asAgentBuilderExecutionSource } from '@kbn/actions-plugin/server';
import { platformCoreTools, ToolType } from '@kbn/agent-builder-common';
import { AuthorizationStatus, isAuthorizationMethod } from '@kbn/agent-builder-common/agents';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import {
  createConnectorSpecProvider,
  getToolResultId,
  createErrorResult,
  resolveAllowedConnectorIds,
} from '@kbn/agent-builder-server';
import { isSelectedActionEnabled, type SelectedActions } from '@kbn/connector-specs';
import type { ConnectorToolsOptions } from './types';

const connectorIdValidationMessage =
  'connectorId must be at the root of the arguments (copy the value labeled Connector ID from the connector attachment). ' +
  'Do not send only sub-action fields at the root; include connectorId and subAction together.';

const subActionValidationMessage =
  'subAction must be at the root — use the exact name from the connector attachment (for example searchMessages). ' +
  'It is not inferred from params or other fields.';

export const executeConnectorSubActionArgsSchema = z
  .object({
    connectorId: z
      .string()
      .min(1, connectorIdValidationMessage)
      .describe(
        'Connector instance ID at the **root** of the arguments object (not inside params). ' +
          'Must match the Connector ID line on the connector attachment.'
      ),
    subAction: z
      .string()
      .min(1, subActionValidationMessage)
      .describe(
        'Exact sub-action name at the **root** (must match a name listed under Available sub-actions on the attachment). ' +
          'Do not guess or infer from params.'
      ),
    params: z
      .record(z.string(), z.any())
      .optional()
      .describe(
        'Parameters for the chosen sub-action only — include each field the sub-action expects. ' +
          'Do not put those fields next to connectorId at the root; they belong in params.'
      ),
  })
  .strict();

const invalidRequestHint =
  'Check the connector attachment for the correct sub-action names and required parameters.';

const getNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

// The connector's retry date (from the service's Retry-After or rate-limit reset) as the seconds
// left to wait.
const getRetryAfterSeconds = (retry: unknown): number | undefined =>
  retry instanceof Date && !Number.isNaN(retry.getTime())
    ? Math.max(0, Math.ceil((retry.getTime() - Date.now()) / 1000))
    : undefined;

const waitHint = (retryAfterSeconds: number) =>
  `Wait ${retryAfterSeconds} seconds before retrying this sub-action.`;

const getErrorHint = ({
  statusCode,
  retryAfterSeconds,
}: {
  statusCode?: number;
  retryAfterSeconds?: number;
}): string => {
  // A 403 with a retry delay is a rate limit (GitHub sends those), not a credentials problem.
  if (statusCode === 429 || (statusCode === 403 && retryAfterSeconds !== undefined)) {
    const retry =
      retryAfterSeconds !== undefined
        ? waitHint(retryAfterSeconds)
        : 'Retry at most once after a short wait.';
    return (
      `The service is rate limiting this connector. ${retry} ` +
      'Do not change the parameters or switch to other sub-actions; if it still fails, tell the user.'
    );
  }
  if (statusCode === 401 || statusCode === 403) {
    return (
      "The service rejected the connector's credentials or they lack the required permissions or scopes. " +
      "Do not retry or change the parameters; tell the user to check the connector's credentials."
    );
  }
  if (statusCode !== undefined && statusCode >= 500) {
    const retry =
      retryAfterSeconds !== undefined
        ? `${waitHint(retryAfterSeconds)} Retry at most once`
        : 'Retry at most once';
    return (
      `The service failed to handle the request. ${retry}; if it still fails, tell the user the service is unavailable. ` +
      'Do not change the parameters or switch to other sub-actions.'
    );
  }
  return invalidRequestHint;
};

/**
 * Creates the execute_connector_sub_action tool.
 *
 * This tool allows agents to execute any connector sub-action directly,
 * replacing the need for per-connector workflow tools.
 */
export const createExecuteConnectorSubActionTool = ({
  getActions,
}: ConnectorToolsOptions): BuiltinToolDefinition<typeof executeConnectorSubActionArgsSchema> => ({
  id: platformCoreTools.executeConnectorSubAction,
  type: ToolType.builtin,
  description:
    'Runs one sub-action on a saved connector. ' +
    'Arguments must look like: {"connectorId":"<id>","subAction":"<name>","params":{...}}. ' +
    'Keep connectorId and subAction at the root; put every argument for the sub-action inside params, not at the root. ' +
    'Use the connector attachment for the Connector ID, allowed sub-action names, and parameter definitions. ' +
    'Do not invent names or parameters. ' +
    'Connectors API: https://www.elastic.co/docs/api/doc/kibana/group/endpoint-connectors — ' +
    'Connectors reference: https://www.elastic.co/docs/reference/kibana/connectors-kibana',
  schema: executeConnectorSubActionArgsSchema,
  tags: ['connector', 'sub-action'],
  excludeFromMcp: true,
  annotations: {
    title: 'Execute Connector Sub-Action',
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: true,
  },
  handler: async ({ connectorId, subAction, params }, context) => {
    // Runtime-imposed scoping: the connector allow-list comes from the resolved agent
    // configuration (undefined only when there is no agent context at all).
    const allowedIds = resolveAllowedConnectorIds(context.agentConfiguration);
    if (allowedIds && !allowedIds.includes(connectorId)) {
      return {
        results: [
          createErrorResult({
            message: `Connector '${connectorId}' is not available to this agent because it is not assigned to it. Do not retry; tell the user the connector must be added to this agent's connectors.`,
            metadata: { connectorId, subAction },
          }),
        ],
      };
    }

    const actions = await getActions();
    const actionsClient = await actions.getActionsClientWithRequest(context.request);

    // Resolve the connector type from the connector ID
    let connectorType: string;
    let selectedActions: SelectedActions;
    let specVersion: string | undefined;
    try {
      const connector = await actionsClient.get({ id: connectorId });
      connectorType = connector.actionTypeId;
      selectedActions = connector.config?.selectedActions as SelectedActions;
      specVersion = connector.specVersion;
    } catch (error) {
      return {
        results: [
          createErrorResult({
            message: `Failed to resolve connector '${connectorId}': ${(error as Error).message}`,
            metadata: { connectorId, subAction },
          }),
        ],
      };
    }

    // Validate that we have a known connector spec. A connector pinned to a spec version is
    // checked against that version's actions; otherwise the default summary is used.
    const specProvider = createConnectorSpecProvider({ actionsStart: actions, actionsClient });
    let spec;
    try {
      spec = specVersion
        ? await specProvider.getSpecDetail(connectorType, { specVersion })
        : specProvider.getSpec(connectorType);
    } catch (error) {
      return {
        results: [
          createErrorResult({
            message: `Failed to resolve spec version '${specVersion}' for connector '${connectorId}': ${(error as Error).message}`,
            metadata: { connectorId, connectorType, subAction },
          }),
        ],
      };
    }
    if (!spec) {
      return {
        results: [
          createErrorResult({
            message:
              `No connector spec found for type '${connectorType}' (connector '${connectorId}'). ` +
              'This connector type does not support sub-action execution via this tool.',
            metadata: { connectorId, connectorType, subAction },
          }),
        ],
      };
    }

    // Reject workflow-only actions — isTool: false actions are not callable by agents.
    if (!spec.actions.some(({ name, isTool }) => name === subAction && isTool)) {
      return {
        results: [
          createErrorResult({
            message:
              `Sub-action '${subAction}' is not available as an agent tool for connector '${connectorId}'. ` +
              'It can only be called from a workflow.',
            metadata: { connectorId, connectorType, subAction },
          }),
        ],
      };
    }

    // Enforce instance allowlist / recommended-mode rules.
    if (!isSelectedActionEnabled(subAction, selectedActions)) {
      return {
        results: [
          createErrorResult({
            message:
              `Sub-action '${subAction}' is not enabled for connector '${connectorId}'. ` +
              'Read the connector attachment to find the allowed sub-action names.',
            metadata: { connectorId, connectorType, subAction },
          }),
        ],
      };
    }

    const resolveAuthorizationResult = ({
      authMethod,
      connectorName,
    }: {
      authMethod: unknown;
      connectorName?: string;
    }) => {
      if (!isAuthorizationMethod(authMethod)) {
        return undefined;
      }
      const promptId = `tools.${context.callContext.toolId}.authorization.${connectorId}`;
      const { status } = context.prompts.checkAuthorizationStatus(promptId);
      const resolvedConnectorName = connectorName ?? connectorId;

      if (status === AuthorizationStatus.unprompted) {
        return context.prompts.askForAuthorization({
          id: promptId,
          connector_id: connectorId,
          connector_name: resolvedConnectorName,
          connector_type: connectorType,
          auth_method: authMethod,
        });
      }

      if (status === AuthorizationStatus.declined) {
        return {
          results: [
            createErrorResult({
              message:
                `The user declined to authorize the '${resolvedConnectorName}' connector, so the '${subAction}' sub-action cannot run. ` +
                'Do not retry this sub-action and do not instruct the user to authorize the connector themselves. ' +
                'Briefly let the user know the request was not completed because authorization was declined.',
              metadata: { connectorId, connectorType, subAction, authorizationStatus: status },
            }),
          ],
        };
      }

      return undefined;
    };

    let executeResult;
    try {
      executeResult = await actionsClient.execute({
        actionId: connectorId,
        params: {
          subAction,
          subActionParams: params ?? {},
        },
        source: asAgentBuilderExecutionSource({ toolId: context.callContext.toolId }),
      });
    } catch (error) {
      return {
        results: [
          createErrorResult({
            message:
              `Failed to execute sub-action '${subAction}' on connector '${connectorId}': ${
                (error as Error).message
              }` +
              ' — Read the connector attachment to find valid sub-action names and their required parameters.',
            metadata: { connectorId, subAction },
          }),
        ],
      };
    }

    if (executeResult.status === 'error') {
      const { errorMeta } = executeResult;
      if (executeResult.errorName === 'ConnectorAuthorizationError') {
        const connectorName =
          typeof errorMeta?.connectorName === 'string' ? errorMeta.connectorName : undefined;
        const authResult = resolveAuthorizationResult({
          authMethod: errorMeta?.authMethod,
          connectorName,
        });
        if (authResult) {
          return authResult;
        }
      }
      const statusCode = getNumber(errorMeta?.statusCode);
      const retryAfterSeconds = getRetryAfterSeconds(executeResult.retry);
      return {
        results: [
          createErrorResult({
            message: `Connector sub-action '${subAction}' returned an error: ${
              executeResult.message ?? 'Unknown error'
            } — ${getErrorHint({ statusCode, retryAfterSeconds })}`,
            metadata: {
              connectorId,
              subAction,
              serviceMessage: executeResult.serviceMessage,
              ...(statusCode !== undefined ? { statusCode } : {}),
              ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
            },
          }),
        ],
      };
    }

    return {
      results: [
        {
          tool_result_id: getToolResultId(),
          type: ToolResultType.other,
          data: executeResult.data ?? { message: 'Sub-action executed successfully' },
        },
      ],
    };
  },
});
