/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Fields whose values the results table shows as hollow badges, in every entity type that has them:
 * the Kubernetes context of an entity. The entity's own name column is always text. To add a field,
 * list its column name as the `types` route returns it.
 *
 * Node and pod are not listed because no definition has those columns yet. When one does, add its
 * exact column name (for example `kubernetes.node.name` or `k8s.pod.name`; a field reported under
 * both naming conventions may need both names) here and in `badge_columns.test.ts`. The grid already
 * renders every listed column as badges.
 *
 * Another display style can be added later by turning this set into a map from column name to style.
 */
const BADGE_COLUMN_NAMES: ReadonlySet<string> = new Set([
  'k8s.cluster.name',
  'kubernetes.namespace',
  'kubernetes.deployment.name',
]);

/** Whether the table shows the values of `columnName` as badges. */
export const isBadgeColumn = (columnName: string): boolean => BADGE_COLUMN_NAMES.has(columnName);
