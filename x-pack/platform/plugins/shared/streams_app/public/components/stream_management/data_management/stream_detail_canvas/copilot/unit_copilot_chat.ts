/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginStart } from '@kbn/agent-builder-browser';
import { isEqual } from 'lodash';
import { agentBuilderDefaultAgentId, MAX_CONVERSATION_STARTERS } from '@kbn/agent-builder-common';
import type { Conversation } from '@kbn/agent-builder-common';
import type { AttachmentInput } from '@kbn/agent-builder-common/attachments';
import { i18n } from '@kbn/i18n';
import {
  getStreamsUnitAttachmentId,
  STREAMS_MAP_CHAT_SESSION_TAG,
  STREAMS_UNIT_ATTACHMENT_TYPE,
} from '@kbn/streams-plugin/common';
import type { StreamsUnitAttachmentData } from '@kbn/streams-plugin/common';
import { streamsUnitSchema } from '@kbn/streams-schema';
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

// A unit that crossed the network went through the unit schema and JSON, so units are compared
// with the defaults the first adds and without the undefined values the second drops.
export const toComparableUnit = (unit: Unit['unit']): Unit['unit'] => {
  const parsed = streamsUnitSchema.safeParse(unit);
  return JSON.parse(JSON.stringify(parsed.success ? parsed.data : unit));
};

export type UnitAttachment = AttachmentInput<
  typeof STREAMS_UNIT_ATTACHMENT_TYPE,
  StreamsUnitAttachmentData
> & { id: string; data: StreamsUnitAttachmentData };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/**
 * Whether a conversation holds the Map as `attachment` describes it. The chat drops what a page
 * attached once a round ends or the user starts another conversation, so the Map checks this
 * to know when to attach itself again.
 */
export const holdsUnitAttachment = (
  conversation: Conversation | undefined,
  { id, data: shown }: UnitAttachment
): boolean => {
  const held = conversation?.attachments?.find(
    (attachment) => attachment.id === id && attachment.active !== false
  );
  const data = held?.versions.find(({ version }) => version === held.current_version)?.data;
  if (!isRecord(data)) {
    return false;
  }
  const unit = streamsUnitSchema.safeParse(data.unit);
  return (
    unit.success &&
    data.has_unsaved_changes === shown.has_unsaved_changes &&
    data.can_edit === shown.can_edit &&
    isEqual(toComparableUnit(unit.data), toComparableUnit(shown.unit))
  );
};

export const buildUnitAttachment = ({
  unitId,
  unit,
  hasUnsavedChanges,
  canEdit,
}: UnitChatState): UnitAttachment => ({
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

interface PipelineExample {
  /** The name of the source the example adds, which tells whether the Map has it already. */
  sourceName: string;
  starter: ConversationStarters[number];
}

// Each example names its own source and destinations, so the designer adds a pipeline next to
// what the Map holds and all three fit on one Map.
const getPipelineExamples = (): PipelineExample[] => [
  {
    sourceName: 'App logs',
    starter: {
      label: i18n.translate('xpack.streams.canvas.copilot.starter.storeLogs', {
        defaultMessage: 'Store OTLP logs',
      }),
      prompt: i18n.translate('xpack.streams.canvas.copilot.starter.storeAppLogsPrompt', {
        defaultMessage:
          'Add a new pipeline and leave the rest of the Map as it is: a new OTLP source named "App logs" that receives logs, stored in a new Elasticsearch destination named "App logs store".',
      }),
    },
  },
  {
    sourceName: 'Web logs',
    starter: {
      label: i18n.translate('xpack.streams.canvas.copilot.starter.cleanUpLogs', {
        defaultMessage: 'Clean up logs',
      }),
      prompt: i18n.translate('xpack.streams.canvas.copilot.starter.cleanUpLogsPrompt', {
        defaultMessage:
          'Add a new pipeline and leave the rest of the Map as it is: a new OTLP source named "Web logs" that receives logs, drop the debug logs, add the attribute env with the value prod, and store the rest in a new Elasticsearch destination named "Web logs store".',
      }),
    },
  },
  {
    sourceName: 'Payment logs',
    starter: {
      label: i18n.translate('xpack.streams.canvas.copilot.starter.routeErrors', {
        defaultMessage: 'Route errors apart',
      }),
      prompt: i18n.translate('xpack.streams.canvas.copilot.starter.routeErrorsPrompt', {
        defaultMessage:
          'Add a new pipeline and leave the rest of the Map as it is: a new OTLP source named "Payment logs" that receives logs, mask 16-digit card numbers in the log body with ****, then send logs of severity error and above to a new Elasticsearch destination named "Payment errors" and all other logs to a new Elasticsearch destination named "Payment logs store".',
      }),
    },
  },
];

/** Whether the Map draws nothing: the placeholder it starts from does not count. */
export const isMapEmpty = (unit: Unit): boolean => {
  const { sources, destinations, pipelines } = withoutMapPlaceholder(unit.unit);
  return sources.length === 0 && destinations.length === 0 && pipelines.length === 0;
};

// The chat shows at most MAX_CONVERSATION_STARTERS. An empty Map has nothing to explain, so it
// offers the examples, and none to a user who cannot edit it: the chat then shows its own. A Map
// that draws something offers the examples it does not hold yet, and always its explanation.
const getConversationStarters = ({
  canEdit,
  unit,
}: {
  canEdit: boolean;
  unit: Unit;
}): ConversationStarters | undefined => {
  if (isMapEmpty(unit)) {
    return canEdit ? getPipelineExamples().map(({ starter }) => starter) : undefined;
  }
  if (!canEdit) {
    return [getExplainStarter()];
  }
  const sourceNames = new Set(unit.unit.sources.map(({ name }) => name));
  const missing = getPipelineExamples()
    .filter(({ sourceName }) => !sourceNames.has(sourceName))
    .map(({ starter }) => starter);
  return [...missing.slice(0, MAX_CONVERSATION_STARTERS - 1), getExplainStarter()];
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
  conversationStarters: getConversationStarters({ canEdit: state.canEdit, unit: state.unit }),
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
