/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeStringValue } from '@kbn/esql-utils';

/**
 * Keeps alerts stamped with any of the ids. An alert can be stamped with several ids, and
 * `IN` is null on a multi-value field, so each id is an `MV_CONTAINS`, which checks every value.
 */
const buildStampedIdsCondition = (entityIds: readonly string[]): string =>
  entityIds
    .map((id) => `MV_CONTAINS(\`kibana.alert.entity.id\`, ${escapeStringValue(id)})`)
    .join(' OR ');

export interface AlertEntityFilter {
  /** Alerts must be stamped with one of these ids. */
  entityIds: readonly string[];
}

/** Steps can span several lines, so every line is indented, not only each step's first. */
const indentForkBranch = (branch: readonly string[]): string =>
  branch
    .join('\n')
    .split('\n')
    .map((line) => `    ${line}`)
    .join('\n');

interface AlertBranchOptions {
  /** The columns the branch keeps; it must include `_ea_entity_id`. */
  keepColumns: string;
  /** Narrows the branch to the alerts of some entities. */
  filter?: AlertEntityFilter;
  /** Condition the alert branch adds when the FROM also reads the entity index. */
  guard?: string;
}

const buildAlertBranchWhere = (guard: string | undefined, conditions: readonly string[]): string =>
  `WHERE ${[...(guard ? [`(${guard})`] : []), ...conditions].join(' AND ')}`;

/** Alerts copy `kibana.alert.entity.id`, which can be multi-value. */
const buildStampedAlertBranch = ({ keepColumns, filter, guard }: AlertBranchOptions): string[] => [
  buildAlertBranchWhere(guard, ['`kibana.alert.entity.id` IS NOT NULL']),
  ...(filter?.entityIds.length ? [`| WHERE ${buildStampedIdsCondition(filter.entityIds)}`] : []),
  // When the alerts index is absent, the cast keeps this branch KEYWORD like the other FORK branches.
  '| EVAL _ea_entity_id = `kibana.alert.entity.id`::KEYWORD',
  `| KEEP ${keepColumns}`,
];

export interface AlertEntityRowsOptions extends AlertBranchOptions {
  /** Further FORK branches for another source of the FROM; each must emit `_ea_entity_id`. */
  extraBranches?: ReadonlyArray<readonly string[]>;
}

/**
 * One row per (alert, entity) in `_ea_entity_id`, including each id of a multi-value stamp.
 * FORK is used when the FROM also reads another source. Do not LIMIT or aggregate in its branches:
 * a later STATS must see every alert. MV_EXPAND makes the column single-value.
 */
export const buildAlertEntityRows = ({
  extraBranches = [],
  ...branchOptions
}: AlertEntityRowsOptions): string[] => {
  const alertBranch = buildStampedAlertBranch(branchOptions);
  const sourceSteps = extraBranches.length
    ? [
        [
          '| FORK (',
          ...[alertBranch, ...extraBranches].flatMap((branch, index) => [
            ...(index ? ['  ('] : []),
            indentForkBranch(branch),
            '  )',
          ]),
        ].join('\n'),
      ]
    : alertBranch.map((step, index) => (index === 0 ? `| ${step}` : step));

  return [...sourceSteps, '| MV_EXPAND _ea_entity_id', '| WHERE _ea_entity_id IS NOT NULL'];
};
