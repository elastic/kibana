/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IScopedClusterClient } from '@kbn/core/server';
import type { AlertsClient } from '@kbn/rule-registry-plugin/server';
import type { JsonObject, JsonValue } from '@kbn/utility-types';
import { expandDottedObject } from '../../../../../common/utils/expand_dotted';
import { parseFilterQuery } from '../../../../utils/serialized_query';
import type { SafeResolverEvent } from '../../../../../common/endpoint/types';
import type { PaginationBuilder } from '../utils/pagination';
import { BaseResolverQuery } from '../tree/queries/base';
import type { ResolverQueryParams } from '../tree/queries/base';
import { createEventKindFilter } from '../utils/event_kind_filters';

const UNSAFE_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
const SEGMENT_CACHE_MAX_SIZE = 5000;
// Field names come from ingested documents. A longer key is kept as it is, which bounds the cache
// and the nesting depth.
const MAX_EXPANDED_KEY_LENGTH = 256;
const segmentCache = new Map<string, string[] | null>();

const hasOwn = (record: Record<string, unknown>, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(record, key);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

// Returns `null` when a segment names an object prototype property.
const getSegments = (key: string): string[] | null => {
  const cached = segmentCache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const segments = key.split('.');
  const result = segments.some((segment) => UNSAFE_SEGMENTS.has(segment)) ? null : segments;
  if (segmentCache.size >= SEGMENT_CACHE_MAX_SIZE) {
    segmentCache.clear();
  }
  segmentCache.set(key, result);
  return result;
};

const needsExpansion = (source: Record<string, unknown>): boolean =>
  Object.keys(source).some((key) => key.includes('.'));

const expandWithHelper = (source: Record<string, unknown>): Record<string, unknown> => {
  const longKeys = Object.keys(source).filter((key) => key.length > MAX_EXPANDED_KEY_LENGTH);
  if (longKeys.length === 0) {
    return expandDottedObject(source) as Record<string, unknown>;
  }
  const expanded = expandDottedObject(
    Object.fromEntries(
      Object.entries(source).filter(([key]) => key.length <= MAX_EXPANDED_KEY_LENGTH)
    )
  ) as Record<string, unknown>;
  for (const key of longKeys) {
    expanded[key] = source[key];
  }
  return expanded;
};

// Objects in `owned` were created here. Any other object belongs to the hit and is copied before it
// is written to. Returns `null` when the path runs through a value that is not a plain object.
const descend = (
  current: Record<string, unknown>,
  segment: string,
  owned: Set<unknown>
): Record<string, unknown> | null => {
  const existing = hasOwn(current, segment) ? current[segment] : {};
  if (!isPlainObject(existing)) {
    return null;
  }
  if (owned.has(existing)) {
    return existing;
  }
  const next = { ...existing };
  owned.add(next);
  current[segment] = next;
  return next;
};

// Returns `false` for a key it cannot place the way `expandDottedObject` would: a bracket key, an
// unsafe segment, or a leaf that another key already wrote.
const placeKey = (
  result: Record<string, unknown>,
  owned: Set<unknown>,
  key: string,
  value: unknown
): boolean => {
  if (key.length > MAX_EXPANDED_KEY_LENGTH) {
    result[key] = value;
    return true;
  }
  const segments = key.includes('[') || key.includes(']') ? null : getSegments(key);
  if (segments === null) {
    return false;
  }
  let current: Record<string, unknown> | null = result;
  const lastIndex = segments.length - 1;
  for (let i = 0; i < lastIndex && current !== null; i++) {
    current = descend(current, segments[i], owned);
  }
  if (current === null || hasOwn(current, segments[lastIndex])) {
    return false;
  }
  current[segments[lastIndex]] = value;
  return true;
};

// Expands dotted top-level keys in a single pass. A key it cannot place sends the whole document to
// `expandDottedObject`, so top-level keys always expand the way that helper expands them.
const expandSource = (source: Record<string, unknown>): Record<string, unknown> => {
  const result: Record<string, unknown> = {};
  const owned = new Set<unknown>();
  const placedAll = Object.keys(source).every((key) => placeKey(result, owned, key, source[key]));
  return placedAll ? result : expandWithHelper(source);
};

/**
 * Returns a hit as a resolver event in the nested shape the client and the pagination cursor expect.
 */
const toResolverEvent = (hit: {
  _id?: string;
  _index: string;
  _source?: object;
}): SafeResolverEvent => {
  const source = (hit._source ?? {}) as Record<string, unknown>;
  return {
    ...(needsExpansion(source) ? expandSource(source) : source),
    _id: hit._id,
    _index: hit._index,
  } as SafeResolverEvent;
};

/**
 * Builds a query for retrieving events.
 */
export class EventsQuery extends BaseResolverQuery {
  readonly pagination: PaginationBuilder;

  constructor({
    indexPatterns,
    timeRange,
    isInternalRequest,
    pagination,
    shouldExcludeColdAndFrozenTiers,
    agentId,
  }: ResolverQueryParams & { pagination: PaginationBuilder }) {
    super({
      indexPatterns,
      timeRange,
      isInternalRequest,
      shouldExcludeColdAndFrozenTiers,
      agentId,
    });
    this.pagination = pagination;
  }

  private query(filters: JsonObject[]): JsonObject {
    return {
      query: {
        bool: {
          filter: [
            ...filters,
            ...this.getRangeFilter(),
            ...this.getColdAndFrozenTierFilter(),
            createEventKindFilter(),
          ],
        },
      },
      ...this.pagination.buildQueryFields('event.id', 'desc'),
    };
  }

  private alertDetailQuery(id?: JsonValue): { query: object; index: string } {
    return {
      query: {
        bool: {
          filter: [
            {
              term: { 'event.id': id },
            },
            ...this.getRangeFilter(),
            ...this.getColdAndFrozenTierFilter(),
          ],
        },
      },
      index:
        typeof this.indexPatterns === 'string' ? this.indexPatterns : this.indexPatterns.join(','),
      ...this.pagination.buildQueryFields('event.id', 'desc'),
    };
  }

  private alertsForProcessQuery(
    id?: JsonValue,
    agentId?: string
  ): { query: object; index: string } {
    return {
      query: {
        bool: {
          filter: [
            {
              term: { 'process.entity_id': id },
            },
            ...(this.schema.agentId && agentId ? [{ term: { 'agent.id': agentId } }] : []),
            ...this.getRangeFilter(),
            ...this.getColdAndFrozenTierFilter(),
          ],
        },
      },
      index:
        typeof this.indexPatterns === 'string' ? this.indexPatterns : this.indexPatterns.join(','),
      ...this.pagination.buildQueryFields('event.id', 'desc'),
    };
  }

  private buildSearch(filters: JsonObject[]) {
    return {
      body: this.query(filters),
      index: this.indexPatterns,
      allow_partial_search_results: true,
    };
  }

  private static buildFilters(filter: string | undefined): JsonObject[] {
    if (filter === undefined) {
      return [];
    }

    return [parseFilterQuery(filter)];
  }

  /**
   * Will search ES using a filter for normal events associated with a process, or an entity type and event id for alert events.
   *
   * @param client a client for searching ES
   * @param filter an optional string representation of a raw Elasticsearch clause for filtering the results
   */
  async search(
    client: IScopedClusterClient,
    body: { filter?: string; eventID?: string; entityType?: string; agentId?: string },
    alertsClient: AlertsClient
  ): Promise<SafeResolverEvent[]> {
    if (body.filter) {
      const parsedFilters = EventsQuery.buildFilters(body.filter);
      const response = await client.asCurrentUser.search<SafeResolverEvent>(
        this.buildSearch(parsedFilters)
      );
      return response.hits.hits.map(toResolverEvent);
    } else {
      const { eventID, entityType, agentId } = body;
      if (entityType === 'alertDetail') {
        const response = await alertsClient.find(this.alertDetailQuery(eventID));
        return response.hits.hits.map(toResolverEvent);
      } else {
        const response = await alertsClient.find(this.alertsForProcessQuery(eventID, agentId));
        return response.hits.hits.map(toResolverEvent);
      }
    }
  }
}
