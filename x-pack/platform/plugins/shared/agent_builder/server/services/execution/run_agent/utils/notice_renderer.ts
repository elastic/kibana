/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AttachmentTimelineEvent,
  DynamicToolDefinition,
  NoticeTimelineEvent,
} from '@kbn/agent-builder-common';
import { isAttachmentEvent, isSkillLoadedEvent } from '@kbn/agent-builder-common';
import { attachmentTypeInstructions } from '../prompts/utils/attachments';
import { formatDynamicToolsNotice } from '../prompts/utils/dynamic_tools';
import { formatAttachmentEvent } from './attachment_event_presentation';

/**
 * Renders the notice events of a prompt (attachment events and skill loads) into the text the
 * model reads, giving each attachment type's instructions once per prompt.
 */
export interface NoticeRenderer {
  /**
   * The notice of each event, in the order of the events, then the instructions of the attachment
   * types not given yet; '' when no event has a notice.
   */
  render(events: readonly NoticeTimelineEvent[]): string;
  /** The instructions of the given types not given yet, marking them given; '' when none. */
  typeInstructions(types: readonly string[]): string;
}

/**
 * The tools an event makes available through `execute_dynamic_tool`, in the block the compaction
 * notice also uses. No block for no tools.
 */
const dynamicToolsBlocks = (toolDefinitions: DynamicToolDefinition[]): string[] =>
  toolDefinitions.length > 0 ? [formatDynamicToolsNotice(toolDefinitions)] : [];

/** The notice of an attachment event: the event itself, then the tools it makes available. */
const attachmentEventNotice = (
  event: AttachmentTimelineEvent,
  toolDefinitions: DynamicToolDefinition[]
): string[] => [formatAttachmentEvent(event), ...dynamicToolsBlocks(toolDefinitions)];

/**
 * The notice of a skill load: only the tools the skill makes available. The `load_skill` call
 * already returned the skill itself, so a skill without tools has no notice.
 */
const skillLoadedNotice = (toolDefinitions: DynamicToolDefinition[]): string[] =>
  dynamicToolsBlocks(toolDefinitions);

const eventNotice = (
  event: NoticeTimelineEvent,
  toolDefinitions: DynamicToolDefinition[]
): string[] =>
  isSkillLoadedEvent(event)
    ? skillLoadedNotice(toolDefinitions)
    : attachmentEventNotice(event, toolDefinitions);

export const createNoticeRenderer = ({
  describeType,
  withTypeInstructions = true,
  boundToolDefinitions,
}: {
  describeType: (type: string) => string | undefined;
  withTypeInstructions?: boolean;
  /** The dynamic tools an event makes available: an attachment's, or a loaded skill's. */
  boundToolDefinitions?: (event: NoticeTimelineEvent) => DynamicToolDefinition[] | undefined;
}): NoticeRenderer => {
  const provided = new Set<string>();
  const typeInstructions = (types: readonly string[]): string => {
    if (!withTypeInstructions) {
      return '';
    }
    const fresh = [...new Set(types)].filter((type) => !provided.has(type));
    fresh.forEach((type) => provided.add(type));
    return attachmentTypeInstructions(
      fresh.map((type) => ({ type, description: describeType(type) }))
    );
  };
  return {
    typeInstructions,
    render: (events) => {
      const notices = events.flatMap((event) =>
        eventNotice(event, boundToolDefinitions?.(event) ?? [])
      );
      if (notices.length === 0) {
        return '';
      }
      // Only attachments have a type to give instructions for; a skill load has none.
      const attachmentTypes = events
        .filter(isAttachmentEvent)
        .map((event) => event.data.attachment_type);
      const instructions = typeInstructions(attachmentTypes);
      const blocks = notices.join('\n');
      return instructions ? `${blocks}\n\n${instructions}` : blocks;
    },
  };
};
