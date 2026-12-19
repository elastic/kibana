/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** A `GET _cluster/settings?include_defaults` response, each group with the same shape. */
export interface ClusterSettingsResponse<Group> {
  transient?: Group;
  persistent?: Group;
  defaults?: Group;
}

/** The groups in the order Elasticsearch applies them: transient over persistent over defaults. */
export const bySettingsPriority = <Group>({
  transient,
  persistent,
  defaults,
}: ClusterSettingsResponse<Group>): Array<Group | undefined> => [transient, persistent, defaults];
