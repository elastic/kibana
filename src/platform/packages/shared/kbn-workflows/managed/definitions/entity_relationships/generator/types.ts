/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

/** A Query DSL clause. The generator copies it into the workflow as it is. */
export interface QueryFilter {
  readonly [key: string]: JsonValue;
}

/** Which documents a run reads, by time. */
export type RelationshipWorkflowWindow =
  /** Every run reads the documents whose `@timestamp` is within the lookback. */
  | { readonly type: 'lookback'; readonly lookback: string }
  /** The first run reads every document, every later run the ones ingested in the last days. */
  | { readonly type: 'ingested'; readonly days: number }
  /** The first run reads every entity, every later run the ones seen since the last run started. */
  | { readonly type: 'last_seen' };

/** An entity id the Entity Store step derives from each document, as the store does. */
export interface EntityIdColumn {
  readonly entityType: 'user' | 'host' | 'service' | 'generic';
  readonly column: string;
  /** Keep the documents the store takes no entity of this type from. */
  readonly filterDocuments?: false;
  /** Return one row per id, should a document hold several. */
  readonly expand?: true;
}

/** A value the queries read as `{{ consts.<name> }}`. */
export interface RelationshipWorkflowConst {
  readonly name: string;
  readonly value: number | string;
  readonly comment: string;
}

/** The query that returns one row per actor of a page: `actorUserId`, then one column per relationship. */
export interface RelationshipWorkflowTargets {
  /** What the query does, as the comment above its step. */
  readonly comment: string;
  /** The condition on the fields of the documents, without the `WHERE`. */
  readonly where: string;
  /**
   * The entity ids to derive after the `WHERE`, which makes this the Entity Store query step.
   * Without any, the query makes its ids itself and is run by the Elasticsearch query step.
   */
  readonly entityIds?: readonly EntityIdColumn[];
  /** Every document describes a user of its host, so the ids are read from two fields alone. */
  readonly hostScopedUsers?: true;
  /** The commands between the entity ids and the `LIMIT`. */
  readonly commands: string;
  /**
   * Pass every actor value of the page as a query parameter. The commands read them with
   * `PAGE_VALUE_PLACEHOLDERS`, to drop the rows of actors that belong to another page.
   */
  readonly pageValuesAsParams?: true;
  /** The row limit of a query that can return more rows than the page has actors. */
  readonly rowLimit?: { readonly rows: number; readonly reason: string };
}

/** What sets the workflow of one maintainer and integration apart from the others. */
export interface RelationshipWorkflowConfig {
  /** Names the file and the concurrency key, e.g. `communicates_with_jamf_pro`. */
  readonly key: string;
  /** The maintainer the run is reported as. */
  readonly maintainerId: string;
  /** The integration the run is reported as, and the source the relationships are written for. */
  readonly integrationId: string;
  /** Ends the name of the workflow, e.g. `communicates_with (Jamf Pro)`. */
  readonly label: string;
  readonly description: string;
  /** The relationship types the workflow writes, in the order the targets query returns them. */
  readonly relationships: readonly string[];
  readonly source: {
    /** The index without its space, e.g. `logs-jamf_pro.events`. */
    readonly index: string;
    /** The fields a page of actors is read by. */
    readonly actorFields: readonly string[];
    /** What a document the workflow reads is, as the comment above the filter. */
    readonly comment: string;
    /** The documents the probe and the page query read, next to the window. */
    readonly filters: readonly QueryFilter[];
  };
  readonly window: RelationshipWorkflowWindow;
  /** Clear the relationships of the integration before they are written again. */
  readonly resetBeforeRun?: true;
  /** Leave out the targets that are not entities of the store. */
  readonly validateTargetIds?: true;
  readonly consts?: readonly RelationshipWorkflowConst[];
  readonly targets: RelationshipWorkflowTargets;
}
