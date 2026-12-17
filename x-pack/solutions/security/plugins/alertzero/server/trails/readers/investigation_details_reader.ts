/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConversationPublicClient } from '@kbn/agent-builder-server';
import type { Logger } from '@kbn/core/server';
import { TRAIL_INVESTIGATION_BOUNDS, TRAIL_NODE_UNAVAILABLE_REASONS } from '@kbn/alertzero-common';
import type {
  TrailInvestigationEvent,
  TrailNodeUnavailableReasonCode,
} from '@kbn/alertzero-common';
import { cutText } from './cut_text';
import { isForbidden } from './error_status';

const { maxInvestigations, maxEntities, maxEvents, maxEventTextLength, maxToolNames } =
  TRAIL_INVESTIGATION_BOUNDS;

/** The type of the hidden attachment the impact tool writes; its current version lists the affected entities. */
const IMPACT_ATTACHMENT_TYPE = 'investigation_impact';

export type InvestigationDetails =
  | {
      status: 'ok';
      entities: Array<{ id: string; name?: string; type?: string }>;
      /** How many events of the carried kinds the conversation holds, not only the ones in `events`. */
      eventCount: number;
      /** The latest events, oldest first. */
      events: TrailInvestigationEvent[];
    }
  | { status: 'unavailable'; reason: TrailNodeUnavailableReasonCode };

interface Entity {
  id: string;
  name?: string;
  type?: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Text from a conversation is plain text: a non-empty string is cut to the text cap (no entity, name,
 * author or tool name is longer), anything else is none. The characters are left as they are.
 */
const toText = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? cutText(value, maxEventTextLength) : undefined;

/** The first line that has something on it, cut; a text of blank lines only is none. */
const toFirstLine = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const line = value.split(/\r\n|\r|\n/).find((candidate) => candidate.trim().length > 0);
  return line === undefined ? undefined : cutText(line, maxEventTextLength);
};

const toEntity = (value: unknown): Entity | undefined => {
  if (!isRecord(value)) return undefined;
  const id = toText(value.id);
  if (id === undefined) return undefined;
  const name = toText(value.name);
  const type = toText(value.type);
  return { id, ...(name === undefined ? {} : { name }), ...(type === undefined ? {} : { type }) };
};

/** A soft-deleted attachment has `active === false`; one with no mark is active, as the conversations client counts it. */
const isInactive = (attachment: unknown): boolean =>
  isRecord(attachment) && attachment.active === false;

/** The entities of the current version of the impact attachment; a missing or malformed piece is none. */
const parseEntities = (attachments: unknown[]): Entity[] => {
  const impact = attachments.find(
    (attachment) =>
      isRecord(attachment) && attachment.type === IMPACT_ATTACHMENT_TYPE && !isInactive(attachment)
  );
  if (!isRecord(impact) || !Array.isArray(impact.versions)) return [];
  const current = impact.versions.find(
    (version) => isRecord(version) && version.version === impact.current_version
  );
  if (!isRecord(current) || !isRecord(current.data) || !Array.isArray(current.data.entities)) {
    return [];
  }

  const entities: Entity[] = [];
  const seenIds = new Set<string>();
  for (const candidate of current.data.entities) {
    if (entities.length === maxEntities) break;
    const entity = toEntity(candidate);
    if (entity === undefined || seenIds.has(entity.id)) continue;
    seenIds.add(entity.id);
    entities.push(entity);
  }
  return entities;
};

/** Who wrote an event: the actor's full name, else its user name. */
const toAuthor = (actor: unknown): string | undefined => {
  if (!isRecord(actor)) return undefined;
  return toText(actor.full_name) ?? toText(actor.username);
};

/** The `tool_call` steps of a round; a step of another type or with no tool id is skipped. */
const toToolNames = (steps: unknown): string[] => {
  if (!Array.isArray(steps)) return [];
  const names: string[] = [];
  for (const step of steps) {
    if (names.length === maxToolNames) break;
    if (!isRecord(step) || step.type !== 'tool_call') continue;
    const name = toText(step.tool_id);
    if (name !== undefined) names.push(name);
  }
  return names;
};

interface ParsedEvent {
  /** Milliseconds since the epoch, to put the events in time order. */
  at: number;
  event: TrailInvestigationEvent;
}

const toParsedEvent = (
  value: unknown,
  attachmentsById: Map<string, Record<string, unknown>>
): ParsedEvent | undefined => {
  if (!isRecord(value) || !isRecord(value.data)) return undefined;
  const { id: rawId, type, created_at: createdAt, actor, data } = value;
  const id = toText(rawId);
  if (id === undefined || typeof createdAt !== 'string') return undefined;
  const at = Date.parse(createdAt);
  if (Number.isNaN(at)) return undefined;
  const time = new Date(at).toISOString();

  if (type === 'user_message' || type === 'agent_message') {
    const text = toFirstLine(data.message);
    if (text === undefined) return undefined;
    const author = toAuthor(actor);
    return {
      at,
      event: { id, kind: 'message', time, ...(author === undefined ? {} : { author }), text },
    };
  }

  if (type === 'execution_terminated') {
    const { outcome } = data;
    const response =
      isRecord(outcome) && outcome.type === 'responded' && isRecord(outcome.response)
        ? outcome.response
        : undefined;
    const text = toFirstLine(response?.message);
    const tools = toToolNames(data.steps);
    return {
      at,
      event: {
        id,
        kind: 'agent_round',
        time,
        ...(text === undefined ? {} : { text }),
        ...(tools.length === 0 ? {} : { tools }),
      },
    };
  }

  if (type === 'attachment_added') {
    const { attachment_id: attachmentId } = data;
    if (typeof attachmentId !== 'string') return undefined;
    const attachment = attachmentsById.get(attachmentId);
    if (data.hidden === true || attachment?.hidden === true || isInactive(attachment)) {
      return undefined;
    }
    const attachmentType = toText(attachment?.type) ?? toText(data.attachment_type);
    if (attachmentType === undefined) return undefined;
    const text = toFirstLine(attachment?.description) ?? toFirstLine(data.description);
    return {
      at,
      event: {
        id,
        kind: 'attachment',
        time,
        attachmentType,
        ...(text === undefined ? {} : { text }),
      },
    };
  }

  return undefined;
};

const parseEvents = (
  events: unknown[],
  attachments: unknown[]
): { eventCount: number; events: TrailInvestigationEvent[] } => {
  const attachmentsById = new Map<string, Record<string, unknown>>();
  for (const attachment of attachments) {
    if (isRecord(attachment) && typeof attachment.id === 'string') {
      attachmentsById.set(attachment.id, attachment);
    }
  }

  const parsed: ParsedEvent[] = [];
  for (const event of events) {
    const mapped = toParsedEvent(event, attachmentsById);
    if (mapped !== undefined) parsed.push(mapped);
  }
  // A stable sort: events recorded at the same time keep the order they were stored in.
  const inTimeOrder = [...parsed].sort((a, b) => a.at - b.at);
  return {
    eventCount: inTimeOrder.length,
    events: inTimeOrder.slice(-maxEvents).map(({ event }) => event),
  };
};

/** The entities and events of a conversation as the client returned it; a malformed piece leaves out only itself. */
const parseDetails = (conversation: unknown): InvestigationDetails => {
  const source = isRecord(conversation) ? conversation : {};
  const attachments = Array.isArray(source.attachments) ? source.attachments : [];
  const events = Array.isArray(source.events) ? source.events : [];
  return {
    status: 'ok',
    entities: parseEntities(attachments),
    ...parseEvents(events, attachments),
  };
};

const unavailable = (reason: TrailNodeUnavailableReasonCode): InvestigationDetails => ({
  status: 'unavailable',
  reason,
});

/**
 * The entities and the activity of Investigations, read with the caller's own conversations client:
 * one `get` per distinct id, in parallel, for at most `maxInvestigations` of them (the first ones in the
 * given order; the rest are `investigation_details_not_loaded` without a read). Never throws: a `get`
 * that fails or is refused makes only that id `unavailable`, and the trail still renders. The error
 * text is logged, the conversation content is not.
 */
export const readInvestigationDetails = async (
  conversations: ConversationPublicClient,
  ids: string[],
  logger: Logger
): Promise<Map<string, InvestigationDetails>> => {
  const distinctIds = [...new Set(ids)];
  const loadedIds = distinctIds.slice(0, maxInvestigations);

  const read = async (id: string): Promise<InvestigationDetails> => {
    try {
      return parseDetails(await conversations.get(id));
    } catch (error) {
      logger.warn(
        isForbidden(error)
          ? `Trail: not allowed to read the details of Investigation ${id}: ${error}`
          : `Trail: could not read the details of Investigation ${id}: ${error}`
      );
      return unavailable(TRAIL_NODE_UNAVAILABLE_REASONS.investigationDetailsUnreadable);
    }
  };

  const loaded = await Promise.all(loadedIds.map(read));
  const details = new Map<string, InvestigationDetails>();
  distinctIds.forEach((id, index) => {
    details.set(
      id,
      index < loadedIds.length
        ? loaded[index]
        : unavailable(TRAIL_NODE_UNAVAILABLE_REASONS.investigationDetailsNotLoaded)
    );
  });
  return details;
};
