/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Kind, Provenance, RuleType, TwinClass, VariantKind } from './schema';

export const PACK_LABEL = 'alert-triage-testbed';

export type PoolBuilder = 'aws' | 'okta' | 'github' | 'k8s';

export type SourceBuilder = PoolBuilder | 'gcp' | 'docker';

export type Fields = Record<string, unknown>;

export interface RulePin {
  ruleId: string;
  version: number;
  kind: Kind;
  type: RuleType;
  aggregation?: boolean;
  source?: 'custom';
}

export interface BurstLimits {
  minCount: number;
  maxSpreadSeconds: number;
}

export interface Burst {
  count: number;
  spreadSeconds: number;
  cycle?: Record<string, unknown[]>;
}

export interface PackScenario {
  id: string;
  rule: RulePin;
  builder: SourceBuilder;
  truth: 'attack' | 'benign' | 'expected_middle';
  provenance: Provenance;
  variantKind: VariantKind;
  twinClass?: TwinClass;
  baseScenarioId?: string;
  derivedFromContext?: boolean;
  fields: Fields;
  changedIndicators: string[];
  hour: number;
  variants: Fields[];
  burst?: Burst;
  history?: Fields[];
  attributeBy?: string;
  optional?: boolean;
  burstLimits?: BurstLimits;
  fixedKeys?: string[];
  repeatFields?: Fields;
}
