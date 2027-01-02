/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const SCHEMA_VERSION = 1;

export const TRUTHS = ['attack', 'benign', 'expected_middle'] as const;
export type Truth = (typeof TRUTHS)[number];

export const PROVENANCES = [
  'authored',
  'replay',
  'replay-edit',
  'generated',
  'llm-drafted',
  'real',
] as const;
export type Provenance = (typeof PROVENANCES)[number];

export const SPLITS = ['dev', 'test'] as const;
export type Split = (typeof SPLITS)[number];

export const KINDS = [
  'process',
  'file',
  'registry',
  'library',
  'aws',
  'github',
  'kubernetes',
  'okta',
  'gcp',
  'azure',
  'docker',
] as const;
export type Kind = (typeof KINDS)[number];

export const CLOUD_KINDS: readonly Kind[] = [
  'aws',
  'github',
  'kubernetes',
  'okta',
  'gcp',
  'azure',
  'docker',
];

export const RULE_TYPES = [
  'query',
  'eql',
  'esql',
  'new_terms',
  'threshold',
  'machine_learning',
  'indicator_match',
] as const;
export type RuleType = (typeof RULE_TYPES)[number];

export const RULE_SOURCES = [
  'prebuilt_unmodified',
  'custom',
  'custom_equivalent',
  'behavior',
  'endpoint_wrapper',
] as const;
export type RuleSource = (typeof RULE_SOURCES)[number];

export const VARIANT_KINDS = [
  'base',
  'parameter_variant',
  'lookalike',
  'routine_admin',
  'benign_but_alarming',
  'documented_false_positive',
  'routine_template',
  'injected',
] as const;
export type VariantKind = (typeof VARIANT_KINDS)[number];

export const TWIN_CLASSES = ['hard', 'routine'] as const;
export type TwinClass = (typeof TWIN_CLASSES)[number];

export interface MitreEntry {
  tactic: string;
  technique: string;
}

export interface RuleContext {
  source: RuleSource;
  uuid: string;
  name: string;
  description: string;
  ruleId?: string;
  version?: number;
  type?: RuleType;
  aggregation?: boolean;
  language?: string;
  query?: string;
  mitre: MitreEntry[];
  falsePositives?: string[];
  investigationGuide?: string;
}

export interface Variant {
  kind: VariantKind;
  baseScenarioId?: string;
  changedIndicators: string[];
  twinClass?: TwinClass;
}

export interface Occurrence {
  index: number;
  total: number;
}

export interface CorpusRecord {
  id: string;
  scenarioId: string;
  chainId?: string;
  occurrence?: Occurrence;
  truth: Truth;
  provenance: Provenance;
  split: Split;
  kind: Kind;
  rule: RuleContext;
  alert: Record<string, unknown>;
  variant: Variant;
  derivedFromContext: boolean;
  contextTruncated: boolean;
  provisional: boolean;
  origin: string;
}

export interface Manifest {
  schemaVersion: number;
  seed: string;
  recurrence?: { profile: string; assumed: boolean };
  recordCount: number;
  corpusHash: string;
  counts: {
    byTruth: Record<string, number>;
    bySplit: Record<string, number>;
    byProvenance: Record<string, number>;
    byKind: Record<string, number>;
  };
}

export const isModelProvenance = (provenance: Provenance): boolean => provenance === 'llm-drafted';
