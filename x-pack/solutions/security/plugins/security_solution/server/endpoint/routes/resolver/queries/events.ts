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
const segmentCache = new Map<string, string[] | null>();

const hasOwn = (record: Record<string, unknown>, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(record, key);

/**
 * Splits a dotted key into path segments. Returns `null` when the key has a segment that the single
 * pass expansion does not handle (an empty segment, or one that names an object prototype property).
 * Field names come from ingested documents, so the result is cached with a bounded size.
 */
const getSegments = (key: string): string[] | null => {
  const cached = segmentCache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const segments = key.split('.');
  const result = segments.some((segment) => segment === '' || UNSAFE_SEGMENTS.has(segment))
    ? null
    : segments;
  if (segmentCache.size >= SEGMENT_CACHE_MAX_SIZE) {
    segmentCache.clear();
  }
  segmentCache.set(key, result);
  return result;
};

const needsExpansion = (source: Record<string, unknown>): boolean =>
  Object.keys(source).some((key) => key.includes('.') || key.includes('[') || key.includes(']'));

/**
 * Expands a `_source` with dotted top-level keys (what a `logsdb_columnar` index returns) into nested
 * objects in a single pass. Anything it cannot place exactly as `expandDottedObject` would, such as
 * a bracket key, an unsafe segment, or two keys that write to the same path, falls back to
 * `expandDottedObject` for the whole document, so the output always matches that helper.
 */
const expandSource = (source: Record<string, unknown>): Record<string, unknown> => {
  const result: Record<string, unknown> = {};
  const assignedValues = new Set<unknown>();

  for (const key of Object.keys(source)) {
    if (key.includes('[') || key.includes(']')) {
      return expandDottedObject(source) as Record<string, unknown>;
    }
    const segments = getSegments(key);
    if (segments === null) {
      return expandDottedObject(source) as Record<string, unknown>;
    }
    let current = result;
    const lastIndex = segments.length - 1;
    for (let i = 0; i < lastIndex; i++) {
      const segment = segments[i];
      if (!hasOwn(current, segment)) {
        const created: Record<string, unknown> = {};
        current[segment] = created;
        current = created;
      } else {
        const existing = current[segment];
        if (existing === null || typeof existing !== 'object' || assignedValues.has(existing)) {
          return expandDottedObject(source) as Record<string, unknown>;
        }
        current = existing as Record<string, unknown>;
      }
    }
    const last = segments[lastIndex];
    if (hasOwn(current, last)) {
      return expandDottedObject(source) as Record<string, unknown>;
    }
    const value = source[key];
    if (value !== null && typeof value === 'object') {
      assignedValues.add(value);
    }
    current[last] = value;
  }
  return result;
};

/**
 * Returns a hit as a resolver event in the nested shape the client and the pagination cursor expect.
 * A `logsdb_columnar` index returns `_source` as flat dotted keys, so those are expanded. A `_source`
 * with no dotted top-level key is returned unchanged.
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
