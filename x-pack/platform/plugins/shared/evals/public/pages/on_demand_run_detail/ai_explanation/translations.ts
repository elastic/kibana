/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { CiRunExplanation } from '../../../../common/ci_runs/explain';

export const aiExplanationStrings = {
  explainButton: i18n.translate('xpack.evals.onDemandRun.ai.explainButton', {
    defaultMessage: 'Explain with AI',
  }),
  explainingButton: i18n.translate('xpack.evals.onDemandRun.ai.explainingButton', {
    defaultMessage: 'Explaining…',
  }),
  regenerate: i18n.translate('xpack.evals.onDemandRun.ai.regenerate', {
    defaultMessage: 'Regenerate',
  }),
  copy: i18n.translate('xpack.evals.onDemandRun.ai.copy', { defaultMessage: 'Copy' }),
  copied: i18n.translate('xpack.evals.onDemandRun.ai.copied', {
    defaultMessage: 'Explanation copied',
  }),
  continueInChat: i18n.translate('xpack.evals.onDemandRun.ai.continueInChat', {
    defaultMessage: 'Continue in chat',
  }),
  hide: i18n.translate('xpack.evals.onDemandRun.ai.hide', { defaultMessage: 'Hide' }),
  evidenceTitle: i18n.translate('xpack.evals.onDemandRun.ai.evidenceTitle', {
    defaultMessage: 'Evidence',
  }),
  nextStepsTitle: i18n.translate('xpack.evals.onDemandRun.ai.nextStepsTitle', {
    defaultMessage: 'Next steps',
  }),
  errorTitle: i18n.translate('xpack.evals.onDemandRun.ai.errorTitle', {
    defaultMessage: 'Could not explain this',
  }),
  getFooter: (connectorName: string, generatedAt: string, cached: boolean) =>
    i18n.translate('xpack.evals.onDemandRun.ai.footer', {
      defaultMessage:
        'AI-generated with {connectorName} at {time}{cached, select, true { (cached)} other {}}. It can be wrong; check the logs and results.',
      values: {
        connectorName,
        time: new Date(generatedAt).toLocaleTimeString(),
        cached: String(cached),
      },
    }),
  getConfidence: (confidence: CiRunExplanation['confidence']) =>
    i18n.translate('xpack.evals.onDemandRun.ai.confidence', {
      defaultMessage: '{confidence} confidence',
      values: { confidence },
    }),
  getChatMessage: (headline: string, summary: string, context: string) =>
    i18n.translate('xpack.evals.onDemandRun.ai.chatMessage', {
      defaultMessage:
        'Help me investigate this on-demand LLM eval run.\n\nAI summary so far: {headline} {summary}\n\nRun context:\n{context}',
      values: { headline, summary, context },
    }),
  causes: {
    none: i18n.translate('xpack.evals.onDemandRun.ai.cause.none', {
      defaultMessage: 'No problem found',
    }),
    model_quality: i18n.translate('xpack.evals.onDemandRun.ai.cause.modelQuality', {
      defaultMessage: 'Model quality',
    }),
    test_assertion: i18n.translate('xpack.evals.onDemandRun.ai.cause.testAssertion', {
      defaultMessage: 'Test assertion',
    }),
    infrastructure: i18n.translate('xpack.evals.onDemandRun.ai.cause.infrastructure', {
      defaultMessage: 'Infrastructure',
    }),
    rate_limited: i18n.translate('xpack.evals.onDemandRun.ai.cause.rateLimited', {
      defaultMessage: 'Rate limited',
    }),
    auth: i18n.translate('xpack.evals.onDemandRun.ai.cause.auth', {
      defaultMessage: 'Auth error',
    }),
    timeout: i18n.translate('xpack.evals.onDemandRun.ai.cause.timeout', {
      defaultMessage: 'Timeout',
    }),
    unknown: i18n.translate('xpack.evals.onDemandRun.ai.cause.unknown', {
      defaultMessage: 'Unclear cause',
    }),
  } satisfies Record<CiRunExplanation['cause'], string>,
};
