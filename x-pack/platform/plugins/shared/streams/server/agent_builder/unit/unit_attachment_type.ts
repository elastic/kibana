/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AttachmentStateManager,
  AttachmentTypeDefinition,
} from '@kbn/agent-builder-server/attachments';
import { streamsUnitIdentifierSchema, streamsUnitSchema } from '@kbn/streams-schema';
import { z, lazySchema } from '@kbn/zod/v4';
import { STREAMS_UNIT_ATTACHMENT_TYPE } from '../../../common/unit_copilot';
import type { StreamsUnitAttachmentData } from '../../../common/unit_copilot';
import { serializeUnitYaml } from '../../lib/unit_config/unit_yaml';
import {
  STREAMS_DESIGN_UNIT_TOOL_ID as DESIGN_UNIT,
  STREAMS_GET_UNIT_STATS_TOOL_ID as GET_UNIT_STATS,
  STREAMS_GET_UNIT_TOOL_ID as GET_UNIT,
  STREAMS_UNIT_TOOL_IDS,
} from './tool_ids';

/** A unit of a few hundred components still fits, so the agent reads what the user sees. */
const MAX_UNIT_ATTACHMENT_LENGTH = 40_000;

const unitAttachmentDataSchema = lazySchema(() =>
  z.object({
    unit_id: streamsUnitIdentifierSchema,
    unit: streamsUnitSchema,
    has_unsaved_changes: z.boolean(),
    can_edit: z.boolean(),
  })
);

/** The content of a unit attachment, or undefined when it is not one. */
export const parseUnitAttachmentData = (input: unknown): StreamsUnitAttachmentData | undefined => {
  const parsed = unitAttachmentDataSchema.safeParse(input);
  return parsed.success ? parsed.data : undefined;
};

export interface ConversationUnit {
  attachmentId: string;
  data: StreamsUnitAttachmentData;
}

/** The unit the Streams Map shared with this conversation, at its latest version. */
export const findConversationUnit = (
  attachments: Pick<AttachmentStateManager, 'get' | 'getActive'>,
  unitId: string
): ConversationUnit | undefined => {
  for (const { id, type } of attachments.getActive()) {
    if (type !== STREAMS_UNIT_ATTACHMENT_TYPE) {
      continue;
    }
    const data = parseUnitAttachmentData(attachments.get(id)?.data.data);
    if (data?.unit_id === unitId) {
      return { attachmentId: id, data };
    }
  }
  return undefined;
};

const describeUnit = ({
  unit_id: unitId,
  unit,
  has_unsaved_changes: hasUnsavedChanges,
  can_edit: canEdit,
}: StreamsUnitAttachmentData): string => {
  const state = hasUnsavedChanges
    ? 'It has changes the user has not saved yet, so it differs from what is running.'
    : 'It matches the saved unit, which is what is running.';
  const editing = canEdit
    ? `To change it, call \`${DESIGN_UNIT}\` with unit_id "${unitId}" and what the user asked for. The result is put on the Map as unsaved changes for the user to review and save. You cannot save or deploy.`
    : `The user can view this Map and cannot change it. Explain and answer questions; do not call \`${DESIGN_UNIT}\`.`;

  const isEmpty =
    unit.sources.length === 0 && unit.destinations.length === 0 && unit.pipelines.length === 0;
  const content = isEmpty
    ? [
        'The Map is empty: it has no sources, destinations or pipelines yet, so there is nothing to explain. Say so in one sentence and offer to draft a first pipeline.',
      ]
    : ['```yaml', serializeUnitYaml(unit).trimEnd(), '```'];

  return [
    `Streams Map, unit "${unitId}", as the user sees it now. ${state}`,
    '',
    ...content,
    '',
    editing,
    `Call \`${GET_UNIT}\` with unit_id "${unitId}" for the saved unit and whether it is up.`,
    `Call \`${GET_UNIT_STATS}\` with unit_id "${unitId}" when the user asks how the saved unit runs: whether data flows, how much arrives and what fails. This YAML does not say that, and a question about how the pipeline is built does not need it.`,
  ].join('\n');
};

/**
 * Attachment the Streams Map keeps in the chat, so the agent starts from what the user sees. The
 * registry holds definitions with their data type erased, so `format` reads the data it validated.
 */
export const createUnitAttachmentType = (): AttachmentTypeDefinition => ({
  id: STREAMS_UNIT_ATTACHMENT_TYPE,
  isReadonly: true,
  maxContentLength: MAX_UNIT_ATTACHMENT_LENGTH,
  validate: (input) => {
    const parsed = unitAttachmentDataSchema.safeParse(input);
    return parsed.success
      ? { valid: true, data: parsed.data }
      : { valid: false, error: parsed.error.message };
  },
  format: (attachment) => ({
    getRepresentation: () => {
      const data = parseUnitAttachmentData(attachment.data);
      return {
        type: 'text',
        value: data ? describeUnit(data) : 'Streams Map: the unit could not be read.',
      };
    },
  }),
  getTools: () => [...STREAMS_UNIT_TOOL_IDS],
  getAgentDescription: () =>
    `The pipeline configuration (unit) on the user's Streams Map: sources, processors, destinations and the pipelines that wire them. It is what the user is looking at, unsaved edits included. Use \`${DESIGN_UNIT}\` to draft changes to it.`,
});
