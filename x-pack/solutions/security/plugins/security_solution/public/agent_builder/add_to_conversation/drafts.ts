/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SecurityAgentBuilderAttachments } from '../../../common/constants';

/** A conversation attachment the selector writes through the public attachment API. */
export interface ConversationAttachmentDraft {
  type: string;
  data: Record<string, unknown>;
}

const firstString = (value: unknown): string | undefined => {
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  if (Array.isArray(value) && typeof value[0] === 'string' && value[0].length > 0) {
    return value[0];
  }
  return undefined;
};

const MAX_DRAFTS = 100;

export const capDrafts = (drafts: ConversationAttachmentDraft[]): ConversationAttachmentDraft[] =>
  drafts.slice(0, MAX_DRAFTS);

/** Durable alert reference. `alert` stays required by the existing attachment schema. */
export const alertDraft = ({
  id,
  index,
  label,
}: {
  id: string;
  index?: string;
  label?: string;
}): ConversationAttachmentDraft => ({
  type: SecurityAgentBuilderAttachments.alert,
  data: {
    alert: `id=${id}${index ? ` index=${index}` : ''}`,
    alert_id: id,
    ...(index ? { index } : {}),
    attachmentLabel: label || id,
  },
});

export const eventDraft = ({
  id,
  index,
  label,
}: {
  id: string;
  index: string;
  label?: string;
}): ConversationAttachmentDraft => ({
  type: SecurityAgentBuilderAttachments.event,
  data: {
    event_id: id,
    index,
    attachmentLabel: label || id,
  },
});

const ENTITY_TYPES = ['host', 'user', 'service', 'generic'] as const;

export const entityDraft = ({
  id,
  name,
  type,
}: {
  id: string;
  name: string;
  type: string;
}): ConversationAttachmentDraft => ({
  type: SecurityAgentBuilderAttachments.entity,
  data: {
    identifier: id,
    identifierType: (ENTITY_TYPES as readonly string[]).includes(type) ? type : 'generic',
    attachmentLabel: name,
  },
});

export const draftFromEcs = (ecsData: {
  _id?: string;
  _index?: string;
  event?: { kind?: unknown };
  kibana?: unknown;
}): ConversationAttachmentDraft | undefined => {
  const id = ecsData._id;
  if (!id) {
    return undefined;
  }
  const index = ecsData._index;
  const kibana = ecsData.kibana as { alert?: { rule?: { name?: unknown } } } | undefined;
  const label = firstString(kibana?.alert?.rule?.name) ?? id;
  const kind = ecsData.event?.kind;
  const kinds = Array.isArray(kind) ? kind : typeof kind === 'string' ? [kind] : [];
  if (kinds.includes('signal') || !index) {
    return alertDraft({ id, index, label });
  }
  return eventDraft({ id, index, label });
};
