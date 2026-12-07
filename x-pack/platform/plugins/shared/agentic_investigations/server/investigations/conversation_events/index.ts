/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AgentBuilderPluginSetup,
  ConversationEventTypeDefinition,
} from '@kbn/agent-builder-server';
import { getEventActorDisplayName } from '@kbn/agent-builder-common';
import {
  INVESTIGATION_SEVERITY_CHANGED_EVENT_TYPE,
  investigationSeverityChangedEventSchema,
} from '../../../common/investigations/severity_change';
import {
  INVESTIGATION_TEAM_CHANGED_EVENT_TYPE,
  investigationTeamChangedEventSchema,
} from '../../../common/investigations/team_change';
import {
  INVESTIGATION_TAGS_CHANGED_EVENT_TYPE,
  investigationTagsChangedEventSchema,
} from '../../../common/investigations/tags_change';
import {
  INVESTIGATION_RUN_FAILED_EVENT_TYPE,
  INVESTIGATION_RUN_TIMED_OUT_EVENT_TYPE,
  investigationRunFailedEventSchema,
} from '../../../common/investigations/run_failure';

/**
 * Shown to the agent as well as the user, so an agent continuing the investigation knows the
 * severity is a human's call rather than its own earlier rating.
 */
export const investigationSeverityChangedEventType: ConversationEventTypeDefinition<
  typeof INVESTIGATION_SEVERITY_CHANGED_EVENT_TYPE,
  typeof investigationSeverityChangedEventSchema
> = {
  type: INVESTIGATION_SEVERITY_CHANGED_EVENT_TYPE,
  payloadSchema: investigationSeverityChangedEventSchema,
  format: ({ data, actor }) => ({
    type: 'text',
    value:
      `${
        getEventActorDisplayName(actor) ?? 'A user'
      } (a human) changed the investigation severity ` +
      `${data.previous_severity ? `from "${data.previous_severity}" ` : ''}to "${
        data.severity
      }". ` +
      'Treat this as the authoritative severity: do not set a different one unless new findings ' +
      'clearly contradict it, and then say why in your answer.',
  }),
};

/** Shown to the agent so it keeps what a person decided about the tags. */
export const investigationTagsChangedEventType: ConversationEventTypeDefinition<
  typeof INVESTIGATION_TAGS_CHANGED_EVENT_TYPE,
  typeof investigationTagsChangedEventSchema
> = {
  type: INVESTIGATION_TAGS_CHANGED_EVENT_TYPE,
  payloadSchema: investigationTagsChangedEventSchema,
  format: ({ data, actor }) => ({
    type: 'text',
    value:
      `${getEventActorDisplayName(actor) ?? 'A user'} (a human) changed the investigation tags` +
      `${data.added.length ? `; added: ${data.added.join(', ')}` : ''}` +
      `${data.removed.length ? `; removed: ${data.removed.join(', ')}` : ''}. ` +
      'Keep the added tags and never add the removed tags again.',
  }),
};

/** Shown to the agent so it keeps the team a person chose. */
export const investigationTeamChangedEventType: ConversationEventTypeDefinition<
  typeof INVESTIGATION_TEAM_CHANGED_EVENT_TYPE,
  typeof investigationTeamChangedEventSchema
> = {
  type: INVESTIGATION_TEAM_CHANGED_EVENT_TYPE,
  payloadSchema: investigationTeamChangedEventSchema,
  format: ({ data, actor }) => ({
    type: 'text',
    value:
      `${getEventActorDisplayName(actor) ?? 'A user'} (a human) ` +
      (data.team
        ? `set the investigation's owning team to "${data.team}"`
        : "removed the investigation's owning team") +
      `${data.previous_team ? ` (it was "${data.previous_team}")` : ''}. ` +
      'Treat this as the owning team; do not suggest a different one unless new findings clearly point elsewhere.',
  }),
};

export const investigationRunFailedEventType: ConversationEventTypeDefinition<
  typeof INVESTIGATION_RUN_FAILED_EVENT_TYPE,
  typeof investigationRunFailedEventSchema
> = {
  type: INVESTIGATION_RUN_FAILED_EVENT_TYPE,
  payloadSchema: investigationRunFailedEventSchema,
  format: ({ data }) => ({
    type: 'text',
    value: [
      `A previous investigation workflow run (${data.execution_id}) failed. This is a historical failure report, not a successful investigation result.`,
      data.request ? `Original request:\n${data.request}` : 'Original request unavailable.',
      `Failure reason:\n${data.reason}`,
    ].join('\n\n'),
  }),
};

export const investigationRunTimedOutEventType: ConversationEventTypeDefinition<
  typeof INVESTIGATION_RUN_TIMED_OUT_EVENT_TYPE,
  typeof investigationRunFailedEventSchema
> = {
  type: INVESTIGATION_RUN_TIMED_OUT_EVENT_TYPE,
  payloadSchema: investigationRunFailedEventSchema,
  format: ({ data }) => ({
    type: 'text',
    value: [
      `A previous investigation workflow run (${data.execution_id}) timed out. This is a historical timeout report, not a successful investigation result.`,
      data.request ? `Original request:\n${data.request}` : 'Original request unavailable.',
      `Timeout reason:\n${data.reason}`,
    ].join('\n\n'),
  }),
};

export const registerInvestigationConversationEvents = (
  agentBuilder: AgentBuilderPluginSetup
): void => {
  agentBuilder.conversationEvents.register(investigationSeverityChangedEventType);
  agentBuilder.conversationEvents.register(investigationTagsChangedEventType);
  agentBuilder.conversationEvents.register(investigationTeamChangedEventType);
  agentBuilder.conversationEvents.register(investigationRunFailedEventType);
  agentBuilder.conversationEvents.register(investigationRunTimedOutEventType);
};
