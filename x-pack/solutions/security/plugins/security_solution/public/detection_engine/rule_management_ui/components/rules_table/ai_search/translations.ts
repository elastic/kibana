/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { RuleAiSearchUnavailableReason } from '../../../../../../common/api/detection_engine/rule_management';

export const UNAVAILABLE_REASONS: Record<RuleAiSearchUnavailableReason, string> = {
  license: i18n.translate('xpack.securitySolution.detectionEngine.rules.aiSearch.reason.license', {
    defaultMessage:
      'AI search needs an Enterprise license, or the Security Complete tier on Serverless.',
  }),
  ai_features_off: i18n.translate(
    'xpack.securitySolution.detectionEngine.rules.aiSearch.reason.aiFeaturesOff',
    { defaultMessage: 'The "Use AI features" setting is off in this space.' }
  ),
  models_missing: i18n.translate(
    'xpack.securitySolution.detectionEngine.rules.aiSearch.reason.modelsMissing',
    {
      defaultMessage:
        'The embedding or the rerank model of the Elastic Inference Service is not available.',
    }
  ),
};
