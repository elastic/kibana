/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginStart } from '@kbn/agent-builder-browser';
import { agentBuilderDefaultAgentId } from '@kbn/agent-builder-common';
import type { AttachmentInput } from '@kbn/agent-builder-common/attachments';
import { i18n } from '@kbn/i18n';
import {
  getStreamsUnitAttachmentId,
  STREAMS_MAP_CHAT_SESSION_TAG,
  STREAMS_UNIT_ATTACHMENT_TYPE,
} from '@kbn/streams-plugin/common';
import type { StreamsUnitAttachmentData } from '@kbn/streams-plugin/common';
import type { Unit } from '../../../../../services/unit_repository';
import { withoutMapPlaceholder } from './map_placeholder';

type ChatConfig = Parameters<AgentBuilderPluginStart['setChatConfig']>[0];

export interface UnitChatState {
  unitId: string;
  unit: Unit;
  hasUnsavedChanges: boolean;
  canEdit: boolean;
}

/** The unit as the Map shows it, as the attachment the agent reads before it answers. */
export const buildUnitAttachment = ({
  unitId,
  unit,
  hasUnsavedChanges,
  canEdit,
}: UnitChatState): AttachmentInput<
  typeof STREAMS_UNIT_ATTACHMENT_TYPE,
  StreamsUnitAttachmentData
> => ({
  id: getStreamsUnitAttachmentId(unitId),
  type: STREAMS_UNIT_ATTACHMENT_TYPE,
  data: {
    unit_id: unitId,
    unit: withoutMapPlaceholder(unit.unit),
    has_unsaved_changes: hasUnsavedChanges,
    can_edit: canEdit,
  },
});

const getConversationStarters = (canEdit: boolean): ChatConfig['conversationStarters'] =>
  canEdit
    ? [
        {
          label: i18n.translate('xpack.streams.canvas.copilot.starter.storeLogs', {
            defaultMessage: 'Store OTLP logs',
          }),
          prompt: i18n.translate('xpack.streams.canvas.copilot.starter.storeLogsPrompt', {
            defaultMessage: 'Receive OTLP logs and store them in Elasticsearch.',
          }),
        },
        {
          label: i18n.translate('xpack.streams.canvas.copilot.starter.dropDebug', {
            defaultMessage: 'Drop debug logs',
          }),
          prompt: i18n.translate('xpack.streams.canvas.copilot.starter.dropDebugPrompt', {
            defaultMessage: 'Drop debug logs before they are stored.',
          }),
        },
        {
          label: i18n.translate('xpack.streams.canvas.copilot.starter.explain', {
            defaultMessage: 'Explain this Map',
          }),
          prompt: i18n.translate('xpack.streams.canvas.copilot.starter.explainPrompt', {
            defaultMessage: 'Explain what this Map does, from each source to where its data ends.',
          }),
        },
      ]
    : [
        {
          label: i18n.translate('xpack.streams.canvas.copilot.starter.explain', {
            defaultMessage: 'Explain this Map',
          }),
          prompt: i18n.translate('xpack.streams.canvas.copilot.starter.explainPrompt', {
            defaultMessage: 'Explain what this Map does, from each source to where its data ends.',
          }),
        },
      ];

/**
 * What the chat is given while the Map is on screen. One session per unit, so the sidebar
 * reopens the conversation about this Map and not one from another page.
 */
export const buildUnitChatConfig = (state: UnitChatState): ChatConfig => ({
  sessionTag: `${STREAMS_MAP_CHAT_SESSION_TAG}:${state.unitId}`,
  agentId: agentBuilderDefaultAgentId,
  greetingMessage: state.canEdit
    ? i18n.translate('xpack.streams.canvas.copilot.greeting', {
        defaultMessage: 'What should your pipeline do?',
      })
    : i18n.translate('xpack.streams.canvas.copilot.readOnlyGreeting', {
        defaultMessage: 'What do you want to know about this Map?',
      }),
  conversationStarters: getConversationStarters(state.canEdit),
  attachments: [buildUnitAttachment(state)],
});

/** Registers how the Map's attachment shows in the chat. Safe to call on every mount. */
export const registerUnitAttachmentUi = (agentBuilder: AgentBuilderPluginStart): void => {
  if (agentBuilder.attachments.getAttachmentUiDefinition(STREAMS_UNIT_ATTACHMENT_TYPE)) {
    return;
  }
  agentBuilder.attachments.addAttachmentType(STREAMS_UNIT_ATTACHMENT_TYPE, {
    getLabel: () =>
      i18n.translate('xpack.streams.canvas.copilot.attachmentLabel', {
        defaultMessage: 'Streams Map',
      }),
    getIcon: () => 'waypoint',
  });
};
