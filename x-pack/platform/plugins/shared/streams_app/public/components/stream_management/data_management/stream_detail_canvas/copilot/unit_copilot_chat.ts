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
import { toPublishedUnit } from '../../../../../services/unit_connections';
import type { Unit } from '../../../../../services/unit_repository';
import { withoutMapPlaceholder } from './map_placeholder';

type ChatConfig = Parameters<AgentBuilderPluginStart['setChatConfig']>[0];

export interface UnitChatState {
  unitId: string;
  unit: Unit;
  hasUnsavedChanges: boolean;
  canEdit: boolean;
}

/**
 * The unit as the chat gets it: what a save would send, without the placeholder the Map does not
 * draw. The staged unit can hold wiring the unit schema rejects, such as a rule left unhooked.
 */
export const toChatUnit = (unit: Unit): Unit['unit'] =>
  withoutMapPlaceholder(toPublishedUnit(unit).unit);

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
    unit: toChatUnit(unit),
    has_unsaved_changes: hasUnsavedChanges,
    can_edit: canEdit,
  },
});

type ConversationStarters = NonNullable<ChatConfig['conversationStarters']>;

const getExplainStarter = (): ConversationStarters[number] => ({
  label: i18n.translate('xpack.streams.canvas.copilot.starter.explain', {
    defaultMessage: 'Explain this Map',
  }),
  prompt: i18n.translate('xpack.streams.canvas.copilot.starter.explainPrompt', {
    defaultMessage: 'Explain what this Map does, from each source to where its data ends.',
  }),
});

const getStoreLogsStarter = (): ConversationStarters[number] => ({
  label: i18n.translate('xpack.streams.canvas.copilot.starter.storeLogs', {
    defaultMessage: 'Store OTLP logs',
  }),
  prompt: i18n.translate('xpack.streams.canvas.copilot.starter.storeLogsPrompt', {
    defaultMessage: 'Receive OTLP logs and store them in Elasticsearch.',
  }),
});

const getFirstPipelineStarters = (): ConversationStarters => [
  getStoreLogsStarter(),
  {
    label: i18n.translate('xpack.streams.canvas.copilot.starter.logsAndMetrics', {
      defaultMessage: 'Logs and metrics apart',
    }),
    prompt: i18n.translate('xpack.streams.canvas.copilot.starter.logsAndMetricsPrompt', {
      defaultMessage:
        'Receive OTLP logs and metrics and store each in its own Elasticsearch destination.',
    }),
  },
  {
    label: i18n.translate('xpack.streams.canvas.copilot.starter.logsWithoutDebug', {
      defaultMessage: 'Logs without debug',
    }),
    prompt: i18n.translate('xpack.streams.canvas.copilot.starter.logsWithoutDebugPrompt', {
      defaultMessage: 'Receive OTLP logs, drop the debug ones and store the rest in Elasticsearch.',
    }),
  },
];

/** Whether the Map draws nothing: the placeholder it starts from does not count. */
export const isMapEmpty = (unit: Unit): boolean => {
  const { sources, destinations, pipelines } = withoutMapPlaceholder(unit.unit);
  return sources.length === 0 && destinations.length === 0 && pipelines.length === 0;
};

// An empty Map has nothing to explain or to change, so it offers first pipelines, and none to a
// user who cannot edit it: the chat then shows its own.
const getConversationStarters = ({
  canEdit,
  isEmpty,
}: {
  canEdit: boolean;
  isEmpty: boolean;
}): ConversationStarters | undefined => {
  if (isEmpty) {
    return canEdit ? getFirstPipelineStarters() : undefined;
  }
  if (!canEdit) {
    return [getExplainStarter()];
  }
  return [
    getStoreLogsStarter(),
    {
      label: i18n.translate('xpack.streams.canvas.copilot.starter.dropDebug', {
        defaultMessage: 'Drop debug logs',
      }),
      prompt: i18n.translate('xpack.streams.canvas.copilot.starter.dropDebugPrompt', {
        defaultMessage: 'Drop debug logs before they are stored.',
      }),
    },
    getExplainStarter(),
  ];
};

/** What the chat is given while the Map is on screen. */
export const buildUnitChatConfig = (state: UnitChatState): ChatConfig => ({
  // One session per unit, so the sidebar reopens the conversation about this Map.
  sessionTag: `${STREAMS_MAP_CHAT_SESSION_TAG}:${state.unitId}`,
  agentId: agentBuilderDefaultAgentId,
  greetingMessage: state.canEdit
    ? i18n.translate('xpack.streams.canvas.copilot.greeting', {
        defaultMessage: 'What should your pipeline do?',
      })
    : i18n.translate('xpack.streams.canvas.copilot.readOnlyGreeting', {
        defaultMessage: 'What do you want to know about this Map?',
      }),
  conversationStarters: getConversationStarters({
    canEdit: state.canEdit,
    isEmpty: isMapEmpty(state.unit),
  }),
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
