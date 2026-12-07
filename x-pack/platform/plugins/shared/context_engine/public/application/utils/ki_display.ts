/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { ACTION_POLICY_KI_TYPE, RULE_KI_TYPE } from '@kbn/agent-builder-elastic-ai-index-ki-types';

export const noneValueLabel = i18n.translate('xpack.contextEngine.aiIndexDetail.listKi.noneValue', {
  defaultMessage: 'None',
});

/** Display labels for KI types whose id should not be shown as-is (ids stay stable for indexed documents). */
const KI_TYPE_LABEL_OVERRIDES: Readonly<Record<string, string>> = {
  [RULE_KI_TYPE]: 'universal alerting rule',
  [ACTION_POLICY_KI_TYPE]: 'universal alerting action policy',
};

export const formatKiTypeLabel = (type: string): string =>
  KI_TYPE_LABEL_OVERRIDES[type] ?? type.replace(/[._]/g, ' ');
