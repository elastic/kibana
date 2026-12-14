/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  EntityIdColumn,
  QueryFilter,
  RelationshipWorkflowConst,
  RelationshipWorkflowWindow,
} from './types';

/**
 * What the configs share. The values that copy the Entity Store are marked: this package cannot
 * import the plugin, whose tests fail when a copy no longer matches.
 */

/** The window the maintainers read events in. */
export const LOOKBACK_30_DAYS: RelationshipWorkflowWindow = {
  type: 'lookback',
  lookback: 'now-30d',
};

/** The first run reads every entity, every later run the ones seen since the last run started. */
export const SEEN_SINCE_LAST_RUN: RelationshipWorkflowWindow = { type: 'last_seen' };

/** Copy of the Entity Store: the alias of the latest entities, without its space. */
export const LATEST_ENTITIES_INDEX = 'entities-latest';

const matchesNonEmpty = (field: string): QueryFilter => ({
  bool: { must: [{ exists: { field } }, { bool: { must_not: { match: { [field]: '' } } } }] },
});

/** Copy of the Entity Store: the fields the id of a user is derived from. */
export const USER_ID_FIELDS = [
  'user.name',
  'host.id',
  'user.entity.id',
  'user.email',
  'user.id',
  'user.domain',
] as const;

/** Copy of the Entity Store: the documents it takes a user from. */
export const USER_ID_FILTER: QueryFilter = {
  bool: {
    must: [
      {
        bool: {
          should: [
            { bool: { must_not: { exists: { field: 'event.outcome' } } } },
            { bool: { must_not: { match: { 'event.outcome': 'failure' } } } },
          ],
        },
      },
      {
        bool: {
          should: [
            matchesNonEmpty('user.email'),
            matchesNonEmpty('user.id'),
            matchesNonEmpty('user.name'),
          ],
        },
      },
    ],
  },
};

/** Copy of the Entity Store: the documents it takes a host from. */
export const HOST_ID_FILTER: QueryFilter = {
  bool: {
    should: [
      matchesNonEmpty('host.id'),
      matchesNonEmpty('host.name'),
      matchesNonEmpty('host.hostname'),
    ],
  },
};

/** The documents that hold a value other than the empty string in at least one of the fields. */
export const getAnyFieldNonEmptyFilter = (fields: readonly string[]): QueryFilter => ({
  bool: {
    should: fields.map((field): QueryFilter => ({
      bool: { must: [{ exists: { field } }, { bool: { must_not: { term: { [field]: '' } } } }] },
    })),
    minimum_should_match: 1,
  },
});

/** The documents that hold at least one of the fields. */
export const getAnyFieldExistsFilter = (fields: readonly string[]): QueryFilter => ({
  bool: {
    should: fields.map((field) => ({ exists: { field } })),
    minimum_should_match: 1,
  },
});

export const SUCCESSFUL_OUTCOME_FILTER: QueryFilter = { term: { 'event.outcome': 'success' } };

/** The user of a document, as the actor. */
export const USER_ACTOR: EntityIdColumn = { entityType: 'user', column: 'actorUserId' };

/** The hosts of a document, as one target each. */
export const HOST_TARGETS: EntityIdColumn = {
  entityType: 'host',
  column: 'targetEntityId',
  expand: true,
};

/** The user of a document, as the target. Read from every document, whatever user fields it holds. */
export const USER_TARGET_OF_ANY_DOCUMENT: EntityIdColumn = {
  entityType: 'user',
  column: 'targetEntityId',
  filterDocuments: false,
};

/** The commands that collect the targets of each actor under one relationship. */
export const getTargetsByActorCommands = (relationship: string): string =>
  `| STATS ${relationship} = VALUES(targetEntityId) BY actorUserId`;

/** The relationships of the accesses maintainer, in the order `ACCESS_FREQUENCY_COMMANDS` returns them. */
export const ACCESS_FREQUENCY_RELATIONSHIPS = [
  'accesses_frequently',
  'accesses_infrequently',
] as const;

export const FREQUENT_ACCESS_THRESHOLD: RelationshipWorkflowConst = {
  name: 'frequent_access_threshold',
  value: 4,
  comment: 'Logons to a host within the lookback window from which a user accesses it frequently.',
};

/** The commands that split the hosts of each user by how often the user logged on to them. */
export const ACCESS_FREQUENCY_COMMANDS = `| STATS access_count = COUNT(*) BY actorUserId, targetEntityId
| EVAL access_type = CASE(
    access_count >= {{ consts.${FREQUENT_ACCESS_THRESHOLD.name} }}, "accesses_frequently",
    "accesses_infrequently"
  )
| STATS targets = VALUES(targetEntityId) BY access_type, actorUserId
| STATS
    accesses_frequently = VALUES(targets) WHERE access_type == "accesses_frequently",
    accesses_infrequently = VALUES(targets) WHERE access_type == "accesses_infrequently"
  BY actorUserId`;

/** Accounts of the operating system, which are not users. */
export const EXCLUDED_USER_NAMES = [
  'SYSTEM',
  'LOCAL SERVICE',
  'NETWORK SERVICE',
  'ANONYMOUS LOGON',
];

/** Formats the values as the list of an ES|QL `IN`. */
export const toEsqlList = (values: readonly string[]): string =>
  values.map((value) => `"${value}"`).join(', ');

/** Why a page of an event query returns no actor it was not asked for. */
export const USER_OF_EVENT_COMMENT =
  'The filter matches any event that shares a field value with the page, which is more than the actors of the page, but each event still resolves to one user id, so no row is made up. The step derives each id as the Entity Store does and drops the events without one. `expand` returns one row per host id, should an event hold several.';

/** How the ids of an event of a host scoped user are read. */
export const HOST_SCOPED_USER_COMMENT =
  'Every event describes a user of its host, so the step reads the user id from `user.name` and `host.id` alone and the host id from `host.id`, without the other fields the Entity Store ranks them behind. The page is read by `user.name`, so a name of the page returns one user per host it logged on to, and the row limit can cut such a page short, as it does in the engine.';
