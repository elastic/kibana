/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { i18n } from '@kbn/i18n';
import {
  AgentExecutionMode,
  API_STATE_CHANGED_UI_EVENT,
  isApiAutoApproved,
  ToolType,
} from '@kbn/agent-builder-common';
import type { ApiStateChangedEventData, ApiTarget } from '@kbn/agent-builder-common';
import { internalTools } from '@kbn/agent-builder-common/tools';
import type { InternalBuiltinToolDefinition } from '@kbn/agent-builder-server';
import { createErrorResult, createNonInteractiveDeclinedResult } from '@kbn/agent-builder-server';
import { ConfirmationStatus } from '@kbn/agent-builder-common/agents/prompts';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type { HttpSelfService } from '@kbn/core-http-server';
import { capitalize } from 'lodash';
import { dispatchApiRequest, getFailureDetails, prepareApiRequest, targetSchema } from '../../api';
import { createApiIdentifierSchema } from './api_identifier';
import { apiFailureToErrorResult } from './errors';

export type ApiExecuteApproval = 'pre_approved' | 'user_confirmed';

export interface ApiExecuteResultData {
  target: ApiTarget;
  api: string;
  method: string;
  path: string;
  response: unknown;
  approval?: ApiExecuteApproval;
}

const createExecuteSchema = (discoveryEnabled: boolean) =>
  z.object({
    target: targetSchema,
    api: createApiIdentifierSchema(discoveryEnabled),
    params: z
      .record(z.string(), z.unknown())
      .optional()
      .describe(
        `Flat map of parameter values. Keys must match the field names from the ${internalTools.describeApi} ` +
          'schema. Supply every parameter here regardless of where it belongs in the request: the ' +
          'routing into the URL path, query string, and request body is handled automatically.'
      ),
  });

export const createExecuteApiTool = ({
  selfClient,
  discoveryEnabled,
}: {
  selfClient: HttpSelfService;
  discoveryEnabled: boolean;
}): InternalBuiltinToolDefinition<ReturnType<typeof createExecuteSchema>> => {
  const identifierGuidance = discoveryEnabled
    ? `- Use \`${internalTools.discoverApis}\` to find the \`api\` identifier, then
  \`${internalTools.describeApi}\` to see the \`params\` it accepts.`
    : `- Do not call this tool unless a skill or the user explicitly names the operation to call, and
  use the \`api\` identifier that instruction gives you. Never guess or recall an identifier, even
  one you are confident exists.
- Call \`${internalTools.describeApi}\` first to confirm the identifier exists and to see the
  \`params\` it accepts, rather than guessing params here.`;

  return {
    id: internalTools.executeApi,
    type: ToolType.builtin,
    description: `Execute an HTTP API call on behalf of the current user${
      discoveryEnabled ? '' : ', for an operation that a skill or the user explicitly named'
    }.

${identifierGuidance}
- Responses are not summarized, and many of these APIs return very large payloads. Prefer params
  that narrow the response (a filter, a \`size\`/\`per_page\` limit, a \`page\`/\`from\` offset, or an
  explicit field selection) over fetching everything, because an oversized result is truncated
  before you see it.

The response is the raw API response body.`,
    schema: createExecuteSchema(discoveryEnabled),
    handler: async (
      { target, api, params = {} },
      {
        esClient,
        request,
        spaceId,
        logger,
        prompts,
        callContext,
        executionMode,
        interactivity,
        events,
      }
    ) => {
      const preparedApiRequest = await prepareApiRequest({ target, api, params, spaceId });
      if (preparedApiRequest.status !== 'prepared') {
        return {
          results: [
            apiFailureToErrorResult(preparedApiRequest, {
              toolId: internalTools.executeApi,
              target,
              api,
              logger,
              discoveryEnabled,
            }),
          ],
        };
      }

      const { request: apiRequest, destructive, readOnly } = preparedApiRequest;
      const { method, path } = apiRequest;

      const requiresConfirmation = !readOnly;
      const preApproved = requiresConfirmation && isApiAutoApproved({ interactivity, target, api });
      let approval: ApiExecuteApproval | undefined = preApproved ? 'pre_approved' : undefined;

      if (requiresConfirmation && !preApproved) {
        if (executionMode === AgentExecutionMode.standalone || !interactivity.enabled) {
          return {
            results: [
              createNonInteractiveDeclinedResult(
                `API "${api}" is a write API and needs the user to confirm it, which is not possible ` +
                  `in a non-interactive execution. Use a read-only API, or tell the user to run this from a conversation. ` +
                  `The caller that started this execution can also pre-approve "${api}" on the ${target} target for the whole run, ` +
                  `or it can be added to the agent's auto-approved APIs so that it is pre-approved for every run of this agent.`,
                { target, api, method, path }
              ),
            ],
          };
        }

        const promptId = `${internalTools.executeApi}.${callContext.toolCallId}`;
        const { status } = prompts.checkConfirmationStatus(promptId);

        if (status === ConfirmationStatus.rejected) {
          return {
            results: [
              createErrorResult({
                message: `The user declined the call to "${api}". Do not retry it.`,
                metadata: { target, api, method, path },
              }),
            ],
          };
        }

        if (status === ConfirmationStatus.unprompted) {
          const message = destructive
            ? i18n.translate('xpack.agentBuilder.tools.apiExecute.confirmation.message', {
                defaultMessage:
                  'The agent wants to call `{method} {path}` on {target}. This operation can modify or delete existing data.',
                values: { method, path, target: capitalize(target) },
              })
            : i18n.translate('xpack.agentBuilder.tools.apiExecute.confirmation.writeMessage', {
                defaultMessage:
                  'The agent wants to call `{method} {path}` on {target}. This operation can create or modify data.',
                values: { method, path, target: capitalize(target) },
              });

          return prompts.askForConfirmation({
            id: promptId,
            title: i18n.translate('xpack.agentBuilder.tools.apiExecute.confirmation.title', {
              defaultMessage: 'Allow `{toolName}` to run?',
              values: { toolName: internalTools.executeApi },
            }),
            message,
            color: destructive ? 'danger' : 'warning',
            confirm_text: i18n.translate(
              'xpack.agentBuilder.tools.apiExecute.confirmation.confirmText',
              { defaultMessage: 'Approve' }
            ),
            cancel_text: i18n.translate(
              'xpack.agentBuilder.tools.apiExecute.confirmation.cancelText',
              { defaultMessage: 'Deny' }
            ),
          });
        }

        approval = 'user_confirmed';
      }

      logger.debug(
        `${internalTools.executeApi}: ${method} ${path} (target=${target}, api=${api}` +
          `${approval ? `, approval=${approval}` : ''})`
      );

      try {
        const response = await dispatchApiRequest({
          target,
          apiRequest,
          esClient,
          selfClient,
          request,
        });

        if (!readOnly && executionMode !== AgentExecutionMode.standalone) {
          events.sendUiEvent<typeof API_STATE_CHANGED_UI_EVENT, ApiStateChangedEventData>(
            API_STATE_CHANGED_UI_EVENT,
            { target, api, method, path }
          );
        }

        const data: ApiExecuteResultData = {
          target,
          api,
          method,
          path,
          response,
          ...(approval ? { approval } : {}),
        };

        return {
          results: [
            {
              type: ToolResultType.other,
              data,
            },
          ],
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        logger.warn(
          `${internalTools.executeApi}: request failed for "${api}" (target=${target}): ${message}`
        );
        return {
          results: [
            createErrorResult({
              message: `API request failed: ${message}`,
              metadata: {
                target,
                api,
                method,
                path,
                ...(approval ? { approval } : {}),
                ...getFailureDetails(err),
              },
            }),
          ],
        };
      }
    },
    tags: [],
  };
};
