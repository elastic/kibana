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

/** A change of `buildRuleSearchText` needs a new version, so the sync writes each rule again. */
export const RULE_SEARCH_FORMAT_VERSION = 1;

const unique = (values: ReadonlyArray<string | undefined>): string[] => [
  ...new Set(values.filter((value): value is string => Boolean(value?.trim()))),
];

const buildRuleSearchText = ({
  name,
  description,
  threat = [],
  relatedIntegrations = [],
  index = [],
}: RuleSearchTextSource): string => {
  const techniques = threat.flatMap(({ technique }) => technique ?? []);
  const mitreNames = unique([
    ...threat.map(({ tactic }) => tactic.name),
    ...techniques.map(({ name: techniqueName }) => techniqueName),
    ...techniques.flatMap(({ subtechnique }) => (subtechnique ?? []).map(({ name: sub }) => sub)),
  ]);
  const integrations = unique(
    relatedIntegrations.flatMap(({ package: pkg, integration }) => [pkg, integration])
  );

  return [
    name,
    description,
    mitreNames.length ? `MITRE ATT&CK: ${mitreNames.join(', ')}` : '',
    integrations.length ? `Integrations: ${integrations.join(', ')}` : '',
    index.length ? `Index patterns: ${index.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
};

const hashRuleSearchText = (text: string): string =>
  createHash('sha256').update(text).digest('hex');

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
    index: 'index' in params && Array.isArray(params.index) ? params.index : undefined,
  });
  return {
    type: 'rule',
    space_id: spaceId,
    rule_uuid: rule.id,
    rule_id: params.ruleId,
    source_updated_at: new Date(rule.updatedAt).toISOString(),
    format_version: RULE_SEARCH_FORMAT_VERSION,
    text,
    text_hash: hashRuleSearchText(text),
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
    text_hash: hashRuleSearchText(text),
  };
};
