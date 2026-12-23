/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import dateMath from '@kbn/datemath';
import { i18n } from '@kbn/i18n';
import type { FormData, ValidationFunc } from '../../../shared_imports';

const INVALID_DATE_MATH = i18n.translate(
  'xpack.securitySolution.detectionEngine.ruleManagement.validation.dateMath.invalid',
  {
    defaultMessage: 'Date math is invalid. Valid examples: "now", "now-3h", "now+2m".',
  }
);

export const dateMathValidator: ValidationFunc<FormData, string, string> = (data) => {
  const { path, value } = data;

  // `parse` returns an invalid moment for strings it can't read, e.g. "random"
  if (!dateMath.parse(value)?.isValid()) {
    return { code: 'ERR_DATE_MATH_INVALID', path, message: INVALID_DATE_MATH };
  }
};
