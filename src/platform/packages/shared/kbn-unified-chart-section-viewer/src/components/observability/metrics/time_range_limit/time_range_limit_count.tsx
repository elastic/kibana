/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { TimeRangeLimitInfo } from './time_range_limit_info';

/** Metric count, with the 1 day coverage sentence and info icon when the lookup was limited. */
export const TimeRangeLimitCount = ({
  count,
  limited,
  learnMoreHref,
  onLearnMoreClick,
}: {
  count: number;
  limited: boolean;
  learnMoreHref?: string;
  onLearnMoreClick: () => void;
}) => (
  <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
    <EuiFlexItem grow={false}>
      <EuiText size="s">
        {limited ? (
          <FormattedMessage
            id="metricsExperience.grid.timeRangeLimitCountLabel"
            defaultMessage="<bold>{count} {count, plural, one {metric} other {metrics}}</bold> ingesting data in the last 1 day of the selected time range"
            values={{
              count,
              bold: (chunks) => <strong>{chunks}</strong>,
            }}
          />
        ) : (
          <strong>
            {i18n.translate('metricsExperience.grid.metricsCount.label', {
              defaultMessage: '{count} {count, plural, one {metric} other {metrics}}',
              values: { count },
            })}
          </strong>
        )}
      </EuiText>
    </EuiFlexItem>
    {limited && (
      <EuiFlexItem grow={false}>
        <TimeRangeLimitInfo learnMoreHref={learnMoreHref} onLearnMoreClick={onLearnMoreClick} />
      </EuiFlexItem>
    )}
  </EuiFlexGroup>
);
