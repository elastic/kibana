/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LineCounter, parseDocument, stringify, visit } from 'yaml';
import { buildWorkflowLookup, type StepInfo } from '@kbn/workflows-yaml';

export interface StepRisk {
  /** True when the step runs without a confirmation dialog. */
  safe: boolean;
  /** True when the step deletes or mutates existing data; the dialog uses the danger color. */
  destructive: boolean;
}

const SAFE: StepRisk = { safe: true, destructive: false };
const UNSAFE: StepRisk = { safe: false, destructive: false };
const DESTRUCTIVE: StepRisk = { safe: false, destructive: true };

/**
 * Step types audited by hand. Every other step type asks for confirmation.
 */
const STEP_RISKS: ReadonlyMap<string, StepRisk> = new Map(
  Object.entries({
    console: SAFE,
    'data.set': SAFE,
    'data.map': SAFE,
    'data.filter': SAFE,
    'data.find': SAFE,
    'data.dedupe': SAFE,
    'data.aggregate': SAFE,
    'data.concat': SAFE,
    'data.parseJson': SAFE,
    'data.regexExtract': SAFE,
    'data.regexReplace': SAFE,
    'data.stringifyJson': SAFE,
    if: SAFE,
    foreach: SAFE,
    while: SAFE,
    wait: SAFE,
    waitForInput: SAFE,
    waitForApproval: SAFE,
    switch: SAFE,
    parallel: SAFE,
    merge: SAFE,
    'loop.break': SAFE,
    'loop.continue': SAFE,
    'workflow.output': SAFE,
    'workflow.fail': SAFE,
    'elasticsearch.search': SAFE,
    'elasticsearch.esql.query': SAFE,
    'elasticsearch.indices.exists': SAFE,
    'kibana.getCase': SAFE,
    'kibana.streams.list': SAFE,
    'kibana.streams.get': SAFE,
    'kibana.streams.getSignificantEvents': SAFE,
    'cases.getCase': SAFE,
    'cases.getCases': SAFE,
    'cases.findCases': SAFE,
    'cases.findSimilarCases': SAFE,
    'cases.getAllAttachments': SAFE,
    'cases.getCasesByAlertId': SAFE,
    // Slack read-only actions (.slack2 connector).
    'slack2.searchMessages': SAFE,
    'slack2.listChannels': SAFE,
    'slack2.resolveChannelId': SAFE,
    'elasticsearch.indices.delete': DESTRUCTIVE,
    'cases.deleteCases': DESTRUCTIVE,
    'cases.deleteObservable': DESTRUCTIVE,
    'cases.deleteAttachments': DESTRUCTIVE,
    'cases.bulkDeleteObservables': DESTRUCTIVE,
  })
);

/** Classifies a step type. Unknown steps fail closed. */
export const getStepRisk = (stepType: string): StepRisk => STEP_RISKS.get(stepType) ?? UNSAFE;

const WAIT_STEPS_WITH_CHANNELS = new Set(['waitForInput', 'waitForApproval']);

/**
 * Classifies one step. A wait step with `channels` sends messages through connectors
 * before it pauses, so it asks like a connector step.
 */
const getRiskOf = ({ stepType, stepYamlNode }: StepInfo): StepRisk =>
  WAIT_STEPS_WITH_CHANNELS.has(stepType) && stepYamlNode.hasIn(['with', 'channels'])
    ? UNSAFE
    : getStepRisk(stepType);

export interface UnsafeStep {
  step: StepInfo;
  risk: StepRisk;
}

/** Returns the steps that need confirmation, in workflow order. */
export const findUnsafeSteps = (steps: StepInfo[]): UnsafeStep[] =>
  steps.map((step) => ({ step, risk: getRiskOf(step) })).filter(({ risk }) => !risk.safe);

/**
 * Expands YAML aliases, so a step lookup sees the same step names and types the
 * workflow runs with. The workflow parser resolves aliases; the lookup does not.
 * Returns an error for a recursive alias or too many aliases.
 */
export const resolveYamlAliases = (yaml: string): { yaml: string } | { error: string } => {
  const doc = parseDocument(yaml);
  let hasAlias = false;
  visit(doc, {
    Alias: () => {
      hasAlias = true;
      return visit.BREAK;
    },
  });
  if (!hasAlias || doc.errors.length > 0) {
    return { yaml };
  }
  try {
    // By default `stringify` writes shared objects back as aliases; write each copy in full.
    return {
      yaml: stringify(doc.toJS({ maxAliasCount: 100 }), { aliasDuplicateObjects: false }),
    };
  } catch (error) {
    return {
      error:
        error instanceof RangeError
          ? 'Workflow YAML has a recursive alias.'
          : `Workflow YAML aliases cannot be expanded: ${error.message}`,
    };
  }
};

/**
 * Parses workflow YAML into its steps. Returns an empty list when the YAML does not
 * parse, and an error when its aliases cannot be expanded.
 */
export const getWorkflowSteps = (yaml: string): { steps: StepInfo[] } | { error: string } => {
  const resolved = resolveYamlAliases(yaml);
  if ('error' in resolved) {
    return resolved;
  }
  const lineCounter = new LineCounter();
  const doc = parseDocument(resolved.yaml, { lineCounter });
  if (doc.errors.length > 0) {
    return { steps: [] };
  }
  return { steps: Object.values(buildWorkflowLookup(doc, lineCounter).steps) };
};
