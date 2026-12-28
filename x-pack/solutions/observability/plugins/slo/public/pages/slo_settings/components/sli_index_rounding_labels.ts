/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { SliIndexRoundingValue } from './to_global_settings_update';

export const SLI_INDEX_ROUNDING_LABELS: Readonly<
  Record<SliIndexRoundingValue['rounding'], string>
> = {
  monthly: i18n.translate('xpack.slo.globalSettings.rounding.monthly', {
    defaultMessage: 'Monthly',
  }),
  weekly: i18n.translate('xpack.slo.globalSettings.rounding.weekly', {
    defaultMessage: 'Weekly',
  }),
  daily: i18n.translate('xpack.slo.globalSettings.rounding.daily', {
    defaultMessage: 'Daily',
  }),
};
