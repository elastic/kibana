/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ContractScenario } from './contract';
import { DEFAULT_CONTRACT_SETTINGS } from './contract';
import { classifyAll, classifyById } from './mock_model';
import type { MockReply } from './mock_model';

const keys = (...names: string[]) => names.map((key) => ({ key }));

const AUTO_CLOSE = {
  autoCloseEnabled: true,
  autoCloseConfidenceScoreMinThreshold: 0.9,
  autoCloseConfidenceScoreMaxThreshold: 1,
};

/** The scenarios that the original workflow and each copy of it must answer the same way. */
export const CONTRACT_SCENARIOS: ContractScenario[] = [
  {
    id: 'true-positive',
    description: 'two alerts that the model calls true positives',
    paths: ['standalone', 'worker'],
    alerts: keys('a1', 'a2'),
    replies: () => [classifyAll('true_positive', 0.95)],
  },
  {
    id: 'false-positive',
    description: 'two alerts that the model calls false positives',
    paths: ['standalone', 'worker'],
    alerts: keys('a1', 'a2'),
    replies: () => [classifyAll('false_positive', 0.8)],
  },
  {
    id: 'inconclusive',
    description: 'two alerts that the model cannot decide',
    paths: ['standalone', 'worker'],
    alerts: keys('a1', 'a2'),
    replies: () => [classifyAll('inconclusive', 0.4)],
  },
  {
    id: 'mixed-batch',
    description: 'one alert of each classification in one call',
    paths: ['standalone', 'worker'],
    alerts: keys('tp', 'fp', 'inc'),
    replies: ({ idOf }) => [
      classifyById({
        [idOf('tp')]: { classification: 'true_positive', confidence: 0.9 },
        [idOf('fp')]: { classification: 'false_positive', confidence: 0.7 },
        [idOf('inc')]: { classification: 'inconclusive', confidence: 0.3 },
      }),
    ],
  },
  {
    id: 'auto-close-thresholds',
    description: 'false positives below, at and above the minimum, and a true positive',
    paths: ['standalone', 'worker'],
    alerts: keys('below', 'at-min', 'above', 'tp'),
    settings: AUTO_CLOSE,
    replies: ({ idOf }) => [
      classifyById({
        [idOf('below')]: { classification: 'false_positive', confidence: 0.89 },
        [idOf('at-min')]: { classification: 'false_positive', confidence: 0.9 },
        [idOf('above')]: { classification: 'false_positive', confidence: 1 },
        [idOf('tp')]: { classification: 'true_positive', confidence: 0.99 },
      }),
    ],
  },
  {
    id: 'auto-close-range',
    description:
      'a minimum of 0.5 and a maximum of 0.8, with confidence on both sides of the maximum',
    paths: ['standalone', 'worker'],
    alerts: keys('inside', 'over-max'),
    settings: {
      autoCloseEnabled: true,
      autoCloseConfidenceScoreMinThreshold: 0.5,
      autoCloseConfidenceScoreMaxThreshold: 0.8,
    },
    replies: ({ idOf }) => [
      classifyById({
        [idOf('inside')]: { classification: 'false_positive', confidence: 0.7 },
        [idOf('over-max')]: { classification: 'false_positive', confidence: 0.95 },
      }),
    ],
  },
  {
    id: 'auto-close-off',
    description: 'a confident false positive while auto-close is off',
    paths: ['standalone', 'worker'],
    alerts: keys('a1'),
    replies: () => [classifyAll('false_positive', 0.99)],
  },
  {
    id: 'custom-prefix',
    description: 'a custom tag prefix with auto-close on',
    paths: ['standalone', 'worker'],
    alerts: keys('a1', 'a2'),
    settings: { ...AUTO_CLOSE, tagPrefix: 'contract-custom' },
    replies: () => [classifyAll('false_positive', 0.95)],
  },
  {
    id: 'large-batch',
    description: '51 alerts, which the workflow splits into two model calls',
    paths: ['standalone', 'worker'],
    alerts: keys(...Array.from({ length: 51 }, (_, index) => `a${String(index).padStart(2, '0')}`)),
    replies: () => [classifyAll('false_positive', 0.6), classifyAll('false_positive', 0.6)],
  },
  {
    id: 'reply-with-extra-ids',
    description: 'the reply repeats one id and adds an id that was not asked about',
    paths: ['standalone', 'worker'],
    alerts: keys('a1', 'a2'),
    replies: () => [
      (requestAlertIds): MockReply => {
        const { verdicts } = classifyAll('true_positive', 0.9)(requestAlertIds) as Extract<
          MockReply,
          { kind: 'verdicts' }
        >;
        return {
          kind: 'verdicts',
          verdicts: [
            ...verdicts,
            { ...verdicts[0], classification: 'false_positive' },
            { id: 'not-in-the-prompt', classification: 'true_positive', confidence_score: 0.9 },
          ],
        };
      },
    ],
  },
  {
    id: 'missing-verdict',
    description: 'the reply leaves out one of the two alerts',
    paths: ['standalone', 'worker'],
    alerts: keys('a1', 'a2'),
    replies: ({ idOf }) => [
      classifyById({ [idOf('a1')]: { classification: 'true_positive', confidence: 0.9 } }),
    ],
  },
  {
    id: 'model-error-then-success',
    description: 'the model fails once, and the workflow retries and gets a verdict',
    paths: ['standalone', 'worker'],
    alerts: keys('a1'),
    replies: () => [
      { kind: 'error', statusCode: 500, message: 'mocked model failure' },
      classifyAll('true_positive', 0.9),
    ],
  },
  {
    id: 'model-error-exhausted',
    description: 'the model fails on every attempt',
    paths: ['standalone', 'worker'],
    alerts: keys('a1'),
    replies: () =>
      Array.from({ length: 4 }, () => ({
        kind: 'error' as const,
        statusCode: 500,
        message: 'mocked model failure',
      })),
  },
  {
    id: 'already-analyzed',
    description: 'one alert already has the analysis tag and one does not',
    paths: ['standalone', 'worker'],
    alerts: [{ key: 'done', workflowTags: [DEFAULT_CONTRACT_SETTINGS.tagPrefix] }, { key: 'new' }],
    replies: () => [classifyAll('true_positive', 0.9)],
  },
  {
    id: 'workflow-disabled',
    description: 'the workflow is switched off in the configuration',
    paths: ['standalone', 'worker'],
    alerts: keys('a1'),
    settings: { workflowEnabled: false },
    replies: () => [],
  },
  {
    id: 'no-connector',
    description: 'the configuration has no connector',
    paths: ['standalone', 'worker'],
    alerts: keys('a1'),
    settings: { hasConnector: false },
    replies: () => [],
  },
];
