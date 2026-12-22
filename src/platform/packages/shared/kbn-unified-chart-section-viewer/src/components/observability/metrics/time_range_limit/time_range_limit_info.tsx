/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useEffect, useRef, useState } from 'react';
import { css } from '@emotion/react';
import { EuiIcon, EuiPopover, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { TimeRangeLimitExplanation } from './time_range_limit_explanation';

/** Stays open while the pointer moves from the icon onto the explanation, so Learn more can be clicked. */
export const TimeRangeLimitInfo = ({
  learnMoreHref,
  onLearnMoreClick,
}: {
  learnMoreHref?: string;
  onLearnMoreClick: () => void;
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const show = () => {
    clearTimeout(hideTimer.current);
    setIsOpen(true);
  };
  const scheduleHide = () => {
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setIsOpen(false), 250);
  };
  useEffect(() => () => clearTimeout(hideTimer.current), []);

  const label = i18n.translate('metricsExperience.grid.timeRangeLimitExplanationAriaLabel', {
    defaultMessage:
      'Elasticsearch sets how far back to scan to find the list of metrics that are ingesting data. Metrics that only sent data earlier are not included.',
  });

  return (
    <EuiPopover
      aria-label={label}
      button={
        <EuiIcon
          type="info"
          size="m"
          color="text"
          tabIndex={0}
          role="button"
          aria-label={label}
          css={css`
            cursor: pointer;
          `}
          data-test-subj="metricsExperienceTimeRangeLimitInfo"
          onMouseEnter={show}
          onMouseLeave={scheduleHide}
          onFocus={show}
          onBlur={scheduleHide}
          onClick={show}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              show();
            }
          }}
        />
      }
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      ownFocus={false}
      hasArrow
      anchorPosition="upCenter"
      panelPaddingSize="s"
      panelProps={{ onMouseEnter: show, onMouseLeave: scheduleHide }}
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
