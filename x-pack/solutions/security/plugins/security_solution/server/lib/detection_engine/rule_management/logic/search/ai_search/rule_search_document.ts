/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import type { RuleAlertType } from '../../../../rule_schema';
import type { RuleSearchRuleDocument } from './rule_search_index';

/** The format of the rule text. A new value changes every hash, so every rule is embedded again. */
const RULE_TEXT_VERSION = '1';

const unique = (values: ReadonlyArray<string | undefined>): string[] => [
  ...new Set(values.filter((value): value is string => Boolean(value?.trim()))),
];

/**
 * The text of a rule: name, description, MITRE ATT&CK tactic and technique names, related
 * integrations and index patterns. No investigation guide and no query.
 */
export const buildRuleSearchText = (rule: RuleAlertType): string => {
  const { params } = rule;
  const threat = params.threat ?? [];
  const techniques = threat.flatMap(({ technique }) => technique ?? []);
  const mitreNames = unique([
    ...threat.map(({ tactic }) => tactic.name),
    ...techniques.map(({ name }) => name),
    ...techniques.flatMap(({ subtechnique }) => (subtechnique ?? []).map(({ name }) => name)),
  ]);
  const integrations = unique(
    (params.relatedIntegrations ?? []).flatMap(({ package: pkg, integration }) => [
      pkg,
      integration,
    ])
  );
  const indexPatterns = 'index' in params && Array.isArray(params.index) ? params.index : [];

  return [
    rule.name,
    params.description,
    mitreNames.length ? `MITRE ATT&CK: ${mitreNames.join(', ')}` : '',
    integrations.length ? `Integrations: ${integrations.join(', ')}` : '',
    indexPatterns.length ? `Index patterns: ${indexPatterns.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
};

export const hashRuleSearchText = (text: string): string =>
  createHash('sha256').update(`${RULE_TEXT_VERSION}\n${text}`).digest('hex');

export const buildRuleSearchDocument = (
  spaceId: string,
  rule: RuleAlertType
): RuleSearchRuleDocument => {
  const text = buildRuleSearchText(rule);
  return {
    type: 'rule',
    space_id: spaceId,
    rule_id: rule.id,
    source_updated_at: new Date(rule.updatedAt).toISOString(),
    name: rule.name,
    text,
    text_words: text,
    text_hash: hashRuleSearchText(text),
  };
};
