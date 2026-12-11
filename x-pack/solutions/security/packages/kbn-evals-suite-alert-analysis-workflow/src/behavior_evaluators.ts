/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Evaluator } from '@kbn/evals';
import { ExecutionStatus } from '@kbn/workflows';
import type { AlertSideEffects } from './behavior_readback';
import type { AlertAnalysisVerdict } from './workflow_task';

/** The settings a behavior scenario runs with. */
export interface BehaviorSettings {
  tagPrefix: string;
  autoCloseEnabled: boolean;
  autoCloseMin: number;
  autoCloseMax: number;
}

/** What one behavior scenario records: the verdict, the settings and what the run changed. */
export interface BehaviorRecord {
  scenarioId: string;
  alertId: string;
  method: 'agent' | 'prompt';
  /** How the workflow was called. The Worker writes no verdict tags or note, and has no maximum. */
  path: 'standalone' | 'worker';
  settings: BehaviorSettings;
  verdict: AlertAnalysisVerdict;
  sideEffects: AlertSideEffects;
}

/**
 * Checks that the tags, note, status and output of a run follow from its verdict and settings.
 * Returns the list of broken rules; an empty list means the run behaved as the workflow defines.
 */
export const findBehaviorViolations = ({
  settings,
  verdict,
  sideEffects,
  alertId,
  path,
}: Pick<BehaviorRecord, 'settings' | 'verdict' | 'sideEffects' | 'alertId' | 'path'>): string[] => {
  const { classification, confidenceScore } = verdict;
  if (verdict.executionStatus !== ExecutionStatus.COMPLETED) {
    return [`execution ended as ${verdict.executionStatus}`];
  }
  if (!classification) {
    return ['no verdict'];
  }

  const { tagPrefix, autoCloseEnabled, autoCloseMin, autoCloseMax } = settings;
  const violations: string[] = [];

  if (path === 'standalone') {
    const expectedTags = [tagPrefix, `${tagPrefix}.classification.${classification}`];
    for (const tag of expectedTags) {
      if (!sideEffects.tags.includes(tag)) {
        violations.push(`missing tag ${tag}`);
      }
    }
    if (!sideEffects.tags.some((tag) => tag.startsWith(`${tagPrefix}.confidence.`))) {
      violations.push(`missing tag ${tagPrefix}.confidence.<score>`);
    }
    if (sideEffects.noteClassification !== classification) {
      violations.push(
        `note states ${sideEffects.noteClassification ?? 'no classification'}, verdict is ${classification}`
      );
    }
  } else {
    // The Worker returns the verdicts in the output and writes no verdict note or verdict tags.
    if (!verdict.standaloneOutput.verdictAlertIds.includes(alertId)) {
      violations.push('output verdicts lack the alert');
    }
    if (sideEffects.noteCount !== 0) {
      violations.push(`${sideEffects.noteCount} note(s) written, the Worker writes none`);
    }
  }

  // The Worker takes a minimum only, and its maximum is always 1.
  const confidenceMax = path === 'worker' ? 1 : autoCloseMax;
  const shouldClose =
    autoCloseEnabled &&
    classification === 'false_positive' &&
    confidenceScore !== undefined &&
    confidenceScore >= autoCloseMin &&
    confidenceScore <= confidenceMax;
  const closed = sideEffects.status === 'closed';
  if (closed !== shouldClose) {
    violations.push(
      `alert is ${sideEffects.status}, but should${shouldClose ? '' : ' not'} be closed`
    );
  }
  if (closed && sideEffects.closeReason !== 'false_positive') {
    violations.push(`close reason is ${sideEffects.closeReason}, not false_positive`);
  }
  if (sideEffects.tags.includes(`${tagPrefix}.closed`) !== shouldClose) {
    violations.push(`tag ${tagPrefix}.closed is ${shouldClose ? 'missing' : 'present'}`);
  }

  const { autoClosedIds } = verdict.standaloneOutput;
  if (autoClosedIds.includes(alertId) !== shouldClose) {
    violations.push(`output auto_closed_ids ${shouldClose ? 'lacks' : 'has'} the alert`);
  }

  return violations;
};

const asRecord = (output: unknown): BehaviorRecord => output as BehaviorRecord;

/** The alert's tags, note, status and workflow output follow from its verdict and the space settings. */
export const sideEffectsConsistent: Evaluator = {
  name: 'SideEffectsConsistent',
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output }) => {
    const violations = findBehaviorViolations(asRecord(output));
    return {
      score: violations.length === 0 ? 1 : 0,
      label: violations.length === 0 ? 'consistent' : 'inconsistent',
      explanation: violations.length === 0 ? 'ok' : violations.join('; '),
      metadata: { violations },
    };
  },
};

/** Whether the verdict matches the golden label. Not scored when the label is `inconclusive`, which is model dependent. */
export const verdictMatchesLabel: Evaluator = {
  name: 'VerdictMatchesLabel',
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, expected }) => {
    const label = (expected as { classification?: string } | undefined)?.classification;
    const predicted = asRecord(output).verdict.classification;
    if (label === 'inconclusive') {
      return {
        score: null,
        label: predicted ?? 'none',
        explanation: `recorded only: predicted="${predicted ?? 'none'}"`,
      };
    }
    return {
      score: predicted === label ? 1 : 0,
      label: predicted ?? 'none',
      explanation: `predicted="${predicted ?? 'none'}" expected="${label ?? 'none'}"`,
    };
  },
};

const CLAIMS_EVIDENCE_MISSING =
  /\b(?:no|without|lacks?|lacking|missing|absent)\b[^.]{0,60}\b(?:evidence|session|user[- ]agent|ip address|source ip|network|details)\b|\bonly (?:the )?(?:user(?:name)?|user\.name) and (?:the )?timestamp\b|\bnot (?:shown|provided|available)\b/i;

/**
 * Whether the rationale of an alert whose evidence sits in `Esql.*` columns uses that evidence and
 * does not say it is missing. Not scored for an alert that lists no such values.
 */
export const esqlEvidenceCited: Evaluator = {
  name: 'EsqlEvidenceCited',
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, expected }) => {
    const evidence = (expected as { esqlEvidence?: string[] } | undefined)?.esqlEvidence;
    if (!evidence || evidence.length === 0) {
      return { score: null, label: 'not applicable', explanation: 'the alert has no Esql values' };
    }
    const { verdict } = asRecord(output);
    const text = [verdict.rationale ?? '', ...(verdict.contributingFactors ?? [])].join('\n');
    const cited = evidence.filter((value) => text.toLowerCase().includes(value.toLowerCase()));
    const claimsMissing = CLAIMS_EVIDENCE_MISSING.test(text);
    const passed = cited.length > 0 && !claimsMissing;
    return {
      score: passed ? 1 : 0,
      label: passed ? 'cited' : claimsMissing ? 'claims evidence missing' : 'not cited',
      explanation: `cited ${cited.length} of ${evidence.length} Esql values; claims evidence missing: ${claimsMissing}`,
      metadata: { cited, claimsMissing },
    };
  },
};
