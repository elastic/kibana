/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { ToolType } from '@kbn/agent-builder-common';
import { ToolResultType, isOtherResult } from '@kbn/agent-builder-common/tools/tool_result';
import { getToolResultId, createErrorResult } from '@kbn/agent-builder-server';
import type { BuiltinSkillBoundedTool } from '@kbn/agent-builder-server/skills';
import { AgentBuilderConnectorFeatureId } from '@kbn/actions-plugin/common';
import type { ActionType } from '@kbn/actions-plugin/common';
import { getConnectorSpec } from '@kbn/connector-specs';
import type { PluginStartContract as ActionsPluginStart } from '@kbn/actions-plugin/server';
import {
  getConnectorTypeDisplayName,
  isConnectorTypeAvailable,
  isChatCallableConnectorType,
} from './utils';

interface ListedConnectorAction {
  name: string;
  description: string;
}

interface ListedConnectorType {
  connector_type: string;
  name: string;
  description: string;
  minimum_license: string;
  technical_preview: boolean;
  auth_methods: string[];
  tool_actions?: ListedConnectorAction[];
  available_in_chat: boolean;
}

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

const projectConnectorType = (
  actionType: ActionType,
  includeToolActions: boolean
): ListedConnectorType => {
  const spec = getConnectorSpec(actionType.id);

  const authMethods = (spec?.auth?.types ?? []).map((authType) =>
    typeof authType === 'string' ? authType : authType.type
  );

  const toolActions =
    includeToolActions && spec
      ? Object.entries(spec.actions)
          .filter(([, action]) => action.isTool)
          .map(([actionName, action]) => ({
            name: actionName,
            description: action.description ?? actionName,
          }))
      : [];

  return {
    connector_type: actionType.id,
    name: getConnectorTypeDisplayName(actionType),
    description: spec?.metadata.description ?? actionType.description ?? '',
    minimum_license: actionType.minimumLicenseRequired,
    technical_preview: actionType.isExperimental ?? spec?.metadata.isTechnicalPreview ?? false,
    auth_methods: authMethods,
    ...(includeToolActions ? { tool_actions: toolActions } : {}),
    available_in_chat: isChatCallableConnectorType(actionType.id),
  };
};

const listConnectorTypesSchema = lazySchema(() =>
  z.object({
    limit: z
      .number()
      .int()
      .min(1)
      .max(MAX_LIMIT)
      .optional()
      .describe(
        `Maximum number of connector types to return per page. Defaults to ${DEFAULT_LIMIT}.`
      ),
    offset: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe('Number of connector types to skip. Use `next_offset` from the previous page.'),
    include_tool_actions: z
      .boolean()
      .optional()
      .describe(
        "Include each connector type's `tool_actions` (sub-actions). Omitted by default to keep the response small; request only when needed."
      ),
  })
);

export type ListConnectorTypesInput = z.infer<typeof listConnectorTypesSchema>;

/**
 * Inline tool that enumerates the connector types the agent can create from chat.
 *
 * Lists Agent Builder connector types from the Actions registry (same source as
 * the Connectors UI), enriched from `@kbn/connector-specs` when a spec exists.
 * Filtered by {@link isConnectorTypeAvailable}. Call before `propose_connector`.
 *
 * Types without a spec (and that aren't MCP) are still listed — they may be
 * useful in a Workflow — but flagged via {@link isChatCallableConnectorType}
 * as `available_in_chat: false` since the agent has no way to call them.
 */
export const createListConnectorTypesTool = ({
  getActionsStart,
}: {
  getActionsStart: () => Promise<ActionsPluginStart>;
}): BuiltinSkillBoundedTool<typeof listConnectorTypesSchema> => ({
  id: 'list_connector_types',
  type: ToolType.builtin,
  description:
    'List the connector types that can be created from chat, returning each type id, display name, description, required license, supported auth methods and `available_in_chat`. Results are paged: use `limit` and `offset`, and keep calling with `next_offset` until it is null to see the complete list. Sub-actions (`tool_actions`) are only included when `include_tool_actions` is true. Call this BEFORE `propose_connector` so the draft references a connector type id that actually exists. Pick the `connector_type` value verbatim from the result — never invent one. When `available_in_chat` is false, the connector type can still be set up, but the agent has no way to call it from chat afterwards (it can be used from a Workflow instead) — tell the user this before proposing it.',
  schema: listConnectorTypesSchema,
  confirmation: { askUser: 'never' },
  handler: async ({
    limit = DEFAULT_LIMIT,
    offset = 0,
    include_tool_actions: includeToolActions,
  }) => {
    try {
      const actionsStart = await getActionsStart();
      const allTypes = actionsStart
        .listTypes(AgentBuilderConnectorFeatureId)
        .filter((t) => isConnectorTypeAvailable(t))
        .map((t) => projectConnectorType(t, includeToolActions ?? false))
        .sort((a, b) => a.name.localeCompare(b.name));
      const total = allTypes.length;
      const connectorTypes = allTypes.slice(offset, offset + limit);
      const nextOffset = offset + limit < total ? offset + limit : null;

      return {
        results: [
          {
            tool_result_id: getToolResultId(),
            type: ToolResultType.other,
            data: {
              connector_types: connectorTypes,
              total,
              offset,
              limit,
              next_offset: nextOffset,
            },
          },
        ],
      };
    } catch (error) {
      return {
        results: [
          createErrorResult({
            message: `Failed to list connector types: ${(error as Error).message}`,
          }),
        ],
      };
    }
  },
  summarizeToolReturn: (toolReturn) => {
    if (toolReturn.results.length === 0) return undefined;
    const result = toolReturn.results[0];
    if (!isOtherResult(result)) return undefined;
    const data = result.data as { total?: number; connector_types?: unknown[] };
    const total = data.total ?? 0;
    const returned = data.connector_types?.length ?? 0;
    return [
      {
        ...result,
        data: {
          summary: `Listed ${returned} of ${total} connector types available for setup.`,
          total,
        },
      },
    ];
  },
});
