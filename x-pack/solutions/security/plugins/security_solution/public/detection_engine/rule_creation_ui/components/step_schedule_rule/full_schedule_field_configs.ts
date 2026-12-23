/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { FieldConfig } from '../../../../shared_imports';
import { dateMathValidator } from '../../validators/date_math_validator';

const DATE_MATH_HELP_TEXT = i18n.translate(
  'xpack.securitySolution.detectionEngine.ruleManagement.fields.from.helpText',
  {
    defaultMessage: 'Date math expression, e.g. "now", "now-3d", "now+2m".',
  }
);

export const FULL_SCHEDULE_FROM_FIELD_CONFIG: FieldConfig<string> = {
  label: i18n.translate('xpack.securitySolution.detectionEngine.ruleManagement.fields.from.label', {
    defaultMessage: 'From',
  }),
  helpText: DATE_MATH_HELP_TEXT,
  validations: [{ validator: dateMathValidator }],
};

export const FULL_SCHEDULE_TO_FIELD_CONFIG: FieldConfig<string> = {
  label: i18n.translate('xpack.securitySolution.detectionEngine.ruleManagement.fields.to.label', {
    defaultMessage: 'To',
  }),
  helpText: DATE_MATH_HELP_TEXT,
  validations: [{ validator: dateMathValidator }],
};
