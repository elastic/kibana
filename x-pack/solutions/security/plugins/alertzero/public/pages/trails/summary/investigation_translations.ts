/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { joinGraphLabels } from '../translations';

/**
 * The copy of what an Investigation recorded: its stored summary, affected entities and activity. Shared
 * by the Summary block, the graph panel and the card's info line, so it lives apart from the Summary's own
 * copy. The values passed in are text from the conversation: they are only ever placed in a message as values.
 */

/** The title of the Summary block that holds what the Investigation recorded. */
export const INVESTIGATION_RECORDED_TITLE = i18n.translate(
  'xpack.alertzero.trails.investigation.title',
  { defaultMessage: 'What the investigation recorded' }
);

/** Said above the stored summary: the summary is the only model-written text of a trail. */
export const INVESTIGATION_SUMMARY_LABEL = i18n.translate(
  'xpack.alertzero.trails.investigation.summaryLabel',
  { defaultMessage: 'Written by a model and updated as notes are added' }
);

/** When the conversation, and so its stored summary, was last updated; `date` is already formatted. */
export const getInvestigationUpdatedLabel = (date: string): string =>
  i18n.translate('xpack.alertzero.trails.investigation.updatedAt', {
    defaultMessage: 'Conversation last updated {date}',
    values: { date },
  });

export const INVESTIGATION_ENTITIES_LABEL = i18n.translate(
  'xpack.alertzero.trails.investigation.entities',
  { defaultMessage: 'Affected entities' }
);

/** An entity as its name (or id) with its type; both are text from the conversation. */
export const getInvestigationEntityLabel = (name: string, type: string): string =>
  i18n.translate('xpack.alertzero.trails.investigation.entity', {
    defaultMessage: '{name} ({type})',
    values: { name, type },
  });

export const getInvestigationEntityCountLabel = (count: number): string =>
  i18n.translate('xpack.alertzero.trails.investigation.entityCount', {
    defaultMessage: '{count, plural, one {# entity} other {# entities}}',
    values: { count },
  });

export const getInvestigationEventCountLabel = (count: number): string =>
  i18n.translate('xpack.alertzero.trails.investigation.eventCount', {
    defaultMessage: '{count, plural, one {# event} other {# events}}',
    values: { count },
  });

/**
 * The info line of the Investigation card, such as `2 entities, 4 events`: a part is left out when its
 * count is zero or not a number, and there is no line when both are.
 */
export const getInvestigationInfoLine = (
  entityCount: number | undefined,
  eventCount: number | undefined
): string | undefined => {
  const isCount = (value: number | undefined): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value > 0;
  const parts = [
    isCount(entityCount) ? getInvestigationEntityCountLabel(entityCount) : undefined,
    isCount(eventCount) ? getInvestigationEventCountLabel(eventCount) : undefined,
  ].filter((part): part is string => part !== undefined);

  return parts.length > 0 ? joinGraphLabels(parts) : undefined;
};

/** The title of the collapsed list of events. */
export const getInvestigationActivityTitle = (count: number): string =>
  i18n.translate('xpack.alertzero.trails.investigation.activityTitle', {
    defaultMessage: 'Activity ({count, plural, one {# event} other {# events}})',
    values: { count },
  });

/** Said after the list when the conversation holds more events than the list carries. */
export const getInvestigationEarlierLabel = (count: number): string =>
  i18n.translate('xpack.alertzero.trails.investigation.earlier', {
    defaultMessage: '+{count, number} earlier',
    values: { count },
  });

/** What kind of event an entry of the activity is. */
export const INVESTIGATION_EVENT_KIND_LABELS = {
  message: i18n.translate('xpack.alertzero.trails.investigation.kind.message', {
    defaultMessage: 'Message',
  }),
  agent_round: i18n.translate('xpack.alertzero.trails.investigation.kind.agentRound', {
    defaultMessage: 'Agent round',
  }),
  attachment: i18n.translate('xpack.alertzero.trails.investigation.kind.attachment', {
    defaultMessage: 'Attachment',
  }),
} as const;

/** The tools an agent round called; each name is text from the conversation. */
export const getInvestigationToolsLabel = (tools: string): string =>
  i18n.translate('xpack.alertzero.trails.investigation.tools', {
    defaultMessage: 'Tools: {tools}',
    values: { tools },
  });

/** The type of an attachment; text from the conversation. */
export const getInvestigationAttachmentTypeLabel = (type: string): string =>
  i18n.translate('xpack.alertzero.trails.investigation.attachmentType', {
    defaultMessage: 'Type: {type}',
    values: { type },
  });

/** The link to the conversation of the Investigation. */
export const INVESTIGATION_OPEN_IN_CHAT = i18n.translate(
  'xpack.alertzero.trails.investigation.openInChat',
  { defaultMessage: 'Open in chat' }
);
