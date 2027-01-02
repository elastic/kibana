/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { EuiLink } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';

export const TimeRangeLimitExplanation = ({
  learnMoreHref,
  onLearnMoreClick,
}: {
  learnMoreHref?: string;
  onLearnMoreClick: () => void;
}) => (
  <FormattedMessage
    id="metricsExperience.grid.timeRangeLimitExplanationDescription"
    defaultMessage="Elasticsearch sets how far back to scan to find the list of metrics that are ingesting data. Metrics that only sent data earlier are not included. <link>Learn more</link>"
    values={{
      link: (chunks) =>
        learnMoreHref ? (
          <EuiLink
            href={learnMoreHref}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onLearnMoreClick}
            data-test-subj="metricsExperienceTimeRangeLimitLearnMore"
          >
            {chunks}
          </EuiLink>
        ) : (
          <>{chunks}</>
        ),
    }}
  />
);
