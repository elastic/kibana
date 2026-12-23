/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { canonicalJson, hashOf, sha256 } from './canonical';
import { buildManifest } from './corpus_io';
import {
  KINDS,
  PROVENANCES,
  RULE_SOURCES,
  RULE_TYPES,
  SPLITS,
  TRUTHS,
  TWIN_CLASSES,
  VARIANT_KINDS,
} from './schema';
import type { CorpusRecord, Manifest } from './schema';

export type IssueCode =
  | 'invalid_field'
  | 'duplicate_id'
  | 'duplicate_alert'
  | 'rule_context_missing'
  | 'rule_pin_missing'
  | 'rule_query_missing'
  | 'rule_mitre_missing'
  | 'twin_base_missing'
  | 'twin_indicator_unchanged'
  | 'twin_indicators_undeclared'
  | 'label_inconsistent'
  | 'split_inconsistent'
  | 'derived_flag_on_attack'
  | 'manifest_mismatch';

export interface Issue {
  level: 'error' | 'warning';
  code: IssueCode;
  recordId?: string;
  scenarioId?: string;
  message: string;
}

const WARNING_CODES: ReadonlySet<IssueCode> = new Set(['rule_query_missing', 'rule_mitre_missing']);

const issue = (
  code: IssueCode,
  message: string,
  record?: Pick<CorpusRecord, 'id' | 'scenarioId'>
): Issue => ({
  level: WARNING_CODES.has(code) ? 'warning' : 'error',
  code,
  message,
  ...(record ? { recordId: record.id, scenarioId: record.scenarioId } : {}),
});

const oneOf = (list: readonly string[], value: unknown) => list.includes(value as string);

const invalidEnumFields = (record: CorpusRecord): string[] =>
  [
    ['truth', TRUTHS, record.truth],
    ['provenance', PROVENANCES, record.provenance],
    ['split', SPLITS, record.split],
    ['kind', KINDS, record.kind],
    ['rule.source', RULE_SOURCES, record.rule?.source],
    ['variant.kind', VARIANT_KINDS, record.variant?.kind],
  ]
    .filter(([, list, value]) => !oneOf(list as readonly string[], value))
    .map(([name]) => name as string);

const invalidOptionalFields = (record: CorpusRecord): string[] => {
  const problems: string[] = [];
  if (record.rule?.type !== undefined && !oneOf(RULE_TYPES, record.rule.type)) {
    problems.push('rule.type');
  }
  if (record.variant?.twinClass !== undefined && !oneOf(TWIN_CLASSES, record.variant.twinClass)) {
    problems.push('variant.twinClass');
  }
  return problems;
};

const checkFields = (record: CorpusRecord): Issue[] => {
  const problems = [...invalidEnumFields(record), ...invalidOptionalFields(record)];
  if (!record.id) problems.push('id');
  if (!record.scenarioId) problems.push('scenarioId');
  if (!Array.isArray(record.variant?.changedIndicators)) problems.push('variant.changedIndicators');
  if (!record.alert || typeof record.alert !== 'object') problems.push('alert');
  return problems.map((field) => issue('invalid_field', `invalid or missing ${field}`, record));
};

const checkRuleContext = (record: CorpusRecord): Issue[] => {
  const { rule } = record;
  const issues: Issue[] = [];
  if (!rule.name || !rule.description) {
    issues.push(issue('rule_context_missing', 'rule name or description is empty', record));
  }
  if (rule.source === 'prebuilt_unmodified' && (!rule.ruleId || rule.version === undefined)) {
    issues.push(
      issue('rule_pin_missing', 'unmodified prebuilt rule needs ruleId and version', record)
    );
  }
  if (!rule.query) issues.push(issue('rule_query_missing', 'rule query is empty', record));
  if (!rule.mitre?.length)
    issues.push(issue('rule_mitre_missing', 'rule has no MITRE data', record));
  return issues;
};

const checkLabel = (record: CorpusRecord): Issue[] => {
  const { truth, variant } = record;
  const issues: Issue[] = [];
  if (truth === 'attack' && !['base', 'parameter_variant', 'injected'].includes(variant.kind)) {
    issues.push(
      issue('label_inconsistent', `attack record has variant kind ${variant.kind}`, record)
    );
  }
  if (truth === 'benign' && ['base', 'injected'].includes(variant.kind)) {
    issues.push(
      issue('label_inconsistent', `benign record has variant kind ${variant.kind}`, record)
    );
  }
  if (truth === 'attack' && (record.derivedFromContext || variant.twinClass)) {
    issues.push(issue('derived_flag_on_attack', 'attack record has benign-only flags', record));
  }
  return issues;
};

const firstRecordPerScenario = (records: CorpusRecord[]): Map<string, CorpusRecord> => {
  const byScenario = new Map<string, CorpusRecord>();
  for (const record of records) {
    if (!byScenario.has(record.scenarioId)) byScenario.set(record.scenarioId, record);
  }
  return byScenario;
};

const checkTwin = (
  record: CorpusRecord,
  base: CorpusRecord | undefined,
  baseScenarioId: string
): Issue[] => {
  const { variant } = record;
  if (!base || base.truth !== 'attack') {
    return [
      issue(
        'twin_base_missing',
        `base scenario ${baseScenarioId} is not an attack scenario`,
        record
      ),
    ];
  }
  const issues: Issue[] = [];
  if (base.split !== record.split) {
    issues.push(issue('split_inconsistent', 'twin and its base are in different splits', record));
  }
  if (!variant.changedIndicators.length) {
    issues.push(issue('twin_indicators_undeclared', 'twin declares no changed indicator', record));
  }
  for (const field of variant.changedIndicators) {
    if (canonicalJson(record.alert[field]) === canonicalJson(base.alert[field])) {
      issues.push(issue('twin_indicator_unchanged', `${field} is the same as in the base`, record));
    }
  }
  return issues;
};

const checkTwins = (records: CorpusRecord[]): Issue[] => {
  const scenarios = firstRecordPerScenario(records);
  return records.flatMap((record) => {
    const { variant } = record;
    if (record.truth !== 'benign') return [];
    if (!variant.baseScenarioId) {
      return variant.twinClass === 'hard'
        ? [issue('twin_base_missing', 'hard twin has no baseScenarioId', record)]
        : [];
    }
    return checkTwin(record, scenarios.get(variant.baseScenarioId), variant.baseScenarioId);
  });
};

const checkSplitPerScenario = (records: CorpusRecord[]): Issue[] => {
  const splits = new Map<string, string>();
  const issues: Issue[] = [];
  for (const record of records) {
    const seen = splits.get(record.scenarioId);
    if (seen === undefined) splits.set(record.scenarioId, record.split);
    else if (seen !== record.split) {
      issues.push(issue('split_inconsistent', 'scenario spans both splits', record));
    }
  }
  return issues;
};

const checkDuplicates = (records: CorpusRecord[]): Issue[] => {
  const ids = new Set<string>();
  const documents = new Map<string, CorpusRecord>();
  const issues: Issue[] = [];
  for (const record of records) {
    if (ids.has(record.id))
      issues.push(issue('duplicate_id', `id ${record.id} appears twice`, record));
    ids.add(record.id);
    const key = hashOf(record.alert);
    const earlier = documents.get(key);
    if (earlier && !(earlier.truth === 'expected_middle' && record.truth === 'expected_middle')) {
      issues.push(issue('duplicate_alert', `same alert document as ${earlier.id}`, record));
    } else {
      documents.set(key, record);
    }
  }
  return issues;
};

export const validateRecords = (records: CorpusRecord[]): Issue[] => {
  const fieldIssues = records.flatMap(checkFields);
  if (fieldIssues.length) return fieldIssues;
  return [
    ...checkDuplicates(records),
    ...checkSplitPerScenario(records),
    ...records.flatMap((record) => [...checkRuleContext(record), ...checkLabel(record)]),
    ...checkTwins(records),
  ];
};

export const validateManifest = (records: CorpusRecord[], manifest: Manifest): Issue[] => {
  const rebuilt = buildManifest(records, manifest.seed, manifest.recurrence?.profile);
  const undeclared =
    !manifest.recurrence && records.some((record) => record.occurrence !== undefined);
  return sha256(canonicalJson(rebuilt)) === sha256(canonicalJson(manifest)) && !undeclared
    ? []
    : [
        issue(
          'manifest_mismatch',
          undeclared
            ? 'records carry occurrences but the manifest declares no recurrence profile'
            : 'manifest does not match the records'
        ),
      ];
};

export const countByCode = (issues: Issue[]): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const found of issues) {
    const key = `${found.level}:${found.code}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
};
