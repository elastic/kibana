/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import type { Logger } from '@kbn/logging';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import { getInputsFromDefinition } from '@kbn/workflows/spec/lib/field_conversion';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';
import { platformCoreTools, ToolType } from '@kbn/agent-builder-common';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import { cleanPrompt } from '@kbn/agent-builder-genai-utils/prompts';
import { errorResult, otherResult } from '@kbn/agent-builder-genai-utils/tools/utils/results';
import {
  hasWorkflowReadManagedPrivilege,
  hasWorkflowReadPrivilege,
} from '@kbn/agent-builder-tools-base/workflows';

const DEFAULT_SIZE = 20;

const findWorkflowsSchema = lazySchema(() =>
  z.object({
    query: z
      .string()
      .max(256)
      .optional()
      .describe(
        'Free text matched against workflow name and description. Omit to list all workflows.'
      ),
    tags: z
      .array(z.string().max(256))
      .max(20)
      .optional()
      .describe('Only return workflows that have at least one of these tags.'),
    enabled: z
      .boolean()
      .optional()
      .describe(
        'Only return enabled (true) or disabled (false) workflows. Omit for both. Only enabled workflows can run.'
      ),
    includeManaged: z
      .boolean()
      .optional()
      .describe(
        "Also return managed workflows, which Elastic installs and maintains. Defaults to false. Set to true only when the user explicitly asks for built-in, system, or Elastic-managed workflows. Do not set it to widen a search that returned no results: the user's own workflows are never managed."
      ),
    size: z
      .number()
      .int()
      .min(1)
      .max(50)
      .optional()
      .describe(`Maximum number of workflows to return. Defaults to ${DEFAULT_SIZE}, maximum 50.`),
    page: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .describe('Page number for pagination, starting at 1. Defaults to 1.'),
  })
);

export const findWorkflowsTool = ({
  workflowsManagement,
  getSecurity,
  logger,
}: {
  workflowsManagement: WorkflowsServerPluginSetup;
  getSecurity: () => SecurityPluginStart | undefined;
  logger: Logger;
}): BuiltinToolDefinition<typeof findWorkflowsSchema> => {
  const { management: workflowApi } = workflowsManagement;

  return {
    id: platformCoreTools.findWorkflows,
    type: ToolType.builtin,
    description:
      cleanPrompt(`Find saved workflows in the current space by name or description, with optional tag and enabled filters.

    Use this tool when the user refers to an existing workflow (or automation) by name or topic,
    asks which workflows exist, or wants to run a workflow but did not give its ID.
    Results reflect the current state of the workflows, including workflows created a moment ago.
    Each result has the workflow \`id\`; pass it as \`workflowId\` to ${platformCoreTools.executeWorkflow}
    to run the workflow. \`inputs\` is the JSON Schema of the inputs the workflow accepts.
    \`managed: true\` marks a workflow that Elastic installs and maintains, not one the user created.
    When more than one workflow matches, show the candidates and ask the user which one to use.
    When no workflow matches, try at most one broader query, then tell the user nothing matched.
    `),
    schema: findWorkflowsSchema,
    // Hides the tool when Workflows is unavailable for this deployment, as execute_workflow does.
    availability: {
      cacheMode: 'global',
      handler: async () =>
        workflowApi.isWorkflowsAvailable
          ? { status: 'available' }
          : { status: 'unavailable', reason: 'Workflows is not available.' },
    },
    annotations: {
      title: 'Find Workflows',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    handler: async ({ query, tags, enabled, includeManaged, size, page }, { spaceId, request }) => {
      try {
        const security = getSecurity();
        const canRead = await hasWorkflowReadPrivilege({ security, request, spaceId });
        if (!canRead) {
          return {
            results: [
              errorResult(
                'Unauthorized to read workflows. The workflowsManagement read privilege is required.'
              ),
            ],
          };
        }

        if (
          includeManaged === true &&
          !(await hasWorkflowReadManagedPrivilege({ security, request, spaceId }))
        ) {
          return {
            results: [
              errorResult(
                'Unauthorized to read managed workflows. Retry without includeManaged to find your own workflows.'
              ),
            ],
          };
        }

        const result = await workflowApi.getWorkflows(
          {
            query: query?.trim() || undefined,
            tags,
            enabled: enabled === undefined ? undefined : [enabled],
            managedFilter: includeManaged === true ? 'all' : 'unmanaged',
            size: size ?? DEFAULT_SIZE,
            page: page ?? 1,
          },
          spaceId,
          { request }
        );

        const workflows = result.results.map((workflow) => ({
          id: workflow.id,
          name: workflow.name,
          description: workflow.description,
          enabled: workflow.enabled,
          valid: workflow.valid,
          managed: workflow.managed ?? false,
          tags: workflow.tags ?? [],
          triggers: (workflow.definition?.triggers ?? []).map((trigger) => trigger.type),
          inputs: getInputsFromDefinition(workflow.definition),
        }));

        return {
          results: [
            otherResult({
              workflows,
              total: result.total,
              page: result.page,
              size: result.size,
            }),
          ],
        };
      } catch (e) {
        // The raw error can name internal indices, so it stays in the server log.
        logger.error(`find_workflows failed: ${e instanceof Error ? e.message : String(e)}`);
        return {
          results: [errorResult('Failed to find workflows. Try again later.')],
        };
      }
    },
    tags: ['workflows'],
  };
};
