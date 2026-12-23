/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export interface StepDeprecationInfo {
  replacementStepType?: string;
  message?: string;
}

export interface StepPrefixDeprecationInfo {
  /** Prefix to match against step type (e.g., 'inference.' matches 'inference.completion') */
  prefix: string;
  deprecation: StepDeprecationInfo;
}

const SLACK_V1_DEPRECATION: StepDeprecationInfo = {
  message: 'This step uses a legacy Slack connector. Use the current Slack connector instead.',
};

export const DEPRECATED_STEP_METADATA: Record<string, StepDeprecationInfo> = {
  'kibana.createCase': {
    replacementStepType: 'cases.createCase',
  },
  'kibana.getCase': {
    replacementStepType: 'cases.getCase',
  },
  'kibana.updateCase': {
    replacementStepType: 'cases.updateCase',
  },
  'kibana.addCaseComment': {
    replacementStepType: 'cases.addComment',
  },
  'kibana.createCaseDefaultSpace': {
    replacementStepType: 'cases.createCase',
  },
  'kibana.getCaseDefaultSpace': {
    replacementStepType: 'cases.getCase',
  },
  'kibana.updateCaseDefaultSpace': {
    replacementStepType: 'cases.updateCase',
  },
  'kibana.addCaseCommentDefaultSpace': {
    replacementStepType: 'cases.addComment',
  },
  slack: SLACK_V1_DEPRECATION,
};

/**
 * Prefix-based deprecation for step types. Any step type starting with one of these
 * prefixes is treated as deprecated. This avoids enumerating every sub-action when an
 * entire connector family is superseded by a purpose-built step.
 */
export const DEPRECATED_STEP_PREFIX_METADATA: StepPrefixDeprecationInfo[] = [
  { prefix: 'inference.', deprecation: { replacementStepType: 'ai.prompt' } },
  { prefix: 'bedrock.', deprecation: { replacementStepType: 'ai.prompt' } },
  { prefix: 'gen-ai.', deprecation: { replacementStepType: 'ai.prompt' } },
  { prefix: 'gemini.', deprecation: { replacementStepType: 'ai.prompt' } },
  {
    prefix: 'slack_api.',
    deprecation: SLACK_V1_DEPRECATION,
  },
  {
    prefix: 'crowdstrike.',
    deprecation: {
      message:
        'This step uses a legacy CrowdStrike connector. Use the CrowdStrike Falcon connector instead.',
    },
  },
  {
    prefix: 'sentinelone.',
    deprecation: {
      message:
        'This step uses a legacy SentinelOne connector. Use the SentinelOne (v2) connector instead.',
    },
  },
  {
    prefix: 'microsoft_defender_endpoint.',
    deprecation: {
      message:
        'This step uses a legacy Microsoft Defender for Endpoint connector. Use the Microsoft Defender for Endpoint (v2) connector instead.',
    },
  },
];

export function getStepPrefixDeprecationInfo(stepType: string): StepDeprecationInfo | undefined {
  for (const { prefix, deprecation } of DEPRECATED_STEP_PREFIX_METADATA) {
    if (stepType.startsWith(prefix)) {
      return deprecation;
    }
  }
  return undefined;
}

export function getStepDeprecationInfo(stepType: string): StepDeprecationInfo | undefined {
  const exact = DEPRECATED_STEP_METADATA[stepType];
  if (exact) {
    return exact;
  }
  return getStepPrefixDeprecationInfo(stepType);
}

export function isDeprecatedStepType(stepType: string): boolean {
  return getStepDeprecationInfo(stepType) !== undefined;
}

/** Returns true for connectors that a newer connector replaces in Workflows. LLM connectors stay usable through `ai.prompt`. */
export function isLegacyConnectorType(actionTypeId: string): boolean {
  return actionTypeId === '.slack' || actionTypeId === '.slack_api';
}

export function getDeprecatedStepMessage(
  stepType: string,
  deprecation: StepDeprecationInfo
): string {
  if (deprecation.message) {
    return deprecation.message;
  }
  if (deprecation.replacementStepType) {
    return `Step type "${stepType}" is deprecated. Use "${deprecation.replacementStepType}" instead.`;
  }
  return `Step type "${stepType}" is deprecated.`;
}
