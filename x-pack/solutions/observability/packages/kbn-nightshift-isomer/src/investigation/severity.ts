/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { BadgeColor } from '@kbn/isomer-components';
import type { Severity } from '@kbn/significant-events-schema';

// The only severity label map lives in the nightshift public plugin, which the server cannot import.
export const SEVERITY_LABELS: Record<Severity, string> = {
  critical: i18n.translate('xpack.nightshiftIsomer.investigation.severity.critical', {
    defaultMessage: 'Critical',
  }),
  high: i18n.translate('xpack.nightshiftIsomer.investigation.severity.high', {
    defaultMessage: 'High',
  }),
  medium: i18n.translate('xpack.nightshiftIsomer.investigation.severity.medium', {
    defaultMessage: 'Medium',
  }),
  low: i18n.translate('xpack.nightshiftIsomer.investigation.severity.low', {
    defaultMessage: 'Low',
  }),
};

export const SEVERITY_BADGES: Record<Severity, BadgeColor> = {
  critical: 'danger',
  high: 'risk',
  medium: 'warning',
  low: 'neutral',
};
