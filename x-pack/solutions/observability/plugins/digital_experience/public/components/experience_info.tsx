/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import type { ReactNode } from 'react';
import { css } from '@emotion/react';
import { EuiButtonIcon, EuiLink, EuiPopover, EuiText, EuiToolTip } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import type { ApdexThreshold } from '../../common/apdex';
import {
  APDEX_FAIR_MIN,
  APDEX_GOOD_MIN,
  APDEX_TOLERATING_FACTOR,
  DEFAULT_APDEX_THRESHOLD_MS,
  formatApdexThreshold,
  formatSeconds,
} from '../../common/apdex';
import { MOBILE_TOLERATING_COLD_START_MS } from '../../common/experience_rating';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, DIGITAL_EXPERIENCE_EBT_ELEMENTS } from '../ebt_constants';
import { APDEX_RATING_LABELS } from '../utils/apdex_rating';
import { useFormatters } from '../hooks/use_formatters';

const contentCss = css({ maxWidth: 360 });

const APDEX_DOCS_URL = 'https://en.wikipedia.org/wiki/Apdex';

const INFO_LABEL = i18n.translate('xpack.digitalExperience.experienceInfo.infoLabel', {
  defaultMessage: 'How this is calculated',
});

const InfoPopover = ({
  testSubj,
  ebtElement,
  children,
}: {
  testSubj: string;
  ebtElement: string;
  children: ReactNode;
}) => {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <EuiPopover
      aria-label={INFO_LABEL}
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      anchorPosition="downCenter"
      panelPaddingSize="m"
      button={
        <EuiToolTip content={INFO_LABEL} disableScreenReaderOutput>
          <EuiButtonIcon
            iconType="info"
            size="xs"
            color="text"
            aria-label={INFO_LABEL}
            data-test-subj={testSubj}
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_EXPLANATION,
              element: ebtElement,
            })}
            onClick={() => setIsOpen((open) => !open)}
          />
        </EuiToolTip>
      }
    >
      <EuiText size="s" css={contentCss} data-test-subj={`${testSubj}Content`}>
        {children}
      </EuiText>
    </EuiPopover>
  );
};

/** The bands with the application's T, or with "T" itself when each application has its own. */
const apdexBands = (thresholdMs: number | undefined) => {
  if (thresholdMs === undefined) {
    return [
      i18n.translate('xpack.digitalExperience.experienceInfo.apdexSatisfiedPerApplication', {
        defaultMessage: 'Satisfied: load time up to T',
      }),
      i18n.translate('xpack.digitalExperience.experienceInfo.apdexToleratingPerApplication', {
        defaultMessage: 'Tolerating: above T and up to 4T',
      }),
      i18n.translate('xpack.digitalExperience.experienceInfo.apdexFrustratedPerApplication', {
        defaultMessage: 'Frustrated: above 4T',
      }),
    ];
  }
  const threshold = formatApdexThreshold(thresholdMs);
  const toleratingLimit = formatApdexThreshold(thresholdMs * APDEX_TOLERATING_FACTOR);
  return [
    i18n.translate('xpack.digitalExperience.experienceInfo.apdexSatisfied', {
      defaultMessage: 'Satisfied: load time up to {threshold} (T)',
      values: { threshold },
    }),
    i18n.translate('xpack.digitalExperience.experienceInfo.apdexTolerating', {
      defaultMessage: 'Tolerating: above {threshold} and up to {toleratingLimit} (4T)',
      values: { threshold, toleratingLimit },
    }),
    i18n.translate('xpack.digitalExperience.experienceInfo.apdexFrustrated', {
      defaultMessage: 'Frustrated: above {toleratingLimit}',
      values: { toleratingLimit },
    }),
  ];
};

const apdexThresholdNote = ({ thresholdMs, isDefault }: Partial<ApdexThreshold>) => {
  if (thresholdMs === undefined) {
    return i18n.translate('xpack.digitalExperience.experienceInfo.apdexThresholdPerApplication', {
      defaultMessage: 'T is set per application on its Overview, {threshold} by default.',
      values: { threshold: formatApdexThreshold(DEFAULT_APDEX_THRESHOLD_MS) },
    });
  }
  const threshold = formatApdexThreshold(thresholdMs);
  return isDefault
    ? i18n.translate('xpack.digitalExperience.experienceInfo.apdexThresholdDefault', {
        defaultMessage: 'T = {threshold} (default).',
        values: { threshold },
      })
    : i18n.translate('xpack.digitalExperience.experienceInfo.apdexThreshold', {
        defaultMessage: 'T = {threshold}.',
        values: { threshold },
      });
};

/**
 * The Apdex formula, score scale, bands and what counts, as text, e.g. a sortable column's tooltip.
 * With the application's T the bands are in seconds; without one, as in a list of applications
 * that each have their own, in T.
 */
export const ApdexExplanation = ({ thresholdMs, isDefault }: Partial<ApdexThreshold>) => {
  const { formatDecimal } = useFormatters();
  return (
    <div data-test-subj="digitalExperienceApdexExplanation">
      <p>
        {i18n.translate('xpack.digitalExperience.experienceInfo.apdexFormula', {
          defaultMessage:
            'Apdex = (satisfied + tolerating / 2) / page loads, from 0 (all frustrated) to 1 (all satisfied).',
        })}
      </p>
      <p data-test-subj="digitalExperienceApdexScale">
        {i18n.translate('xpack.digitalExperience.experienceInfo.apdexScale', {
          defaultMessage:
            'Score: {good} from {goodMin}, {fair} from {fairMin}, {poor} below {fairMin}.',
          values: {
            good: APDEX_RATING_LABELS.good,
            fair: APDEX_RATING_LABELS.fair,
            poor: APDEX_RATING_LABELS.poor,
            goodMin: formatDecimal(APDEX_GOOD_MIN, 2),
            fairMin: formatDecimal(APDEX_FAIR_MIN, 2),
          },
        })}
      </p>
      <ul>
        {apdexBands(thresholdMs).map((band) => (
          <li key={band}>{band}</li>
        ))}
      </ul>
      <p>
        {apdexThresholdNote({ thresholdMs, isDefault })}{' '}
        {i18n.translate('xpack.digitalExperience.experienceInfo.apdexFullPageLoads', {
          defaultMessage: 'Only full page loads count.',
        })}
      </p>
    </div>
  );
};

/** The Apdex explanation in a popover, with a link to learn more about Apdex. */
export const ApdexInfo = (threshold: Partial<ApdexThreshold>) => {
  return (
    <InfoPopover
      testSubj="digitalExperienceApdexInfo"
      ebtElement={DIGITAL_EXPERIENCE_EBT_ELEMENTS.APDEX_INFO}
    >
      <ApdexExplanation {...threshold} />
      <EuiLink
        href={APDEX_DOCS_URL}
        target="_blank"
        external
        data-test-subj="digitalExperienceApdexDocsLink"
        {...getEbtProps({
          action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_DOCS,
          element: DIGITAL_EXPERIENCE_EBT_ELEMENTS.APDEX_DOCS_LINK,
        })}
      >
        {i18n.translate('xpack.digitalExperience.experienceInfo.apdexDocsLink', {
          defaultMessage: 'About Apdex',
        })}
      </EuiLink>
    </InfoPopover>
  );
};

/** The rule that rates a web session, with the application's Apdex threshold. */
export const WebRatingInfo = ({ thresholdMs }: { thresholdMs: number }) => {
  const threshold = formatApdexThreshold(thresholdMs);
  const toleratingLimit = formatApdexThreshold(thresholdMs * APDEX_TOLERATING_FACTOR);

  return (
    <InfoPopover
      testSubj="digitalExperienceWebRatingInfo"
      ebtElement={DIGITAL_EXPERIENCE_EBT_ELEMENTS.WEB_RATING_INFO}
    >
      <p>
        {i18n.translate('xpack.digitalExperience.experienceInfo.webFrustrated', {
          defaultMessage:
            'Frustrated: a JS error, a rage click or a dead click, a page load time (p75) above {toleratingLimit}, or a poor LCP, INP or CLS.',
          values: { toleratingLimit },
        })}
      </p>
      <p>
        {i18n.translate('xpack.digitalExperience.experienceInfo.webTolerating', {
          defaultMessage:
            'Tolerating: not frustrated, but a page load time (p75) above {threshold}, a failed HTTP request, or an LCP, INP or CLS that needs improvement.',
          values: { threshold },
        })}
      </p>
      <p>
        {i18n.translate('xpack.digitalExperience.experienceInfo.webGood', {
          defaultMessage: 'Good: everything else, including sessions without timings.',
        })}
      </p>
    </InfoPopover>
  );
};

/** The rule that rates a mobile session, as text, e.g. a sortable column's tooltip. */
export const MobileRatingExplanation = () => (
  <div data-test-subj="digitalExperienceMobileRatingExplanation">
    <p>
      {i18n.translate('xpack.digitalExperience.experienceInfo.mobileFrustrated', {
        defaultMessage: 'Frustrated: a crash, a perceived ANR or a hang.',
      })}
    </p>
    <p>
      {i18n.translate('xpack.digitalExperience.experienceInfo.mobileTolerating', {
        defaultMessage:
          'Tolerating: not frustrated, but a handled exception, a failed HTTP request, or an average cold start above {coldStart}.',
        values: { coldStart: formatSeconds(MOBILE_TOLERATING_COLD_START_MS) },
      })}
    </p>
    <p>
      {i18n.translate('xpack.digitalExperience.experienceInfo.mobileGood', {
        defaultMessage: 'Good: everything else.',
      })}
    </p>
  </div>
);

/** The rule that rates a mobile session, in a popover. */
export const MobileRatingInfo = () => (
  <InfoPopover
    testSubj="digitalExperienceMobileRatingInfo"
    ebtElement={DIGITAL_EXPERIENCE_EBT_ELEMENTS.MOBILE_RATING_INFO}
  >
    <MobileRatingExplanation />
  </InfoPopover>
);
