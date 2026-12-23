/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import type { RuleAlertType } from '../../../../rule_schema';
import type { RuleSearchRuleDocument } from './rule_search_index';

/** Increase this version when the text format changes so the sync rebuilds existing documents. */
export const RULE_SEARCH_FORMAT_VERSION = 1;

const uniqueNames = (names: ReadonlyArray<string | undefined>) =>
  [...new Set(names.filter((name) => name?.trim()))].join(', ');

export const buildRuleSearchDocument = (
  spaceId: string,
  rule: RuleAlertType
): RuleSearchRuleDocument => {
  const { params } = rule;
  const { threat = [], relatedIntegrations = [] } = params;
  const techniques = threat.flatMap(({ technique }) => technique ?? []);
  const mitreNames = uniqueNames([
    ...threat.map(({ tactic }) => tactic.name),
    ...techniques.map(({ name }) => name),
    ...techniques.flatMap(({ subtechnique }) => (subtechnique ?? []).map(({ name }) => name)),
  ]);
  const integrations = uniqueNames(
    relatedIntegrations.flatMap(({ package: pkg, integration }) => [pkg, integration])
  );
  const index = 'index' in params ? params.index : undefined;

  const text = [
    rule.name,
    params.description,
    mitreNames && `MITRE ATT&CK: ${mitreNames}`,
    integrations && `Integrations: ${integrations}`,
    index?.length && `Index patterns: ${index.join(', ')}`,
  ]
    .filter(Boolean)
    .join('\n');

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
