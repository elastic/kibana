/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchCapabilities } from '@kbn/core-elasticsearch-server';

/**
 * Alias every read and write goes through. Writes require it, so a deleted index is an error
 * instead of being auto-created with dynamic mappings. Falls under Kibana's system index pattern
 * (`.kibana_*`), so only Kibana can write to it.
 */
export const EVENTS_INDEX = '.kibana_event_bus_events';

/** The index behind {@link EVENTS_INDEX}. */
export const EVENTS_CONCRETE_INDEX = `${EVENTS_INDEX}_1`;

/** Version of the stored-event shape, written into every event. */
export const EVENT_SCHEMA_VERSION = 1;

/** Bump on every mapping change, along with a step that updates the mappings of older indices. */
export const EVENTS_MAPPING_VERSION = 1;

/** One stored event, as written to the events index. */
export interface EventDocument {
  readonly schema_version: number;
  readonly topic: string;
  readonly publisher: string;
  readonly event_id: string;
  readonly accepted_at: string;
  /** `JSON.stringify(data)`. Text, so that arrays and scalars are stored like objects. */
  readonly data: string;
}

export const eventsMappings: estypes.MappingTypeMapping = {
  dynamic: 'strict',
  _meta: { mapping_version: EVENTS_MAPPING_VERSION },
  properties: {
    schema_version: { type: 'integer' },
    topic: { type: 'keyword' },
    publisher: { type: 'keyword' },
    event_id: { type: 'keyword' },
    accepted_at: { type: 'date' },
    data: { type: 'keyword', index: false, doc_values: false },
  },
};

/**
 * Consumers order events by `_seq_no`, which is only a total order within one shard. The index
 * must keep a single primary shard for its whole life. Serverless rejects the shard and replica
 * settings, and gives new indices a single primary shard.
 */
export const getEventsSettings = ({
  serverless,
}: ElasticsearchCapabilities): estypes.IndicesIndexSettings =>
  serverless
    ? { hidden: true }
    : { number_of_shards: 1, auto_expand_replicas: '0-1', hidden: true };
