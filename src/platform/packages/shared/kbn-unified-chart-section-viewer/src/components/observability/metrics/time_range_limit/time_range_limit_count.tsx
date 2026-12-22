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
import { FormattedEsInterval } from './formatted_es_interval';
import { TimeRangeLimitInfo } from './time_range_limit_info';

/** Metric count, naming the narrowed interval and showing an info icon when a period is set. */
export const TimeRangeLimitCount = ({
  count,
  period,
  learnMoreHref,
  onLearnMoreClick,
}: {
  count: number;
  /** Elasticsearch interval the lookup was narrowed to, such as "1d". Absent for a full-range count. */
  period?: string;
  learnMoreHref?: string;
  onLearnMoreClick: () => void;
}) => (
  <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
    <EuiFlexItem grow={false}>
      <EuiText size="s">
        {period ? (
          <FormattedMessage
            id="metricsExperience.grid.timeRangeLimitCountLabel"
            defaultMessage="<bold>{count} {count, plural, one {metric} other {metrics}}</bold> ingesting data in the last {period} of the selected time range"
            values={{
              count,
              period: <FormattedEsInterval interval={period} />,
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
    {period && (
      <EuiFlexItem grow={false}>
        <TimeRangeLimitInfo learnMoreHref={learnMoreHref} onLearnMoreClick={onLearnMoreClick} />
      </EuiFlexItem>
    )}
  </EuiFlexGroup>
);
