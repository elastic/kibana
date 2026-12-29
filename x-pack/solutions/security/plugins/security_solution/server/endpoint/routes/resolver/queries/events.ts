/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IScopedClusterClient } from '@kbn/core/server';
import type { AlertsClient } from '@kbn/rule-registry-plugin/server';
import type { JsonObject, JsonValue } from '@kbn/utility-types';
import { expandFlatSource } from '../../../../../common/utils/expand_flat_source';
import { parseFilterQuery } from '../../../../utils/serialized_query';
import type { SafeResolverEvent } from '../../../../../common/endpoint/types';
import type { PaginationBuilder } from '../utils/pagination';
import { BaseResolverQuery } from '../tree/queries/base';
import type { ResolverQueryParams } from '../tree/queries/base';
import { createEventKindFilter } from '../utils/event_kind_filters';

/**
 * Returns a hit as a resolver event in the nested shape the client and the pagination cursor expect.
 */
const toResolverEvent = (hit: {
  _id?: string;
  _index: string;
  _source?: object;
}): SafeResolverEvent => {
  return {
    ...expandFlatSource((hit._source ?? {}) as Record<string, unknown>),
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
      ignore_unavailable: true,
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
