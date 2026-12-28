/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { boundedString, schema } from '@kbn/config-schema';

/** ISO-8601-ish date strings used in Analyzer time ranges (peer: endpoint actions list). */
const DATE_STRING_MAX_LENGTH = 64;
/** Body `agentId` from the UI; empty string is valid when no agent is selected. */
const BODY_AGENT_ID_MAX_LENGTH = 256;
/** ECS / schema field names and opaque entity / event ids. */
const FIELD_OR_ID_MAX_LENGTH = 1024;
/**
 * Index pattern with optional remote cluster alias:
 * 1000-character alias + ':' + 256-character pattern (Session View / K8s Security peer).
 */
const INDEX_PATTERN_MAX_LENGTH = 1257;
/**
 * Base64url pagination cursor for related events.
 * Sized for JSON+utf8+base64url of `{timestamp, eventID}` when `eventID` is at
 * FIELD_OR_ID_MAX_LENGTH with multibyte characters (CJK worst case ~4154).
 */
const AFTER_EVENT_CURSOR_MAX_LENGTH = 8192;
/** Coarse entity type label on related-events requests. */
const ENTITY_TYPE_MAX_LENGTH = 128;
/** Elasticsearch `_id` for the entities route. */
const DOCUMENT_ID_MAX_LENGTH = 512;
/** Reporting-only threshold for the related-events filter DSL. */
const FILTER_WARN_MAX_LENGTH = 32768;

/**
 * Used to validate GET requests for a complete resolver tree.
 */
export const validateTree = {
  body: schema.object({
    /**
     * If the ancestry field is specified this field will be ignored
     *
     * If the ancestry field is specified we have a much more performant way of retrieving levels so let's not limit
     * the number of levels that come back in that scenario. We could still limit it, but what we'd likely have to do
     * is get all the levels back like we normally do with the ancestry array, bucket them together by level, and then
     * remove the levels that exceeded the requested number which seems kind of wasteful.
     */
    descendantLevels: schema.number({ defaultValue: 20, min: 0, max: 1000 }),
    descendants: schema.number({ defaultValue: 1000, min: 0, max: 10000 }),
    // if the ancestry array isn't specified allowing 200 might be too high
    ancestors: schema.number({ defaultValue: 200, min: 0, max: 10000 }),
    timeRange: schema.maybe(
      schema.object({
        from: boundedString({ maxLength: DATE_STRING_MAX_LENGTH }),
        to: boundedString({ maxLength: DATE_STRING_MAX_LENGTH }),
      })
    ),
    agentId: schema.maybe(boundedString({ maxLength: BODY_AGENT_ID_MAX_LENGTH })),
    schema: schema.object({
      // the ancestry field is optional
      ancestry: schema.maybe(boundedString({ minLength: 1, maxLength: FIELD_OR_ID_MAX_LENGTH })),
      // the agentId field is introduced because agent.id will stop being included in entity_id
      agentId: schema.maybe(boundedString({ maxLength: FIELD_OR_ID_MAX_LENGTH })),
      id: boundedString({ minLength: 1, maxLength: FIELD_OR_ID_MAX_LENGTH }),
      name: schema.maybe(boundedString({ minLength: 1, maxLength: FIELD_OR_ID_MAX_LENGTH })),
      parent: boundedString({ minLength: 1, maxLength: FIELD_OR_ID_MAX_LENGTH }),
    }),
    // only allowing strings and numbers for node IDs because Elasticsearch only allows those types for collapsing:
    // https://www.elastic.co/guide/en/elasticsearch/reference/current/collapse-search-results.html
    // We use collapsing in our Elasticsearch queries for the tree api
    nodes: schema.arrayOf(
      schema.oneOf([
        boundedString({ minLength: 1, maxLength: FIELD_OR_ID_MAX_LENGTH }),
        schema.number(),
      ]),
      {
        minSize: 1,
        maxSize: 65536,
      }
    ),
    indexPatterns: schema.arrayOf(boundedString({ maxLength: INDEX_PATTERN_MAX_LENGTH }), {
      minSize: 1,
      maxSize: 100,
    }),
    includeHits: schema.boolean({ defaultValue: false }),
  }),
};

/**
 * Used to validate POST requests for `/resolver/events` api.
 */
export const validateEvents = {
  query: schema.object({
    // keeping the max as 10k because the limit in ES for a single query is also 10k
    limit: schema.number({ defaultValue: 1000, min: 1, max: 10000 }),
    afterEvent: schema.maybe(boundedString({ maxLength: AFTER_EVENT_CURSOR_MAX_LENGTH })),
  }),
  body: schema.object({
    timeRange: schema.maybe(
      schema.object({
        from: boundedString({ maxLength: DATE_STRING_MAX_LENGTH }),
        to: boundedString({ maxLength: DATE_STRING_MAX_LENGTH }),
      })
    ),
    indexPatterns: schema.arrayOf(boundedString({ maxLength: INDEX_PATTERN_MAX_LENGTH }), {
      maxSize: 100,
    }),
    filter: schema.maybe(
      boundedString.warn({
        maxLength: FILTER_WARN_MAX_LENGTH,
        label: 'securitySolution.resolver.events.filter',
      })
    ),
    entityType: schema.maybe(boundedString({ maxLength: ENTITY_TYPE_MAX_LENGTH })),
    eventID: schema.maybe(boundedString({ maxLength: FIELD_OR_ID_MAX_LENGTH })),
    agentId: schema.maybe(boundedString({ maxLength: BODY_AGENT_ID_MAX_LENGTH })),
  }),
};

/**
 * Used to validate GET requests for 'entities'
 */
export const validateEntities = {
  query: schema.object({
    /**
     * Return the process entities related to the document w/ the matching `_id`.
     */
    _id: boundedString({ maxLength: DOCUMENT_ID_MAX_LENGTH }),
    /**
     * Indices to search in.
     */
    indices: schema.oneOf([
      schema.arrayOf(boundedString({ maxLength: INDEX_PATTERN_MAX_LENGTH }), { maxSize: 100 }),
      boundedString({ maxLength: INDEX_PATTERN_MAX_LENGTH }),
    ]),
  }),
};
