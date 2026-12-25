/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Feature } from '../../../scout_ui_capabilities_common';

type ReadPrivilege = NonNullable<NonNullable<Feature['privileges']>['read']>;

/**
 * The ids a feature's `read` privilege grants (the apps and catalogue entries it lists, which can
 * be fewer than the feature as a whole has). A feature with no privileges, or whose `read` privilege
 * is disabled because it can't be granted read-only, grants nothing.
 */
const getReadGranted = (
  features: Feature[],
  getIds: (read: ReadPrivilege) => string[] | undefined
): string[] =>
  features.flatMap(({ privileges }) =>
    privileges?.read && !privileges.read.disabled ? (getIds(privileges.read) ?? []) : []
  );

export const getReadGrantedApps = (features: Feature[]): string[] =>
  getReadGranted(features, ({ app }) => app);

export const getReadGrantedCatalogue = (features: Feature[]): string[] =>
  getReadGranted(features, ({ catalogue }) => catalogue);
