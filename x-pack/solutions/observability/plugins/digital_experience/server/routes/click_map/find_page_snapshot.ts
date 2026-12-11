/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SearchHit } from '@elastic/elasticsearch/lib/api/types';
import type { JsonObject } from '@kbn/utility-types';
import { hrefMatchesPage, type ClickMapSnapshot } from '../../../common/click_map';
import { attributeString } from '../sessions/event_fields';
import { groupByEvent, isComplete, toEvent, toRecord } from '../sessions/replay_events';
import type { ReplayRecord } from '../sessions/replay_events';

const RRWEB_FULL_SNAPSHOT = 2;
const RRWEB_META = 4;

const dataOf = (event: JsonObject): JsonObject | null => {
  const { data } = event;
  return typeof data === 'object' && data !== null && !Array.isArray(data) ? data : null;
};

/** The events of each session, as its complete records read them, in recording order. */
export const eventsBySession = (hits: Array<SearchHit<unknown>>): Map<string, JsonObject[]> => {
  const records = new Map<string, ReplayRecord[]>();
  for (const hit of hits) {
    const sessionId = hit.fields ? attributeString(hit.fields, 'session.id') : null;
    const record = toRecord(hit);
    if (sessionId && record) {
      records.set(sessionId, [...(records.get(sessionId) ?? []), record]);
    }
  }
  return new Map(
    [...records].map(([sessionId, sessionRecords]) => [
      sessionId,
      groupByEvent(sessionRecords)
        .filter(isComplete)
        .flatMap((group) => {
          const read = toEvent(group);
          return read ? [read.event] : [];
        }),
    ])
  );
};

/**
 * The first session of `sessionIds` that recorded `pagePath`: its Meta event of that page and the
 * FullSnapshot that follows it, with the viewport the Meta gives. `null` when none did.
 */
export const findPageSnapshot = (
  eventsOf: Map<string, JsonObject[]>,
  sessionIds: string[],
  pagePath: string
): ClickMapSnapshot | null => {
  for (const sessionId of sessionIds) {
    const events = eventsOf.get(sessionId) ?? [];
    for (let i = 0; i < events.length; i++) {
      const meta = events[i];
      const data = meta.type === RRWEB_META ? dataOf(meta) : null;
      if (
        data &&
        typeof data.href === 'string' &&
        typeof data.width === 'number' &&
        typeof data.height === 'number' &&
        data.width > 0 &&
        data.height > 0 &&
        hrefMatchesPage(data.href, pagePath)
      ) {
        const snapshot = events.slice(i + 1).find(({ type }) => type === RRWEB_FULL_SNAPSHOT);
        if (snapshot) {
          return {
            sessionId,
            viewport: { width: data.width, height: data.height },
            events: [meta, snapshot],
          };
        }
      }
    }
  }
  return null;
};
