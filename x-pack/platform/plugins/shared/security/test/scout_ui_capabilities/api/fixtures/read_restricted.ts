/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Feature } from '../../../scout_ui_capabilities_common';

/**
 * Features that no read-only user can reach: no Kibana privilege grants access to them at all, or
 * their `read` privilege is disabled (hidden in the roles UI and rejected by the roles API).
 */
const isReadRestricted = ({ privileges }: Feature): boolean =>
  privileges === null || Boolean(privileges.read?.disabled);

/**
 * The ids (apps, catalogue entries) that only read-restricted features provide, so no read-only user
 * can reach them. An id that an unrestricted feature also provides, such as the `kibana` app, stays
 * reachable through that feature and is left out.
 */
const getReadRestrictedIds = (features: Feature[], getIds: (feature: Feature) => string[]) => {
  const reachableIds = new Set(
    features.filter((feature) => !isReadRestricted(feature)).flatMap(getIds)
  );
  return features
    .filter(isReadRestricted)
    .flatMap(getIds)
    .filter((id) => !reachableIds.has(id));
};

export const getReadRestrictedApps = (features: Feature[]): string[] =>
  getReadRestrictedIds(features, ({ app }) => app);

export const getReadRestrictedCatalogue = (features: Feature[]): string[] =>
  getReadRestrictedIds(features, ({ catalogue = [] }) => catalogue);
