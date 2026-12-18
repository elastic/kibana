/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ISavedObjectsRepository } from '@kbn/core-saved-objects-api-server';
import { isSavedObjectErrorResult } from '@kbn/core-saved-objects-server';
import { KQL_FILTER_IMMUTABLE_RULES } from '../../../../../../common/detection_engine/rule_management/rule_filtering';
import { enrichFilterWithRuleTypeMapping } from '../../../rule_management/logic/search/enrich_filter_with_rule_type_mappings';
import { MAX_PREBUILT_RULES_COUNT } from '../../../rule_management/logic/search/get_existing_prepackaged_rules';
import { PREBUILT_RULE_ASSETS_SO_TYPE } from '../../logic/rule_assets/prebuilt_rule_assets_type';
import { getPrebuiltRuleAssetId } from '../../logic/rule_assets/prebuilt_rule_assets_client/utils';
import type { RuleVersionRef } from '../sync/backfill_versions';

const SCAN_PAGE_SIZE = 1000;
const ASSETS_LOOKUP_BATCH_SIZE = 1000;

/**
 * Returns the rule versions installed in any space (deduplicated) whose `security-rule` asset is
 * not stored, i.e. versions that cannot serve as a base version for diffing.
 * The repository must be able to access the hidden `alert` type.
 */
export async function findMissingBaseVersions(
  repository: ISavedObjectsRepository
): Promise<RuleVersionRef[]> {
  const installed = await findInstalledRuleVersions(repository);
  const missing: RuleVersionRef[] = [];

  for (let start = 0; start < installed.length; start += ASSETS_LOOKUP_BATCH_SIZE) {
    const batch = installed.slice(start, start + ASSETS_LOOKUP_BATCH_SIZE);
    const { saved_objects: assets } = await repository.bulkGet(
      batch.map(({ ruleId, version }) => ({
        type: PREBUILT_RULE_ASSETS_SO_TYPE,
        id: getPrebuiltRuleAssetId(ruleId, version),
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
  repository: ISavedObjectsRepository
): Promise<RuleVersionRef[]> {
  const finder = await repository.createPointInTimeFinder<{
    params?: { ruleId?: string; version?: number };
  }>({
    type: 'alert',
    namespaces: ['*'],
    perPage: SCAN_PAGE_SIZE,
    filter: enrichFilterWithRuleTypeMapping(KQL_FILTER_IMMUTABLE_RULES),
    fields: ['params.ruleId', 'params.version'],
  });
  const unique = new Map<string, RuleVersionRef>();

  try {
    for await (const { saved_objects: rules } of finder.find()) {
      for (const { attributes } of rules) {
        const { ruleId, version } = attributes.params ?? {};

        if (typeof ruleId === 'string' && typeof version === 'number') {
          unique.set(getPrebuiltRuleAssetId(ruleId, version), { ruleId, version });
        }
      }

      if (unique.size >= MAX_PREBUILT_RULES_COUNT) {
        break;
      }
    }
  } finally {
    await finder.close();
  }

  return [...unique.values()];
}
