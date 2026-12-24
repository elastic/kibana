/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

const getSpikeMarkerLabel = (before: number, after: number, date: string): string =>
  i18n.translate('xpack.securitySolution.entityAnalytics.overview.riskPosture.spike.markerLabel', {
    defaultMessage:
      'Spike: Critical and High entities rose from {before} to {after}, {date}',
    values: { before, after, date },
  });

const SPIKE_BADGE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.riskPosture.spike.badge',
  { defaultMessage: 'Spike' }
);

interface RiskSpikeFlagProps {
  before: number;
  after: number;
  date: string;
}

export const RiskSpikeFlag: React.FC<RiskSpikeFlagProps> = ({ before, after, date }) => (
  <EuiBadge
    color="danger"
    iconType="flag"
    role="img"
    aria-label={getSpikeMarkerLabel(before, after, date)}
  >
    {SPIKE_BADGE}
  </EuiBadge>
);

