/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser, Walker, WrappingPrettyPrinter, mutate } from '@elastic/esql';
import type { ESQLAstQueryExpression } from '@elastic/esql/types';
import type { AiIndexDest } from '../../common/http_api/ai_indices';
import { matchesGlob } from '../../common/matches_glob';

const KI_LIFECYCLE_STATUS_FIELD = 'governance.lifecycle.status';
const KI_EXPIRES_AT_FIELD = 'expires_at';
const GOVERNANCE_FIELD = 'governance';

const LIFECYCLE_FILTERS = [
  `WHERE ${KI_LIFECYCLE_STATUS_FIELD} IS NULL OR ${KI_LIFECYCLE_STATUS_FIELD} == "active"`,
  `WHERE ${KI_EXPIRES_AT_FIELD} IS NULL OR ${KI_EXPIRES_AT_FIELD} > NOW()`,
];

const DROP_GOVERNANCE = `DROP ${GOVERNANCE_FIELD}.*`;

/** Single-target collapse to the newest document per `id`; `_id` breaks ties. Needs `METADATA _id`. */
const LATEST_REVISION = [
  'EVAL id = COALESCE(id, _id)',
  'INLINE STATS latest = MAX(@timestamp) BY id',
  'WHERE @timestamp == latest',
  'INLINE STATS latest_doc = MAX(_id) BY id',
  'WHERE _id == latest_doc',
  'DROP latest, latest_doc',
];

/** The commands after `FROM` that select the current, active, unexpired KIs. */
export const kiLifecyclePipeline = (type: AiIndexDest['type']): string[] =>
  type === 'data_stream' ? [...LATEST_REVISION, ...LIFECYCLE_FILTERS] : LIFECYCLE_FILTERS;

/** Exact names are looked up, not compared pairwise: recall over a whole space names every dest. */
const createDestMatcher = (sources: string[]): ((dest: string) => boolean) => {
  const sourceNames = new Set(sources);
  const sourcePatterns = sources.filter((source) => source.includes('*'));
  return (dest) =>
    sourceNames.has(dest) ||
    sourcePatterns.some((pattern) => matchesGlob(pattern, dest)) ||
    (dest.includes('*') && sources.some((source) => matchesGlob(dest, source)));
};

/** Which defaults the query already handles: a top-level `WHERE` per filter, any `governance.*` for the drop. */
const namedLifecycleFields = (root: ESQLAstQueryExpression) => {
  const named = { status: false, expiry: false, governance: false };
  Walker.walk(root, {
    visitColumn: ({ parts }) => {
      named.governance ||= parts[0] === GOVERNANCE_FIELD;
    },
  });
  for (const command of mutate.commands.where.list(root)) {
    Walker.walk(command, {
      visitColumn: ({ parts }) => {
        named.status ||= parts.join('.') === KI_LIFECYCLE_STATUS_FIELD;
        named.expiry ||= parts[0] === KI_EXPIRES_AT_FIELD;
      },
    });
  }
  return named;
};

/**
 * Multi-target collapse keyed by data stream (resolved from the `.ds-<stream>-<date>-<generation>`
 * backing index name, plain indices by `_index`) and `id`; a missing `@timestamp` sorts first.
 * Needs `METADATA _id, _index`.
 */
const LATEST_REVISION_BY_TARGET = [
  'EVAL id = COALESCE(id, _id)',
  'EVAL ki_revision_time = COALESCE(@timestamp, TO_DATETIME("1970-01-01T00:00:00Z"))',
  String.raw`EVAL ki_target = REPLACE(_index, "^\\.ds-(.+)-\\d{4}\\.\\d{2}\\.\\d{2}-\\d+$", "$1")`,
  'INLINE STATS latest = MAX(ki_revision_time) BY ki_target, id',
  'WHERE ki_revision_time == latest',
  'INLINE STATS latest_doc = MAX(_id) BY ki_target, id',
  'WHERE _id == latest_doc',
  'DROP latest, latest_doc, ki_revision_time, ki_target',
];

/**
 * Inserts the lifecycle pipeline after `FROM` when the query reads a registered AI index dest.
 * A top-level `WHERE` on a lifecycle field replaces that filter. Data streams always get the
 * revision collapse. A query the parser rejects is returned unchanged.
 */
export const applyKiLifecycle = (query: string, dests: AiIndexDest[]): string => {
  const { root, errors } = Parser.parse(query);
  if (errors.length > 0) {
    return query;
  }
  const sources = [...mutate.commands.from.sources.list(root)].map(
    (source) => source.index?.valueUnquoted ?? source.name
  );
  const isRead = createDestMatcher(sources);
  const matched = dests.filter(({ value }) => value.split(',').some(isRead));
  if (matched.length === 0) {
    return query;
  }
  const readsDataStream = matched.some(({ type }) => type === 'data_stream');
  const named = namedLifecycleFields(root);
  const [statusFilter, expiryFilter] = LIFECYCLE_FILTERS;
  const pipeline = [
    ...(readsDataStream ? LATEST_REVISION_BY_TARGET : []),
    ...(named.status ? [] : [statusFilter]),
    ...(named.expiry ? [] : [expiryFilter]),
    ...(named.governance ? [] : [DROP_GOVERNANCE]),
  ];
  if (pipeline.length === 0) {
    return query;
  }
  if (readsDataStream) {
    mutate.commands.from.metadata.upsert(root, '_id');
    mutate.commands.from.metadata.upsert(root, '_index');
  }
  const { root: lifecycle } = Parser.parse(`FROM x | ${pipeline.join(' | ')}`);
  root.commands.splice(1, 0, ...lifecycle.commands.slice(1));
  return WrappingPrettyPrinter.print(root, { wrap: 80, pipeTab: '' });
};
