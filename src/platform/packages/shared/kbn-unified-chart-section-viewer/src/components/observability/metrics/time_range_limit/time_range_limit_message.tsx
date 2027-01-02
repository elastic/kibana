/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import type { SerializedStyles } from '@emotion/react';
import { EuiEmptyPrompt, EuiFlexGroup, EuiFlexItem, EuiIcon, type IconType } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { IconChartBarStacked } from '@kbn/chart-icons';
import { FormattedEsInterval } from './formatted_es_interval';
import { TimeRangeLimitExplanation } from './time_range_limit_explanation';

/** Centered message shown when the limited lookup returned no metrics but the search has rows. */
export const TimeRangeLimitMessage = ({
  sectionCss,
  period,
  learnMoreHref,
  onLearnMoreClick,
}: {
  sectionCss: SerializedStyles;
  /** Elasticsearch interval the lookup was narrowed to, such as "1d". */
  period: string;
  learnMoreHref?: string;
  onLearnMoreClick: () => void;
}) => (
  <EuiFlexGroup
    direction="column"
    gutterSize="s"
    tabIndex={-1}
    data-test-subj="metricsExperienceRendered"
    css={sectionCss}
  >
    <EuiFlexItem>
      <EuiEmptyPrompt
        data-test-subj="metricsExperienceTimeRangeLimitEmpty"
        icon={
          <EuiIcon
            type={IconChartBarStacked as IconType}
            size="l"
            aria-hidden={true}
            data-test-subj="metricsExperienceTimeRangeLimitEmptyIcon"
          />
        }
        title={
          <h2>
            <FormattedMessage
              id="metricsExperience.grid.timeRangeLimitEmptyTitle"
              defaultMessage="No metrics ingesting data in the last {period} of the selected time range."
              values={{ period: <FormattedEsInterval interval={period} /> }}
            />
          </h2>
        }
        body={
          <TimeRangeLimitExplanation
            learnMoreHref={learnMoreHref}
            onLearnMoreClick={onLearnMoreClick}
          />
        }
      />
    </EuiFlexItem>
  </EuiFlexGroup>
);
