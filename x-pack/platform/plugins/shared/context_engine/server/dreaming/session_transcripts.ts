/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionError } from '@kbn/workflows/server';
import type { DreamingMemory } from '../../common/step_types/dreaming_memory';
import { toIsoDate } from '../../common/validation';
import { MISSING_SEQ } from '../session_events/service';
import type {
  SessionEventPosition,
  SessionEventsService,
  StoredSessionEvent,
} from '../session_events/types';
import { SESSION_TURN_ID_PREFIX } from './ids';
import { estimateTokens } from './transcript_batches';
import {
  MAX_TEXT_PART_CHARS,
  MAX_TOOL_ARGUMENTS_CHARS,
  MAX_TOOL_RESULT_CHARS,
  capRound,
  truncate,
} from './transcript_text';

export const SESSION_TURN_TYPE = 'session.turn';

export const TURN_LOAD_CONCURRENCY = 10;
export const MAX_TURN_EVENTS = 1000;

export interface SessionTurn {
  sessionId: string;
  turnId: string;
  endedAt: string;
  events: StoredSessionEvent[];
}

const turnKey = (sessionId: string, turnId: string): string => `${sessionId}\u0000${turnId}`;

const asText = (value: unknown): string =>
  typeof value === 'string' ? value : value === undefined ? '' : JSON.stringify(value);

const renderEvent = ({ raw }: StoredSessionEvent): string[] => {
  switch (raw.type) {
    case 'user':
      return raw.content.trim()
        ? [`User: ${truncate(raw.content.trim(), MAX_TEXT_PART_CHARS)}`]
        : [];
    case 'assistant': {
      const lines = raw.content?.trim()
        ? [`Assistant: ${truncate(raw.content.trim(), MAX_TEXT_PART_CHARS)}`]
        : [];
      for (const call of raw.tool_calls ?? []) {
        lines.push(
          `Assistant called ${call.name}: ${truncate(asText(call.args), MAX_TOOL_ARGUMENTS_CHARS)}`
        );
      }
      return lines;
    }
    case 'tool':
      return [
        `Tool result (${raw.tool_name}${raw.status === 'failed' ? ', failed' : ''}): ${truncate(
          asText(raw.result),
          MAX_TOOL_RESULT_CHARS
        )}`,
      ];
    default:
      return [];
  }
};

/**
 * Builds the transcript of one turn from its user, assistant and tool events. Reasoning and meta
 * events are left out. Returns undefined when nobody said anything in the turn.
 */
export const buildTurnTranscript = (events: readonly StoredSessionEvent[]): string | undefined => {
  const spoken = events.some(
    ({ raw }) =>
      (raw.type === 'user' && raw.content.trim().length > 0) ||
      (raw.type === 'assistant' && !!raw.content?.trim())
  );
  const lines = events.flatMap(renderEvent);
  return spoken && lines.length > 0 ? capRound(lines.join('\n')) : undefined;
};

/** When the last event of a turn happened (`event_at`), which for an imported turn is not when it was saved. */
const latestEventAt = (events: readonly StoredSessionEvent[]): string | undefined =>
  events.reduce<string | undefined>((latest, { event_at: eventAt }) => {
    // Dates share one UTC form, so the later one is the greater string. An unreadable `event_at` is skipped.
    const date = toIsoDate(eventAt);
    return date !== undefined && (latest === undefined || date > latest) ? date : latest;
  }, undefined);

export const toMemory = (
  { sessionId, turnId, endedAt, events }: SessionTurn,
  transcript: string,
  spaceId: string
): DreamingMemory => {
  const occurredAt = latestEventAt(events);
  return {
    id: `${SESSION_TURN_ID_PREFIX}${sessionId}/${turnId}`,
    type: SESSION_TURN_TYPE,
    title: `Agent conversation, turn ending ${occurredAt ?? endedAt}`,
    content: transcript,
    updated_at: endedAt,
    ...(occurredAt && { occurred_at: occurredAt }),
    attributes: { 'session.id': sessionId, 'session.turn_id': turnId },
    permissions: { kibana: { privileges: [{ space: spaceId }] } },
  };
};

type AfterPosition = Pick<SessionEventPosition, 'sessionId' | 'seq' | 'eventId'>;

/** The cursor of a read that stopped after an event: where the next read continues. */
export const encodeAfter = ({ sessionId, seq, eventId }: AfterPosition): string =>
  JSON.stringify([sessionId, seq, eventId]);

/** Reads a cursor back. One saved without a `seq` restarts its session, so no event is skipped. */
export const decodeAfter = (after: string): AfterPosition | undefined => {
  try {
    const parsed: unknown = JSON.parse(after);
    if (!Array.isArray(parsed) || typeof parsed[0] !== 'string') {
      return undefined;
    }
    if (parsed.length === 2 && typeof parsed[1] === 'string') {
      return { sessionId: parsed[0], seq: MISSING_SEQ, eventId: '' };
    }
    return parsed.length === 3 && Number.isSafeInteger(parsed[1]) && typeof parsed[2] === 'string'
      ? { sessionId: parsed[0], seq: parsed[1], eventId: parsed[2] }
      : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Loads the whole turn of each listed event, up to its first 1000 events. A turn with an event
 * saved after `until` may still be running, so it is left for a later read, which finds that event.
 */
const loadSettledTurns = async (
  sessionEvents: SessionEventsService,
  space: string,
  aiIndexId: string,
  positions: SessionEventPosition[],
  until: string
): Promise<SessionTurn[]> => {
  const pairs = new Map<string, { sessionId: string; turnId: string }>();
  for (const { sessionId, turnId } of positions) {
    pairs.set(turnKey(sessionId, turnId), { sessionId, turnId });
  }
  const refs = [...pairs.values()];
  const untilMs = Date.parse(until);
  const turns: SessionTurn[] = [];
  for (let start = 0; start < refs.length; start += TURN_LOAD_CONCURRENCY) {
    const loaded = await Promise.all(
      refs.slice(start, start + TURN_LOAD_CONCURRENCY).map(async ({ sessionId, turnId }) => ({
        sessionId,
        turnId,
        events: await sessionEvents.getTurn({
          space,
          aiIndexId,
          sessionId,
          turnId,
          limit: MAX_TURN_EVENTS,
        }),
      }))
    );
    for (const { sessionId, turnId, events } of loaded) {
      if (
        events.length > 0 &&
        events.every((event) => Date.parse(event['@timestamp']) <= untilMs)
      ) {
        turns.push({
          sessionId,
          turnId,
          endedAt: events.reduce(
            (latest, event) => (event['@timestamp'] > latest ? event['@timestamp'] : latest),
            events[0]['@timestamp']
          ),
          events,
        });
      }
    }
  }
  return turns;
};

/**
 * Reads the turns of an AI index's session events since the cursor as transcripts, oldest first.
 * When `size` or `maxTokens` cuts the read, the cursor stops before the first event of a turn
 * left out, so the next read starts there.
 */
export const readSessionTranscripts = async ({
  sessionEvents,
  spaceId,
  aiIndexId,
  since,
  after,
  until,
  size,
  maxTokens = Infinity,
}: {
  sessionEvents: SessionEventsService;
  spaceId: string;
  aiIndexId: string;
  since: string;
  after?: string;
  until: string;
  /** The most events one read looks at. */
  size: number;
  /** The read stops before its transcripts exceed this many estimated tokens. */
  maxTokens?: number;
}): Promise<{
  memories: DreamingMemory[];
  resume_from: string;
  resume_after?: string;
  skipped: number;
}> => {
  const afterEvent = after ? decodeAfter(after) : undefined;
  if (after && !afterEvent) {
    throw new ExecutionError({
      type: 'ValidationError',
      message:
        "'after' must be the resume_after of an earlier read: a JSON array of session id, seq and event id",
      retryable: false,
    });
  }
  if (Date.parse(until) <= Date.parse(since)) {
    return { memories: [], resume_from: since, ...(after && { resume_after: after }), skipped: 0 };
  }

  const positions = await sessionEvents.listEvents({
    space: spaceId,
    aiIndexId,
    since,
    ...(afterEvent && { after: afterEvent }),
    until,
    size,
  });
  const full = positions.length === size;
  const turns = await loadSettledTurns(sessionEvents, spaceId, aiIndexId, positions, until);

  const memories: Array<{ key: string; memory: DreamingMemory }> = [];
  const left = new Set<string>();
  let skipped = 0;
  let tokens = 0;
  for (const turn of turns) {
    const transcript = buildTurnTranscript(turn.events);
    if (transcript === undefined) {
      skipped++;
      continue;
    }
    const memory = toMemory(turn, transcript, spaceId);
    const memoryTokens = estimateTokens(memory);
    if (memories.length > 0 && tokens + memoryTokens > maxTokens) {
      turns
        .slice(turns.indexOf(turn))
        .forEach((rest) => left.add(turnKey(rest.sessionId, rest.turnId)));
      break;
    }
    memories.push({ key: turnKey(turn.sessionId, turn.turnId), memory });
    tokens += memoryTokens;
  }

  // A turn with events saved after the last event of a full read is still going: its later events
  // are listed by a later read, which loads the whole turn, so this read leaves it out.
  const continuing = new Set<string>();
  if (full) {
    const { savedAt } = positions[positions.length - 1];
    turns
      .filter(({ events }) => events.some((event) => event['@timestamp'] > savedAt))
      .forEach((turn) => continuing.add(turnKey(turn.sessionId, turn.turnId)));
  }

  // The next read starts at the first listed event of a turn left out, so every turn with an event
  // listed from there on is left out too, or the next read would read it again.
  const keyAt = ({ sessionId, turnId }: SessionEventPosition) => turnKey(sessionId, turnId);
  const held = new Set(left);
  for (let first = positions.findIndex((p) => held.has(keyAt(p))); first !== -1;) {
    const heldBefore = held.size;
    positions.slice(first).forEach((p) => held.add(keyAt(p)));
    if (held.size === heldBefore) {
      break;
    }
    first = positions.findIndex((p) => held.has(keyAt(p)));
  }
  // A read that would hold back its first event could not advance: it returns what it found.
  const leftOut = positions.findIndex((p) => held.has(keyAt(p))) === 0 ? left : held;
  const kept = memories
    .filter(({ key }) => !leftOut.has(key) && !continuing.has(key))
    .map(({ memory }) => memory);

  const firstLeft = positions.findIndex((p) => leftOut.has(keyAt(p)));
  const stoppedAt =
    firstLeft !== -1
      ? positions[firstLeft - 1]
      : full
        ? positions[positions.length - 1]
        : undefined;
  return {
    memories: kept,
    ...(stoppedAt
      ? { resume_from: stoppedAt.savedAt, resume_after: encodeAfter(stoppedAt) }
      : { resume_from: until }),
    skipped,
  };
};
