/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { estypes } from '@elastic/elasticsearch';
import { toElasticsearchQuery } from '@kbn/es-query';
import type { Logger } from '@kbn/logging';
import type { ISavedObjectsAccessRulesExtension } from '@kbn/core-saved-objects-server';
import type { IndexMapping } from '@kbn/core-saved-objects-base-server-internal';
import { validateConvertFilterToKueryNode } from '../search';

/** @internal */
export interface AccessRuleReadFilters {
  /** Types whose rule failed; nothing of these types may be returned. */
  deniedTypes: Set<string>;
  /** Per-type ES clauses to apply to objects of that type only; `undefined` when there are none. */
  typeToAccessFilterMap: Map<string, estypes.QueryDslQueryContainer> | undefined;
}

const NO_FILTERS: AccessRuleReadFilters = {
  deniedTypes: new Set(),
  typeToAccessFilterMap: undefined,
};

/**
 * Evaluates the read filter rules of the given types and converts them to per-type ES clauses.
 * A rule filter that fails validation against the type's mappings is treated as a failed rule.
 */
export const getAccessRuleReadFilters = async ({
  accessRulesExtension,
  types,
  namespace,
  mappings,
  logger,
}: {
  accessRulesExtension: ISavedObjectsAccessRulesExtension | undefined;
  types: string[];
  namespace: string | undefined;
  mappings: IndexMapping;
  logger: Logger;
}): Promise<AccessRuleReadFilters> => {
  if (!accessRulesExtension) {
    return NO_FILTERS;
  }
  const ruledTypes = types.filter((type) => accessRulesExtension.hasReadRules(type));
  if (ruledTypes.length === 0) {
    return NO_FILTERS;
  }

  const readFilters = await accessRulesExtension.getReadFilters({ types: ruledTypes, namespace });
  const deniedTypes = new Set<string>();
  const typeToAccessFilterMap = new Map<string, estypes.QueryDslQueryContainer>();
  for (const [type, readFilter] of readFilters) {
    if (readFilter.status === 'denied') {
      deniedTypes.add(type);
      continue;
    }
    if (readFilter.status === 'unrestricted') continue;
    try {
      const kueryNode = validateConvertFilterToKueryNode([type], readFilter.filter, mappings);
      if (kueryNode) {
        typeToAccessFilterMap.set(type, toElasticsearchQuery(kueryNode));
      }
    } catch (error) {
      logger.error(
        `Access rule [getReadFilter] for type [${type}] returned an invalid filter; denying: ${error.message}`
      );
      deniedTypes.add(type);
    }
  }
  return {
    deniedTypes,
    typeToAccessFilterMap: typeToAccessFilterMap.size > 0 ? typeToAccessFilterMap : undefined,
  };
};
