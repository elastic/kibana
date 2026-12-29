/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import type { AlertEventSeverity } from '@kbn/alerting-v2-schemas';
import type { ElasticsearchClient } from '@kbn/core/server';
import { inject, injectable } from 'inversify';
import type { BaselineExcludeWindow } from '../../../common/baseline_comparison';
import type { DetectionSignal } from '../../../common/detection_signal';
import type { IdentityEvent, IdentityMember } from '../../../common/identity';
import { DetectionEngineSystemClient } from '../engine/tokens';
import { StateConflictError } from '../errors/state_conflict_error';

type EventMember = IdentityMember &
  Pick<
    DetectionSignal['data'],
    'strategy' | 'fingerprint' | 'source_id' | 'entity' | 'title' | 'unit' | 'evidence_esql'
  > & {
    first_seen: number;
    threshold: number | null;
  };

interface EventEpisode {
  id: string;
  started_at: number;
  ended_at?: number;
}

interface ClosedEpisode extends EventEpisode {
  ended_at: number;
  members: Array<Pick<EventMember, 'group_hash' | 'first_seen'>>;
}

export interface EngineEvent extends IdentityEvent {
  space_id: string;
  members: EventMember[];
  episode: EventEpisode;
  /** Retains closed windows and their membership when the event reopens with a new episode. */
  previous_episodes?: ClosedEpisode[];
  last_reading_id?: string;
  title: string;
  summary: string;
  severity: AlertEventSeverity;
}

interface EventVersion {
  seqNo: number;
  primaryTerm: number;
}

interface StoredEvent {
  event: EngineEvent;
  version: EventVersion;
}

const EVENTS_INDEX = '.nightshift-detection_engine-events';
const PAGE_SIZE = 200;

const getDocumentId = (spaceId: string, eventId: string): string =>
  JSON.stringify([spaceId, eventId]);

/** Returns the windows in which a series was a member, including before the event reopened. */
export function getEventBaselineWindows(
  event: EngineEvent,
  groupHash: string
): BaselineExcludeWindow[] {
  return [...(event.previous_episodes ?? []), { ...event.episode, members: event.members }].flatMap(
    ({ started_at: startedAt, ended_at: to, members }) => {
      const member = members.find(({ group_hash: group }) => group === groupHash);
      if (!member) return [];
      const from = Math.max(startedAt, member.first_seen);
      return to === undefined || from < to ? [{ from, to }] : [];
    }
  );
}

/** Stores the engine's working copy of events, independently of significant event publication. */
@injectable()
export class EventStore {
  private initialization?: Promise<void>;

  constructor(@inject(DetectionEngineSystemClient) private readonly client: ElasticsearchClient) {}

  /** Reads the exact event to check whether a saved mutation has already been applied. */
  public async readById(spaceId: string, eventId: string): Promise<StoredEvent | undefined> {
    const id = getDocumentId(spaceId, eventId);
    try {
      const {
        _source: event,
        _seq_no: seqNo,
        _primary_term: primaryTerm,
      } = await this.client.get<EngineEvent>({ index: EVENTS_INDEX, id });
      if (!event || seqNo === undefined || primaryTerm === undefined) {
        throw new Error(`Incomplete working event [${id}]`);
      }
      return { event, version: { seqNo, primaryTerm } };
    } catch (error) {
      if (error instanceof errors.ResponseError && error.statusCode === 404) return undefined;
      throw error;
    }
  }

  /** Loads the run's working set, including series history needed for baselines. */
  public async read({
    spaceId,
    series,
  }: {
    spaceId: string;
    series: string[];
  }): Promise<StoredEvent[]> {
    const should: QueryDslQueryContainer[] = [{ terms: { status: ['active', 'recovering'] } }];
    if (series.length > 0) {
      should.push(
        { terms: { 'members.group_hash': series } },
        { terms: { 'previous_episodes.members.group_hash': series } }
      );
    }

    // A previous holder may have stopped after writing an event but before it was searchable.
    await this.client.indices.refresh({ index: EVENTS_INDEX, ignore_unavailable: true });
    const events: StoredEvent[] = [];
    let after: string | undefined;
    do {
      const { hits } = await this.client.search<EngineEvent>({
        index: EVENTS_INDEX,
        ignore_unavailable: true,
        allow_partial_search_results: false,
        size: PAGE_SIZE,
        seq_no_primary_term: true,
        sort: [{ event_id: 'asc' }],
        ...(after === undefined ? {} : { search_after: [after] }),
        query: {
          bool: {
            filter: [{ term: { space_id: spaceId } }],
            should,
            minimum_should_match: 1,
          },
        },
      });
      for (const hit of hits.hits) {
        const { _source: event, _seq_no: seqNo, _primary_term: primaryTerm } = hit;
        if (!event || seqNo === undefined || primaryTerm === undefined) {
          throw new Error(`Incomplete working event [${hit._id}]`);
        }
        events.push({ event, version: { seqNo, primaryTerm } });
      }
      after = hits.hits.length === PAGE_SIZE ? events.at(-1)?.event.event_id : undefined;
    } while (after !== undefined);
    return events;
  }

  /** Creates an event, or replaces it only if the caller still owns the version it read. */
  public async write(event: EngineEvent, version?: EventVersion): Promise<EventVersion> {
    if (event.status === 'inactive' && event.episode.ended_at === undefined) {
      throw new Error(`Missing episode end for inactive event [${event.event_id}]`);
    }
    this.initialization ??= this.createIndex().catch((error) => {
      this.initialization = undefined;
      throw error;
    });
    await this.initialization;

    const id = getDocumentId(event.space_id, event.event_id);
    const request = { index: EVENTS_INDEX, id, document: event };
    try {
      const result = version
        ? await this.client.index({
            ...request,
            if_seq_no: version.seqNo,
            if_primary_term: version.primaryTerm,
          })
        : await this.client.create(request);
      const { _seq_no: seqNo, _primary_term: primaryTerm } = result;
      if (seqNo === undefined || primaryTerm === undefined) {
        throw new Error(`Missing write version for working event [${id}]`);
      }
      return { seqNo, primaryTerm };
    } catch (error) {
      if (error instanceof errors.ResponseError && error.statusCode === 409) {
        throw new StateConflictError(id);
      }
      throw error;
    }
  }

  private async createIndex(): Promise<void> {
    try {
      await this.client.indices.create({
        index: EVENTS_INDEX,
        settings: { hidden: true },
        mappings: {
          dynamic: false,
          properties: {
            event_id: { type: 'keyword' },
            space_id: { type: 'keyword' },
            status: { type: 'keyword' },
            members: { properties: { group_hash: { type: 'keyword' } } },
            previous_episodes: {
              properties: { members: { properties: { group_hash: { type: 'keyword' } } } },
            },
          },
        },
      });
    } catch (error) {
      if (
        !(
          error instanceof errors.ResponseError &&
          error.body?.error?.type === 'resource_already_exists_exception'
        )
      ) {
        throw error;
      }
    }
  }
}
