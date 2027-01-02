/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { BadgeColor } from '@kbn/isomer-components';
import type { NotifiableInvestigation } from '../types';

type Status = NonNullable<NotifiableInvestigation['status']>;

export const STATUS_BADGES: Record<Status, BadgeColor> = {
  open: 'primary',
  closed: 'neutral',
};

export const STATUS_LABELS: Record<Status, string> = {
  open: i18n.translate('xpack.nightshiftIsomer.investigation.status.open', {
    defaultMessage: 'Open',
  }),
  closed: i18n.translate('xpack.nightshiftIsomer.investigation.status.closed', {
    defaultMessage: 'Closed',
  }),
};
