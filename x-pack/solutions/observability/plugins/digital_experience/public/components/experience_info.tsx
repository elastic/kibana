/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import type { ReactNode } from 'react';
import { css } from '@emotion/react';
import { EuiButtonIcon, EuiPopover, EuiText, EuiToolTip } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import type { ApdexThreshold } from '../../common/apdex';
import {
  APDEX_FAIR_MIN,
  APDEX_GOOD_MIN,
  APDEX_TOLERATING_FACTOR,
  DEFAULT_APDEX_THRESHOLD_MS,
  formatApdexThreshold,
} from '../../common/apdex';
import { MOBILE_TOLERATING_COLD_START_MS } from '../../common/experience_rating';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, DIGITAL_EXPERIENCE_EBT_ELEMENTS } from '../ebt_constants';
import { APDEX_RATING_LABELS } from '../utils/apdex_rating';
import { useFormatters } from '../hooks/use_formatters';

const contentCss = css({ maxWidth: 360 });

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

/** The rating of a score, Apdex or Session Apdex, by the bands of `apdexRating`. */
const ScoreScale = () => {
  const { formatDecimal } = useFormatters();
  return (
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
  );
};

/**
 * The Apdex formula, score scale, bands and what counts, as text, e.g. a sortable column's tooltip.
 * With the application's T the bands are in seconds; without one, as in a list of applications
 * that each have their own, in T.
 */
export const ApdexExplanation = ({ thresholdMs, isDefault }: Partial<ApdexThreshold>) => (
  <div data-test-subj="digitalExperienceApdexExplanation">
    <p>
      {i18n.translate('xpack.digitalExperience.experienceInfo.apdexFormula', {
        defaultMessage:
          'Apdex = (satisfied + tolerating / 2) / page loads, from 0 (all frustrated) to 1 (all satisfied).',
      })}
    </p>
    <ScoreScale />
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

/** The rule that rates a web session, with the application's T, or "T" itself without one. */
const WebRatingRules = ({ thresholdMs }: { thresholdMs?: number }) => {
  const threshold = thresholdMs === undefined ? 'T' : formatApdexThreshold(thresholdMs);
  const toleratingLimit =
    thresholdMs === undefined
      ? `${APDEX_TOLERATING_FACTOR}T`
      : formatApdexThreshold(thresholdMs * APDEX_TOLERATING_FACTOR);
  return (
    <>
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
    </>
  );
};

/** The rule that rates a mobile session. */
const MobileRatingRules = () => (
  <>
    <p>
      {i18n.translate('xpack.digitalExperience.experienceInfo.mobileFrustrated', {
        defaultMessage: 'Frustrated: a crash, a perceived ANR or a hang.',
      })}
    </p>
    <p>
      {i18n.translate('xpack.digitalExperience.experienceInfo.mobileTolerating', {
        defaultMessage:
          'Tolerating: not frustrated, but a handled exception, a failed HTTP request, or an average cold start above {coldStart}.',
        values: { coldStart: formatApdexThreshold(MOBILE_TOLERATING_COLD_START_MS) },
      })}
    </p>
    <p>
      {i18n.translate('xpack.digitalExperience.experienceInfo.mobileGood', {
        defaultMessage: 'Good: everything else.',
      })}
    </p>
  </>
);

/** The rule that rates a web session, with the application's Apdex threshold, in a popover. */
export const WebRatingInfo = ({ thresholdMs }: { thresholdMs: number }) => (
  <InfoPopover
    testSubj="digitalExperienceWebRatingInfo"
    ebtElement={DIGITAL_EXPERIENCE_EBT_ELEMENTS.WEB_RATING_INFO}
  >
    <WebRatingRules thresholdMs={thresholdMs} />
  </InfoPopover>
);

/** The rule that rates a mobile session, in a popover. */
export const MobileRatingInfo = () => (
  <InfoPopover
    testSubj="digitalExperienceMobileRatingInfo"
    ebtElement={DIGITAL_EXPERIENCE_EBT_ELEMENTS.MOBILE_RATING_INFO}
  >
    <MobileRatingRules />
  </InfoPopover>
);

type ExperienceScoreExplanationProps =
  | { applicationType: 'web'; thresholdMs?: number }
  | { applicationType: 'mobile' };

/**
 * The Session Apdex formula, score scale and the rule that rates a session, as text, e.g. a
 * sortable column's tooltip. Without the application's T, as in a list of applications that each
 * have their own, the web rule is in T.
 */
export const ExperienceScoreExplanation = (props: ExperienceScoreExplanationProps) => (
  <div data-test-subj="digitalExperienceExperienceScoreExplanation">
    <p>
      {i18n.translate('xpack.digitalExperience.experienceInfo.experienceScoreFormula', {
        defaultMessage:
          'Session Apdex = (good + tolerating / 2) / sessions, from 0 (all frustrated) to 1 (all good). Each session is rated by what went wrong in it:',
      })}
    </p>
    {props.applicationType === 'web' ? (
      <WebRatingRules thresholdMs={props.thresholdMs} />
    ) : (
      <MobileRatingRules />
    )}
    <ScoreScale />
  </div>
);

/** The Session Apdex explanation in a popover. */
export const ExperienceScoreInfo = (props: ExperienceScoreExplanationProps) => (
  <InfoPopover
    testSubj="digitalExperienceExperienceScoreInfo"
    ebtElement={DIGITAL_EXPERIENCE_EBT_ELEMENTS.EXPERIENCE_SCORE_INFO}
  >
    <ExperienceScoreExplanation {...props} />
  </InfoPopover>
);
