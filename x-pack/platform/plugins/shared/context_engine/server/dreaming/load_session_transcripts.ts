/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DreamingMemory } from '../../common/step_types/dreaming_memory';
import type { SessionTurnRef } from '../../common/step_types/load_session_transcripts';
import type { SessionEventsService } from '../session_events/types';
import {
  MAX_TURN_EVENTS,
  TURN_LOAD_CONCURRENCY,
  buildTurnTranscript,
  toMemory,
} from './session_transcripts';
import { splitRound } from './transcript_batches';

const turnKey = ({ session_id: sessionId, turn_id: turnId }: SessionTurnRef): string =>
  `${sessionId}\u0000${turnId}`;

/**
 * Rebuilds the transcripts of the turns of one batch, in the order given: a turn as one transcript,
 * or the parts of a long turn the reference names, split as `batchByConversation` split it. A
 * turn without anything said in it, or without events, is left out.
 */
export const loadSessionTranscripts = async ({
  sessionEvents,
  spaceId,
  aiIndexId,
  turns,
  batchTokens,
}: {
  sessionEvents: SessionEventsService;
  spaceId: string;
  aiIndexId: string;
  turns: SessionTurnRef[];
  batchTokens: number;
}): Promise<DreamingMemory[]> => {
  const distinct = [...new Map(turns.map((turn) => [turnKey(turn), turn])).values()];
  const memories = new Map<string, DreamingMemory>();
  for (let start = 0; start < distinct.length; start += TURN_LOAD_CONCURRENCY) {
    await Promise.all(
      distinct
        .slice(start, start + TURN_LOAD_CONCURRENCY)
        .map(async ({ session_id: sessionId, turn_id: turnId, ...ref }) => {
          const events = await sessionEvents.getTurn({
            space: spaceId,
            aiIndexId,
            sessionId,
            turnId,
            limit: MAX_TURN_EVENTS,
          });
          const transcript = buildTurnTranscript(events);
          if (events.length === 0 || transcript === undefined) {
            return;
          }
          const endedAt = events.reduce(
            (latest, event) => (event['@timestamp'] > latest ? event['@timestamp'] : latest),
            events[0]['@timestamp']
          );
          memories.set(
            turnKey({ session_id: sessionId, turn_id: turnId, ...ref }),
            toMemory({ sessionId, turnId, endedAt, events }, transcript, spaceId)
          );
        })
    );
  }

  return turns.flatMap((turn) => {
    const memory = memories.get(turnKey(turn));
    if (!memory) {
      return [];
    }
    const parts = splitRound(memory, batchTokens);
    return parts.slice(turn.parts?.from ?? 0, turn.parts?.to ?? parts.length);
  });
};
