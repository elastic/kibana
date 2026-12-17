/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { platformCoreCasesTools, ToolType } from '@kbn/agent-builder-common';
import { getAgentFromRunContext } from '@kbn/agent-builder-server';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server/tools';
import {
  CHAT_ATTACHMENT_TYPE,
  MAX_ATTACHMENT_ID_LENGTH,
  MAX_BULK_CREATE_ATTACHMENTS,
} from '../../../common/constants';
import { toLegacyCaseResponse } from '../../common/attachments';
import { addCommentStepCommonDefinition } from '../../../common/workflows/steps/add_comment';
import { addAlertsStepCommonDefinition } from '../../../common/workflows/steps/add_alerts';
import { addEventsStepCommonDefinition } from '../../../common/workflows/steps/add_events';
import { deleteAttachmentsStepCommonDefinition } from '../../../common/workflows/steps/delete_attachments';
import { addCommentStepDefinition } from '../../workflows/steps/add_comment';
import { addAlertsStepDefinition } from '../../workflows/steps/add_alerts';
import { addEventsStepDefinition } from '../../workflows/steps/add_events';
import { addAttachmentsStepDefinition } from '../../workflows/steps/add_attachments';
import { deleteAttachmentsStepDefinition } from '../../workflows/steps/delete_attachments';
import type { UnifiedAttachmentTypeRegistry } from '../../attachment_framework/unified_attachment_registry';
import type { GetCasesClientFn } from '../../client/types';
import { getAgentActionSource, invokeStepHandler } from '../utils/invoke_step';
import {
  CASES_TOOL_TEXT_INSTRUCTION,
  CASES_SOLUTION_CONTEXT_INSTRUCTION,
} from '../utils/tool_instructions';
import { emitFromStepResult, injectAttachmentIds } from '../attachments/emit_attachments';

/**
 * The `type` values `add_attachments` accepts are whatever authorable
 * attachment types the registry holds — not just comments and alerts. Listing
 * them in the schema description stops the model from assuming the two example
 * shapes below are the only supported types.
 */
const describeAttachmentsField = (authorableTypeIds: string[]): string => {
  const lines = [
    'For add_attachments: generic bulk attachment payloads (NOT limited to comments and alerts).',
  ];
  if (authorableTypeIds.length > 0) {
    lines.push(
      `Supported \`type\` values: ${authorableTypeIds.join(
        ', '
      )} (plus any solution-registered types).`
    );
  }
  lines.push(
    'Each item is discriminated by `type`; never set `owner` (it is derived from the case). Common shapes:',
    '- comment: { type: "comment", data: { content: string } }',
    '- alert: { type: "stack.alert", attachmentId: "<alertId>", metadata: { index: string, rule?: { id: string, name?: string } } }',
    '- chat: { type: "chat", attachmentId: "<conversationId>", metadata?: { title?: string, agentId?: string, templateId?: string } }',
    '- saved object (e.g. dashboard, discoverSession, lens, map): { type, attachmentId: "<savedObjectId>", metadata: { title: string, soType: string } }'
  );
  return lines.join('\n');
};

const buildManageAttachmentsSchema = (authorableTypeIds: string[]) =>
  z.object({
    mode: z
      .enum([
        'add_comment',
        'add_alerts',
        'add_events',
        'add_attachments',
        'attach_chat',
        'delete_attachments',
      ])
      .describe(
        'Required fields per mode:\n' +
          '- add_comment: case_id, comment\n' +
          '- add_alerts: case_id, alerts ({alertId, index, rule?}[])\n' +
          '- add_events: case_id, events ({eventId, index}[])\n' +
          '- add_attachments: case_id, attachments (generic bulk; supports comments, alerts, chats, and saved-object types like dashboards — see the `attachments` field)\n' +
          '- attach_chat: case_id (+ optional conversation_id defaulting to current conversation, optional expansion_mode: "all" | "alerts_only" | "none" defaulting to "all")\n' +
          '- delete_attachments: case_id, ids (the `id` of each attachment from get_attachments, not its `attachmentId` or an alert/event id; deletion cannot be undone)'
      ),
    ...addCommentStepCommonDefinition.inputSchema.partial().shape,
    ...addAlertsStepCommonDefinition.inputSchema.partial().shape,
    ...addEventsStepCommonDefinition.inputSchema.partial().shape,
    ...deleteAttachmentsStepCommonDefinition.inputSchema.partial().shape,
    conversation_id: z
      .string()
      .max(MAX_ATTACHMENT_ID_LENGTH)
      .optional()
      .describe(
        'For attach_chat: Agent Builder conversation ID to attach. Defaults to the current conversation when omitted.'
      ),
    expansion_mode: z
      .enum(['all', 'alerts_only', 'none'])
      .optional()
      .describe(
        'For attach_chat: controls which conversation attachments are also attached — "all" (all supported attachments), "alerts_only" (only alerts plus the chat link — use when attaching to an existing case), or "none" (chat link only). Defaults to "all".'
      ),
    attachments: z
      .array(z.object({ type: z.string() }).loose())
      .min(1)
      .max(MAX_BULK_CREATE_ATTACHMENTS)
      .optional()
      .describe(describeAttachmentsField(authorableTypeIds)),
  });

// Static schema used only for typing; the tool builds a schema with the
// registry-derived type list at construction time (same shape, so the inferred
// type is identical).
const manageAttachmentsSchema = buildManageAttachmentsSchema([]);

/**
 * Authorable attachment type IDs registered so far — those exposing a
 * `workflowSchema`/`schema` `ZodObject` (mirrors `selectAuthorableAttachmentSchemas`).
 * Built-in types are registered before this tool, so the list covers them.
 */
const getAuthorableTypeIds = (registry: UnifiedAttachmentTypeRegistry): string[] =>
  registry
    .list()
    .filter(({ workflowSchema, schema }) => (workflowSchema ?? schema) instanceof z.ZodObject)
    .map(({ id }) => id)
    .sort();

export const manageAttachmentsTool = (
  getCasesClientFn: GetCasesClientFn,
  unifiedAttachmentTypeRegistry: UnifiedAttachmentTypeRegistry,
  isCasesAttachmentsEnabled: boolean
): BuiltinToolDefinition<typeof manageAttachmentsSchema> => {
  const addCommentStepDef = addCommentStepDefinition(getCasesClientFn);
  const addAlertsStepDef = addAlertsStepDefinition(getCasesClientFn);
  const addEventsStepDef = addEventsStepDefinition(getCasesClientFn);
  const deleteAttachmentsStepDef = deleteAttachmentsStepDefinition(getCasesClientFn);

  // Built lazily on first use: the discriminated union must snapshot the
  // registry after solution plugins have registered their attachment types
  // (post-start), which is guaranteed by the time a handler runs.
  let addAttachmentsStepDef: ReturnType<typeof addAttachmentsStepDefinition>;
  const getAddAttachmentsStepDef = () => {
    if (addAttachmentsStepDef === undefined) {
      addAttachmentsStepDef = addAttachmentsStepDefinition(
        unifiedAttachmentTypeRegistry,
        getCasesClientFn
      );
    }
    return addAttachmentsStepDef;
  };

  const schema = buildManageAttachmentsSchema(
    getAuthorableTypeIds(unifiedAttachmentTypeRegistry)
  ) as typeof manageAttachmentsSchema;

  return {
    id: platformCoreCasesTools.manageAttachments,
    type: ToolType.builtin,
    description: `Add or delete case attachments. Modes: \`add_comment\` (user comment), \`add_alerts\` (link SIEM/detection alerts), \`add_events\` (link log/event docs), \`add_attachments\` (generic bulk — comments, alerts, chats, and saved-object attachments like dashboards, lens, maps), \`attach_chat\` (link the current or specified Agent Builder conversation to a case with optional \`expansion_mode\`: \`all\`, \`alerts_only\`, or \`none\`), \`delete_attachments\` (permanently remove attachments by id). See \`mode\` field for required inputs.\n\n${CASES_SOLUTION_CONTEXT_INSTRUCTION}${CASES_TOOL_TEXT_INSTRUCTION}`,
    annotations: {
      title: 'Manage Case Attachments',
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
    schema,
    tags: ['cases'],
    excludeFromMcp: true,
    handler: async (args, toolContext) => {
      const {
        mode,
        case_id,
        attachments,
        ids,
        include_related,
        conversation_id,
        expansion_mode,
        ...rest
      } = args;

      if (mode === 'delete_attachments') {
        // Deletion returns ids only, so there is no case to emit as an attachment.
        const input = deleteAttachmentsStepCommonDefinition.inputSchema.parse({
          case_id,
          ids,
          include_related,
        });
        return invokeStepHandler(deleteAttachmentsStepDef, input, toolContext);
      }

      const runStep = async () => {
        switch (mode) {
          case 'add_comment':
            return invokeStepHandler(addCommentStepDef, { case_id, ...rest }, toolContext);
          case 'add_alerts':
            return invokeStepHandler(addAlertsStepDef, { case_id, ...rest }, toolContext);
          case 'add_events':
            return invokeStepHandler(addEventsStepDef, { case_id, ...rest }, toolContext);
          case 'add_attachments': {
            if (!isCasesAttachmentsEnabled) {
              throw new Error(
                'Adding attachments is disabled. Enable `xpack.cases.attachments` to use `add_attachments`.'
              );
            }
            const stepDef = getAddAttachmentsStepDef();
            if (!stepDef) {
              throw new Error('No authorable attachment types are registered.');
            }
            return invokeStepHandler(stepDef, { case_id, attachments }, toolContext);
          }
          case 'attach_chat': {
            if (!isCasesAttachmentsEnabled) {
              throw new Error(
                'Adding attachments is disabled. Enable `xpack.cases.attachments` to use `attach_chat`.'
              );
            }
            if (!case_id) {
              throw new Error('`case_id` is required for `attach_chat`.');
            }
            const agentEntry =
              toolContext.runContext != null
                ? getAgentFromRunContext(toolContext.runContext)
                : undefined;
            const targetConversationId = conversation_id ?? agentEntry?.conversationId;
            if (!targetConversationId) {
              throw new Error('No active conversation found to attach; provide `conversation_id`.');
            }
            const casesClient = await getCasesClientFn(toolContext.request, {
              actionSource: getAgentActionSource(toolContext),
            });
            const existingCase = await casesClient.cases.get({
              id: case_id,
              includeComments: false,
            });
            const updatedCase = await casesClient.attachments.bulkCreateAndGetCase({
              caseId: case_id,
              attachments: [
                {
                  type: CHAT_ATTACHMENT_TYPE,
                  owner: existingCase.owner,
                  attachmentId: targetConversationId,
                },
              ],
              chatExpansionMode: expansion_mode ?? 'all',
              // The live attachments belong to the running conversation only.
              liveChatAttachments:
                targetConversationId === agentEntry?.conversationId
                  ? {
                      conversationId: targetConversationId,
                      attachments: toolContext.attachments.getAll(),
                    }
                  : undefined,
            });
            return {
              results: [
                {
                  type: 'other' as const,
                  data: { case: toLegacyCaseResponse(updatedCase) },
                },
              ],
            };
          }
          default: {
            const _exhaustive: never = mode;
            throw new Error(`Unknown manage_attachments mode: ${_exhaustive}`);
          }
        }
      };

      const result = await runStep();
      const attachmentIds = await emitFromStepResult(toolContext, result);
      return injectAttachmentIds(result, attachmentIds);
    },
  };
};
