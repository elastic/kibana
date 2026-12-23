/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useState } from 'react';
import { css } from '@emotion/react';
import { EuiButtonEmpty, EuiPopover, EuiText, useGeneratedHtmlId } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { TimeRangeLimitExplanation } from './time_range_limit_explanation';

const timeRangeLimitInfoAriaLabel = i18n.translate(
  'metricsExperience.grid.timeRangeLimitInfoButtonAriaLabel',
  {
    defaultMessage: 'About the time range limit',
  }
);

/** Opens the time-range explanation. Focus stays in the panel so Learn more can be activated. */
export const TimeRangeLimitInfo = ({
  learnMoreHref,
  onLearnMoreClick,
}: {
  learnMoreHref?: string;
  onLearnMoreClick: () => void;
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const infoButtonId = useGeneratedHtmlId();

  return (
    <EuiPopover
      aria-labelledby={infoButtonId}
      button={
        <EuiButtonEmpty
          id={infoButtonId}
          iconType="info"
          size="s"
          color="text"
          flush="both"
          aria-label={timeRangeLimitInfoAriaLabel}
          data-test-subj="metricsExperienceTimeRangeLimitInfo"
          onClick={() => setIsOpen((open) => !open)}
        />
      }
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      hasArrow
      anchorPosition="upCenter"
      panelPaddingSize="s"
    >
      <EuiText
        size="s"
        css={css`
          max-width: 280px;
        `}
      >
        <TimeRangeLimitExplanation
          learnMoreHref={learnMoreHref}
          onLearnMoreClick={onLearnMoreClick}
        />
      </EuiText>
    </EuiPopover>
  );
};
