/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ISavedObjectsRepository } from '@kbn/core-saved-objects-api-server';
import { isSavedObjectErrorResult } from '@kbn/core-saved-objects-server';
import { KQL_FILTER_IMMUTABLE_RULES } from '../../../../../common/detection_engine/rule_management/rule_filtering';
import { PREBUILT_RULE_ASSETS_SO_TYPE } from '../logic/rule_assets/prebuilt_rule_assets_type';
import { enrichFilterWithRuleTypeMapping } from '../../rule_management/logic/search/enrich_filter_with_rule_type_mappings';
import { MAX_PREBUILT_RULES_COUNT } from '../../rule_management/logic/search/get_existing_prepackaged_rules';
import { chunk } from './bucket_utils';

const ASSETS_LOOKUP_BATCH_SIZE = 1000;
/** Upper bound of distinct installed rule versions inspected in one run. */
const MAX_INSTALLED_VERSIONS = MAX_PREBUILT_RULES_COUNT;

export interface RuleVersionRef {
  ruleId: string;
  version: number;
}

/**
 * Returns rule versions currently installed in any space (deduplicated) whose
 * `security-rule` asset is not stored yet, i.e. versions which can't be used as a base version for diffing.
 * The repository must be able to access the hidden `alert` type.
 *
 * @param pageSize number of rules requested per page while scanning installed rules
 */
export async function findMissingBaseVersions(
  repository: ISavedObjectsRepository,
  pageSize: number
): Promise<RuleVersionRef[]> {
  const installed = await findInstalledRuleVersions(repository, pageSize);
  const missing: RuleVersionRef[] = [];

  for (const batch of chunk(installed, ASSETS_LOOKUP_BATCH_SIZE)) {
    const { saved_objects: assets } = await repository.bulkGet(
      batch.map(({ ruleId, version }) => ({
        type: PREBUILT_RULE_ASSETS_SO_TYPE,
        id: `${ruleId}_${version}`,
        fields: [],
      }))
    );

    assets.forEach((asset, index) => {
      if (isSavedObjectErrorResult(asset) && asset.error.statusCode === 404) {
        missing.push(batch[index]);
      }
    });
  }

  return missing;
}

async function findInstalledRuleVersions(
  repository: ISavedObjectsRepository,
  pageSize: number
): Promise<RuleVersionRef[]> {
  const finder = await repository.createPointInTimeFinder<{
    params?: { ruleId?: string; version?: number };
  }>({
    type: 'alert',
    namespaces: ['*'],
    perPage: Math.min(pageSize, MAX_INSTALLED_VERSIONS),
    filter: enrichFilterWithRuleTypeMapping(KQL_FILTER_IMMUTABLE_RULES),
    fields: ['params.ruleId', 'params.version'],
  });
  const unique = new Map<string, RuleVersionRef>();

  try {
    for await (const { saved_objects: rules } of finder.find()) {
      for (const { attributes } of rules) {
        const { ruleId, version } = attributes.params ?? {};

        if (typeof ruleId === 'string' && typeof version === 'number') {
          unique.set(`${ruleId}_${version}`, { ruleId, version });
        }
      }

      if (unique.size >= MAX_INSTALLED_VERSIONS) {
        break;
      }
    }
  } finally {
    await finder.close();
  }

  return [...unique.values()].slice(0, MAX_INSTALLED_VERSIONS);
}

