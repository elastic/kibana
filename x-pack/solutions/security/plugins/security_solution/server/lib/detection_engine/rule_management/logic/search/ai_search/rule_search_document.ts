/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import type {
  RelatedIntegrationArray,
  ThreatArray,
} from '../../../../../../../common/api/detection_engine/model/rule_schema';
import type { PrebuiltRuleAsset } from '../../../../prebuilt_rules/model/rule_assets/prebuilt_rule_asset';
import type { RuleAlertType } from '../../../../rule_schema';
import type { RuleSearchPrebuiltAssetDocument, RuleSearchRuleDocument } from './rule_search_index';

interface RuleSearchTextSource {
  name: string;
  description: string;
  threat?: ThreatArray;
  relatedIntegrations?: RelatedIntegrationArray;
  index?: string[];
}

/** Increase this version when the text format changes so the sync rebuilds existing documents. */
export const RULE_SEARCH_FORMAT_VERSION = 1;

const uniqueNames = (names: ReadonlyArray<string | undefined>) =>
  [...new Set(names.filter((name) => name?.trim()))].join(', ');

const buildRuleSearchText = ({
  name,
  description,
  threat = [],
  relatedIntegrations = [],
  index = [],
}: RuleSearchTextSource): string => {
  const techniques = threat.flatMap(({ technique }) => technique ?? []);
  const mitreNames = uniqueNames([
    ...threat.map(({ tactic }) => tactic.name),
    ...techniques.map(({ name: techniqueName }) => techniqueName),
    ...techniques.flatMap(({ subtechnique }) => (subtechnique ?? []).map(({ name: sub }) => sub)),
  ]);
  const integrations = uniqueNames(
    relatedIntegrations.flatMap(({ package: pkg, integration }) => [pkg, integration])
  );

  return [
    name,
    description,
    mitreNames && `MITRE ATT&CK: ${mitreNames}`,
    integrations && `Integrations: ${integrations}`,
    index.length ? `Index patterns: ${index.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
};

export const buildRuleSearchDocument = (
  spaceId: string,
  rule: RuleAlertType
): RuleSearchRuleDocument => {
  const { params } = rule;
  const text = buildRuleSearchText({
    name: rule.name,
    description: params.description,
    threat: params.threat,
    relatedIntegrations: params.relatedIntegrations,
    index: 'index' in params ? params.index : undefined,
  });
  return {
    type: 'rule',
    space_id: spaceId,
    rule_uuid: rule.id,
    rule_id: params.ruleId,
    source_updated_at: rule.updatedAt.toISOString(),
    format_version: RULE_SEARCH_FORMAT_VERSION,
    text,
    text_hash: createHash('sha256').update(text).digest('hex'),
  };
};

export const buildPrebuiltAssetSearchDocument = (
  asset: PrebuiltRuleAsset
): RuleSearchPrebuiltAssetDocument => {
  const text = buildRuleSearchText({
    name: asset.name,
    description: asset.description,
    threat: asset.threat,
    relatedIntegrations: asset.related_integrations,
    index: 'index' in asset ? asset.index : undefined,
  });
  return {
    type: 'prebuilt_asset',
    rule_id: asset.rule_id,
    version: asset.version,
    format_version: RULE_SEARCH_FORMAT_VERSION,
    text,
    text_hash: createHash('sha256').update(text).digest('hex'),
  };
};
