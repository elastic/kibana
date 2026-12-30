/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { partition } from 'lodash';
import type { AutoApprovedApi } from '@kbn/agent-builder-common';
import { isApiWildcardSelector } from '@kbn/agent-builder-common';
import { loadApi } from './load_api';

export interface AutoApprovedApiPartition {
  requiresApproval: AutoApprovedApi[];
  notRequired: AutoApprovedApi[];
  destructive: AutoApprovedApi[];
}

/**
 * Splits pre-approval selectors by whether they can reach an operation that requires confirmation.
 *
 * @param apis - Target and selector pairs to split, in caller order.
 * @returns The selectors to keep, wildcards ahead of exact identifiers, the subset that can reach
 * destructive operations (wildcards and unloadable identifiers included), and the identifiers that
 * do not need approval. Each group preserves input order.
 */
export const partitionAutoApprovedApis = async (
  apis: readonly AutoApprovedApi[]
): Promise<AutoApprovedApiPartition> => {
  const [wildcards, identifiers] = partition(apis, ({ api }) => isApiWildcardSelector(api));
  const classified = await Promise.all(
    identifiers.map(async (entry) => {
      const result = await loadApi(entry.target, entry.api);
      const requiresApproval =
        result.status === 'loaded' ? !result.loaded.definition.readOnly : true;
      const destructive =
        requiresApproval &&
        (result.status === 'loaded' ? result.loaded.definition.destructive : true);
      return {
        entry,
        requiresApproval,
        destructive,
      };
    })
  );

  return {
    requiresApproval: [
      ...wildcards,
      ...classified.filter((item) => item.requiresApproval).map(({ entry }) => entry),
    ],
    notRequired: classified.filter((item) => !item.requiresApproval).map(({ entry }) => entry),
    destructive: [
      ...wildcards,
      ...classified.filter((item) => item.destructive).map(({ entry }) => entry),
    ],
  };
};
