/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** A relationship held by an entity, pointing at a target entity. */
export interface Relationship {
  readonly entityId: string;
  readonly kind: string;
  readonly targetEntityId: string;
}

export interface RelationshipsReader {
  /** Every relationship whose target is one of these entities, a page at a time. */
  readonly relationshipsInto: (
    entityIds: readonly string[]
  ) => AsyncIterable<readonly Relationship[]>;
}

/**
 * Where the relationships are read from: `edges`, the space's edges index with one document per
 * relationship, or `arrays`, the `entity.relationships.<kind>.ids` arrays on each entity.
 */
export type RelationshipsFormat = 'edges' | 'arrays';

export interface RelationshipsReaderOptions {
  readonly format: RelationshipsFormat;
  /** Only relationships of these kinds are read. */
  readonly kinds: readonly string[];
  /** Search requests the reader keeps in flight at once. */
  readonly requestsInFlight: number;
  readonly signal: AbortSignal;
  /** Called after each search, for callers that measure the reader. */
  readonly onSearch?: (search: RelationshipsSearch) => void;
}

/** One search the reader made. */
export interface RelationshipsSearch {
  /** Elasticsearch's own time for the search. */
  readonly tookMs: number;
  /** The request's round trip in Kibana, the response parsed: took plus network and parsing. */
  readonly roundTripMs: number;
  /** Relationships into the requested entities the search found. */
  readonly relationships: number;
}

/** An entity as a node of the graph: its id and the two facts the graph jobs read of it. */
export interface GraphEntity {
  readonly entityId: string;
  readonly subType: string;
  /** The entity's asset criticality, when it has one. */
  readonly criticality?: string;
}

/**
 * A reader of the whole graph of a space, for the jobs that hold it in memory: every entity, then
 * every relationship of the reader's kinds. Each read pages through one point in time of its own.
 */
export interface GraphReader {
  /** How many entities the space holds, so a caller can size its tables or stop before reading. */
  readonly countEntities: () => Promise<number>;
  /** Every entity of the space, a page at a time, in no order. */
  readonly entities: () => AsyncIterable<readonly GraphEntity[]>;
  /** Every relationship of the reader's kinds, a page at a time, in no order. */
  readonly relationships: () => AsyncIterable<readonly Relationship[]>;
}

export interface GraphReaderOptions {
  readonly format: RelationshipsFormat;
  /** Only relationships of these kinds are read. */
  readonly kinds: readonly string[];
  /** Search requests the reader keeps in flight at once: each read is cut into this many slices. */
  readonly requestsInFlight: number;
  readonly signal: AbortSignal;
  /** Called after each search, for callers that measure the reader. */
  readonly onSearch?: (search: GraphSearch) => void;
}

/** One search a graph reader made. */
export interface GraphSearch {
  readonly read: 'entities' | 'relationships' | 'rows';
  /** Elasticsearch's own time for the search. */
  readonly tookMs: number;
  /** The request's round trip in Kibana, the response parsed: took plus network and parsing. */
  readonly roundTripMs: number;
  /** Documents the search returned. */
  readonly documents: number;
}

/** An entity with every relationship it holds: targetEntityIds[i] is of kinds[i]. */
export interface EntityRelationships {
  readonly entityId: string;
  readonly targetEntityIds: readonly string[];
  readonly kinds: readonly string[];
}

/**
 * A reader of the space's entities, each with its relationships, for a job that reads the graph
 * again on every pass instead of holding it. Every read gives the entities in the same order, from
 * one point in time held for the reader's life.
 */
export interface EntityRowsReader {
  /** How many entities the space holds. */
  readonly countEntities: () => Promise<number>;
  /**
   * Every entity of the space, a page at a time, in the same order on every call: with every
   * relationship it holds of the reader's kinds, or its id alone when idsOnly.
   */
  readonly rows: (idsOnly: boolean) => AsyncIterable<readonly EntityRelationships[]>;
}

export interface EntityRowsReaderOptions {
  /** Only relationships of these kinds are read. */
  readonly kinds: readonly string[];
  /** Search requests the reader keeps in flight at once: each read is cut into this many slices. */
  readonly requestsInFlight: number;
  readonly signal: AbortSignal;
  /** Called after each search, for callers that measure the reader. */
  readonly onSearch?: (search: GraphSearch) => void;
}
