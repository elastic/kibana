/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { platformCoreCasesTools, ToolType } from '@kbn/agent-builder-common';
import { getAgentFromRunContext } from '@kbn/agent-builder-server';
import type { BuiltinToolDefinition, ToolHandlerContext } from '@kbn/agent-builder-server/tools';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-plugin/server';
import type { KibanaRequest } from '@kbn/core-http-server';
import {
  CHAT_ATTACHMENT_TYPE,
  MAX_ASSIGNEES_PER_CASE,
  MAX_ATTACHMENT_ID_LENGTH,
  MAX_TITLE_LENGTH,
} from '../../../common/constants';
import {
  extractConversationMetadata,
  formatConversationCaseDescription,
} from '../../attachment_framework/chat_attachment_translator_registry';
import { toLegacyCaseResponse } from '../../common/attachments';
import { createCaseStepCommonDefinition } from '../../../common/workflows/steps/create_case';
import { updateCaseStepCommonDefinition } from '../../../common/workflows/steps/update_case';
import { updateCasesStepCommonDefinition } from '../../../common/workflows/steps/update_cases';
import { deleteCasesStepCommonDefinition } from '../../../common/workflows/steps/delete_cases';
import { createCaseFromTemplateStepCommonDefinition } from '../../../common/workflows/steps/create_case_from_template';
import { assignCaseStepCommonDefinition } from '../../../common/workflows/steps/assign_case';
import { addTagsStepCommonDefinition } from '../../../common/workflows/steps/add_tags';
import { setCustomFieldStepCommonDefinition } from '../../../common/workflows/steps/set_custom_field';
import { setExtendedFieldsStepCommonDefinition } from '../../../common/workflows/steps/set_extended_fields';
import { createCaseStepDefinition } from '../../workflows/steps/create_case';
import { updateCaseStepDefinition } from '../../workflows/steps/update_case';
import { updateCasesStepDefinition } from '../../workflows/steps/update_cases';
import { deleteCasesStepDefinition } from '../../workflows/steps/delete_cases';
import { createCaseFromTemplateStepDefinition } from '../../workflows/steps/create_case_from_template';
import { assignCaseStepDefinition } from '../../workflows/steps/simple_steps';
import { unassignCaseStepDefinition } from '../../workflows/steps/unassign_case';
import { addTagsStepDefinition } from '../../workflows/steps/add_tags';
import { setCustomFieldStepDefinition } from '../../workflows/steps/set_custom_field';
import { setExtendedFieldsStepDefinition } from '../../workflows/steps/set_extended_fields';
import type { GetCasesClientFn } from '../../client/types';
import { getAgentActionSource, invokeStepHandler } from '../utils/invoke_step';
import {
  CASES_TOOL_TEXT_INSTRUCTION,
  CASES_SOLUTION_CONTEXT_INSTRUCTION,
} from '../utils/tool_instructions';
import { emitFromStepResult, injectAttachmentIds } from '../attachments/emit_attachments';

const BASE_MODES = [
  'create',
  'create_from_template',
  'update',
  'update_bulk',
  'delete',
  'assign',
  'unassign',
  'add_tags',
  'set_custom_field',
] as const;

const EXTENDED_FIELDS_MODE = 'set_extended_fields' as const;

const BASE_MODE_DESCRIPTION =
  'Required fields per mode:\n' +
  '- create: owner + title (or `from_current_conversation: true` to pre-fill title, description, assignees and attach the chat + all supported attachments from the current conversation) (+ optional connector_id, conversation_id)\n' +
  '- create_from_template: owner, case_template_id\n' +
  '- update: case_id, updates (version auto-resolved)\n' +
  '- update_bulk: cases (array of {case_id, updates, version?}) — use for ≥2 cases\n' +
  '- delete: case_ids\n' +
  '- assign: case_id, assignees (ADDS users)\n' +
  '- unassign: case_id, assignees (REMOVES users; null/[] removes all)\n' +
  '- add_tags: case_id, tags_to_add (APPENDS to existing tags)\n' +
  '- set_custom_field: case_id, owner, field_name, value';

const EXTENDED_FIELDS_MODE_DESCRIPTION =
  '- set_extended_fields: case_id, fields (map of `<name>_as_<type>` → value)';

const buildManageCasesSchema = (isTemplatesEnabled: boolean) => {
  const modes = isTemplatesEnabled ? ([...BASE_MODES, EXTENDED_FIELDS_MODE] as const) : BASE_MODES;

  const modeDescription = isTemplatesEnabled
    ? `${BASE_MODE_DESCRIPTION}\n${EXTENDED_FIELDS_MODE_DESCRIPTION}`
    : BASE_MODE_DESCRIPTION;

  return z.object({
    mode: z.enum(modes).describe(modeDescription),
    ...createCaseStepCommonDefinition.inputSchema.partial().shape,
    ...updateCaseStepCommonDefinition.inputSchema.partial().shape,
    ...updateCasesStepCommonDefinition.inputSchema.partial().shape,
    ...deleteCasesStepCommonDefinition.inputSchema.partial().shape,
    ...createCaseFromTemplateStepCommonDefinition.inputSchema.partial().shape,
    ...assignCaseStepCommonDefinition.inputSchema.partial().shape,
    ...setCustomFieldStepCommonDefinition.inputSchema.partial().shape,
    ...(isTemplatesEnabled
      ? setExtendedFieldsStepCommonDefinition.inputSchema.partial().shape
      : {}),
    // add_tags: only adds tags + case_id — both already covered; provide alias to avoid conflict with create's tags:
    tags_to_add: addTagsStepCommonDefinition.inputSchema.shape.tags
      .optional()
      .describe('Tags to ADD to the existing tag list. Required for add_tags mode.'),
    // Custom field not in any step schema:
    connector_id: z
      .string()
      .optional()
      .describe('External connector ID for the case. Optional for create mode.'),
    from_current_conversation: z
      .boolean()
      .optional()
      .describe(
        'For create mode: when true, pre-fills title, description (from summary/description), and assignees from the current Agent Builder conversation (e.g. an investigation) and attaches the chat link plus all supported attachments to the new case.'
      ),
    conversation_id: z
      .string()
      .max(MAX_ATTACHMENT_ID_LENGTH)
      .optional()
      .describe(
        'For create mode: optional conversation ID to transform into a new case (overrides the current conversation when provided).'
      ),
    // Override tags to clarify it replaces the full tag list (vs tags_to_add which appends):
    tags: createCaseStepCommonDefinition.inputSchema.shape.tags.describe(
      'Tags to set on the case. Used in create mode (replaces entire tag list).'
    ),
  });
};

type ManageCasesSchema = ReturnType<typeof buildManageCasesSchema>;

const resolveTargetConversationId = ({
  conversationId,
  fromCurrentConversation,
  toolContext,
}: {
  conversationId?: string;
  fromCurrentConversation?: boolean;
  toolContext: Parameters<BuiltinToolDefinition<ManageCasesSchema>['handler']>[1];
}): string | undefined => {
  if (!fromCurrentConversation && !conversationId) {
    return undefined;
  }

  const agentEntry =
    toolContext.runContext != null ? getAgentFromRunContext(toolContext.runContext) : undefined;
  const targetConversationId = conversationId ?? agentEntry?.conversationId;
  if (!targetConversationId) {
    throw new Error(
      'No active conversation found to create a case from; provide `conversation_id`.'
    );
  }
  return targetConversationId;
};

const prefillCaseInputFromConversation = async ({
  input,
  conversationId,
  request,
  getAgentBuilderStart,
}: {
  input: Record<string, unknown>;
  conversationId: string;
  request: KibanaRequest;
  getAgentBuilderStart?: () => Promise<AgentBuilderPluginStart | undefined>;
}): Promise<void> => {
  const agentBuilderStart = await getAgentBuilderStart?.();
  if (!agentBuilderStart) {
    return;
  }

  const conversationsClient = await agentBuilderStart.conversations.getScopedClient({ request });
  const conversation = await conversationsClient.get(conversationId);
  const metadata = extractConversationMetadata(conversation);

  if (
    (typeof input.title !== 'string' || input.title.trim().length === 0) &&
    conversation.title?.trim()
  ) {
    input.title = conversation.title.trim().slice(0, MAX_TITLE_LENGTH);
  }

  if (typeof input.description !== 'string' || input.description.trim().length === 0) {
    const formattedDesc = formatConversationCaseDescription({
      summary: metadata.summary,
      description: metadata.description,
    });
    if (formattedDesc) {
      input.description = formattedDesc;
    }
  }

  if (input.assignees === undefined && metadata.assignees.length > 0) {
    input.assignees = metadata.assignees.slice(0, MAX_ASSIGNEES_PER_CASE).map((uid) => ({ uid }));
  }
};

const attachConversationToCreatedCase = async ({
  createdResult,
  conversationId,
  toolContext,
  getCasesClientFn,
}: {
  createdResult: Awaited<ReturnType<typeof invokeStepHandler>>;
  conversationId: string;
  toolContext: ToolHandlerContext;
  getCasesClientFn: GetCasesClientFn;
}) => {
  const createdCase = (
    createdResult.results[0]?.data as { case?: { id?: string; owner?: string } } | undefined
  )?.case;
  if (!createdCase?.id || !createdCase?.owner) {
    return createdResult;
  }

  const currentConversationId =
    toolContext.runContext != null
      ? getAgentFromRunContext(toolContext.runContext)?.conversationId
      : undefined;

  try {
    const casesClient = await getCasesClientFn(toolContext.request, {
      actionSource: getAgentActionSource(toolContext),
    });
    const updatedCase = await casesClient.attachments.bulkCreateAndGetCase({
      caseId: createdCase.id,
      attachments: [
        {
          type: CHAT_ATTACHMENT_TYPE,
          owner: createdCase.owner,
          attachmentId: conversationId,
        },
      ],
      chatExpansionMode: 'all',
      // The live attachments belong to the running conversation only.
      liveChatAttachments:
        currentConversationId === conversationId
          ? { conversationId, attachments: toolContext.attachments.getAll() }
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
  } catch (error) {
    // The case already exists: return it with the failure so that the caller does not retry
    // `create` and end up with a duplicate case.
    const message = error instanceof Error ? error.message : String(error);
    toolContext.logger.warn(
      `Case ${createdCase.id} was created but attaching conversation ${conversationId} failed: ${message}`
    );
    return {
      results: [
        {
          type: 'other' as const,
          data: {
            ...(createdResult.results[0]?.data as Record<string, unknown>),
            chat_attachment_error: `The case was created, but the conversation could not be attached: ${message}. Do not create the case again; use the attach_chat mode of manage_attachments to retry.`,
          },
        },
      ],
    };
  }
};

export const manageCasesTool = (
  getCasesClientFn: GetCasesClientFn,
  isTemplatesEnabled: boolean,
  isAttachmentsEnabled: boolean,
  getAgentBuilderStart?: () => Promise<AgentBuilderPluginStart | undefined>
): BuiltinToolDefinition<ManageCasesSchema> => {
  const manageCasesSchema = buildManageCasesSchema(isTemplatesEnabled);
  const createStepDef = createCaseStepDefinition(getCasesClientFn);
  const updateCaseStepDef = updateCaseStepDefinition(getCasesClientFn);
  const updateCasesStepDef = updateCasesStepDefinition(getCasesClientFn);
  const deleteCasesStepDef = deleteCasesStepDefinition(getCasesClientFn);
  const createFromTemplateStepDef = createCaseFromTemplateStepDefinition(
    getCasesClientFn,
    isTemplatesEnabled
  );
  const assignStepDef = assignCaseStepDefinition(getCasesClientFn);
  const unassignStepDef = unassignCaseStepDefinition(getCasesClientFn);
  const addTagsStepDef = addTagsStepDefinition(getCasesClientFn);
  const setCustomFieldStepDef = setCustomFieldStepDefinition(getCasesClientFn);
  // Always constructed (cheap, no side effects): whether `set_extended_fields` is actually
  // reachable is gated by `isTemplatesEnabled` in the schema (`buildManageCasesSchema`), not here.
  const setExtendedFieldsStepDef = setExtendedFieldsStepDefinition(getCasesClientFn);

  const modesDescription = isTemplatesEnabled
    ? '`create`, `create_from_template`, `update`, `update_bulk` (≥2 cases), `delete`, `assign`, `unassign`, `add_tags`, `set_custom_field`, `set_extended_fields`'
    : '`create`, `create_from_template`, `update`, `update_bulk` (≥2 cases), `delete`, `assign`, `unassign`, `add_tags`, `set_custom_field`';

  return {
    id: platformCoreCasesTools.manage,
    type: ToolType.builtin,
    description: `Cases CRUD + assign/tags/custom fields${
      isTemplatesEnabled ? '/extended fields' : ''
    }. Modes: ${modesDescription}. See \`mode\` field for required inputs.\n\n${CASES_SOLUTION_CONTEXT_INSTRUCTION}${CASES_TOOL_TEXT_INSTRUCTION}`,
    annotations: {
      title: 'Manage Cases',
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
    schema: manageCasesSchema,
    tags: ['cases'],
    excludeFromMcp: true,
    handler: async (args, toolContext) => {
      const {
        mode,
        connector_id,
        tags_to_add,
        case_id,
        assignees,
        from_current_conversation,
        conversation_id,
        ...rest
      } = args;

      const runCreateMode = async () => {
        const input: Record<string, unknown> = { ...rest };
        if (case_id !== undefined) input.case_id = case_id;
        if (assignees !== undefined) input.assignees = assignees;
        const config: Record<string, unknown> = {};
        if (connector_id) config['connector-id'] = connector_id;

        const targetConversationId = resolveTargetConversationId({
          conversationId: conversation_id,
          fromCurrentConversation: from_current_conversation,
          toolContext,
        });

        if (targetConversationId && !isAttachmentsEnabled) {
          throw new Error(
            'Creating a case from a conversation is disabled. Enable `xpack.cases.attachments` to use `from_current_conversation` or `conversation_id`.'
          );
        }

        if (targetConversationId) {
          await prefillCaseInputFromConversation({
            input,
            conversationId: targetConversationId,
            request: toolContext.request,
            getAgentBuilderStart,
          });
        }

        const createdResult = await invokeStepHandler(createStepDef, input, toolContext, config);
        return targetConversationId
          ? attachConversationToCreatedCase({
              createdResult,
              conversationId: targetConversationId,
              toolContext,
              getCasesClientFn,
            })
          : createdResult;
      };

      const runStep = async () => {
        switch (mode) {
          case 'create':
            return runCreateMode();
          case 'create_from_template':
            return invokeStepHandler(createFromTemplateStepDef, { ...rest }, toolContext);
          case 'update':
            return invokeStepHandler(updateCaseStepDef, { case_id, ...rest }, toolContext);
          case 'update_bulk':
            return invokeStepHandler(updateCasesStepDef, { ...rest }, toolContext);
          case 'delete':
            return invokeStepHandler(deleteCasesStepDef, { ...rest }, toolContext);
          case 'assign':
            return invokeStepHandler(assignStepDef, { case_id, assignees, ...rest }, toolContext);
          case 'unassign':
            return invokeStepHandler(unassignStepDef, { case_id, assignees, ...rest }, toolContext);
          case 'add_tags':
            return invokeStepHandler(
              addTagsStepDef,
              { case_id, tags: tags_to_add, ...rest },
              toolContext
            );
          case 'set_custom_field':
            return invokeStepHandler(setCustomFieldStepDef, { case_id, ...rest }, toolContext);
          case EXTENDED_FIELDS_MODE:
            // Reaching this case requires the `manageCasesSchema` to have accepted `mode:
            // 'set_extended_fields'`, which only happens when `isTemplatesEnabled` is true (see
            // `buildManageCasesSchema`) — so `setExtendedFieldsStepDef` is always usable here.
            return invokeStepHandler(setExtendedFieldsStepDef, { case_id, ...rest }, toolContext);
          default: {
            const _exhaustive: never = mode;
            throw new Error(`Unknown manage_cases mode: ${_exhaustive}`);
          }
        }
      };

      const result = await runStep();
      if (mode !== 'delete') {
        const attachmentIds = await emitFromStepResult(toolContext, result);
        return injectAttachmentIds(result, attachmentIds);
      }
      return result;
    },
  };
};
