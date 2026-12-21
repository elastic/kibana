/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiText, EuiTitle, EuiToolTip, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';
import type { VitalRating } from '../../../../../common/core_web_vitals';
import { PAGE_MIN_VITAL_SAMPLES } from '../../../../../common/page_assessment';
import type { VitalRatings } from '../../../../../common/types/applications';
import {
  PAGE_SEGMENT_VITALS,
  type PageSegmentVital,
  type PageWebVitals,
} from '../../../../../common/types/overview';
import { VitalRatingShares } from '../../../../components/vital_rating_shares';
import { WebVitalValue } from '../../../../components/web_vital_badges';
import { useFormatters } from '../../../../hooks/use_formatters';
import { RATING_COLORS, RATING_LABELS, VITAL_LABELS } from '../../../../utils/web_vitals';

const TITLE = i18n.translate('xpack.digitalExperience.overview.compactVitals.title', {
  defaultMessage: 'Core Web Vitals',
});

const VITAL_NAMES: Record<PageSegmentVital, string> = {
  lcp: i18n.translate('xpack.digitalExperience.overview.compactVitals.lcp', {
    defaultMessage: 'Largest contentful paint: how long the main content takes to show.',
  }),
  inp: i18n.translate('xpack.digitalExperience.overview.compactVitals.inp', {
    defaultMessage: 'Interaction to next paint: how quickly the page responds to input.',
  }),
  cls: i18n.translate('xpack.digitalExperience.overview.compactVitals.cls', {
    defaultMessage: 'Cumulative layout shift: how much the page moves while it loads.',
  }),
};

const TOO_FEW = i18n.translate('xpack.digitalExperience.overview.compactVitals.tooFew', {
  defaultMessage: 'Fewer than {count} measurements, too few to show.',
  values: { count: PAGE_MIN_VITAL_SAMPLES },
});

const measurementsOf = (count: number) =>
  i18n.translate('xpack.digitalExperience.overview.compactVitals.measurements', {
    defaultMessage: '{count, plural, one {# measurement} other {# measurements}}',
    values: { count },
  });

const poorShareOf = (share: string, count: number) =>
  i18n.translate('xpack.digitalExperience.overview.compactVitals.poorShare', {
    defaultMessage: '{share} poor · {count, plural, one {# measurement} other {# measurements}}',
    values: { share, count },
  });

/** In display order, as the bar shows them. */
const RATINGS: readonly VitalRating[] = ['good', 'needsImprovement', 'poor'];

const p75Of = (webVitals: PageWebVitals, vital: PageSegmentVital): number | null => {
  const stats = webVitals[vital];
  return 'p75Ms' in stats ? stats.p75Ms : stats.p75;
};

/** The shares of the measurements in each rating, as one bar, with the shares on hover. */
function RatingsBar({ ratings, label }: { ratings: VitalRatings; label: string }) {
  const { euiTheme } = useEuiTheme();
  const { formatPercent } = useFormatters();
  const formatShare = (share: number) => formatPercent(Math.round(share * 100) / 100);
  const summary = RATINGS.map(
    (rating) => `${RATING_LABELS[rating]} ${formatShare(ratings[rating])}`
  ).join(' · ');
  return (
    <EuiToolTip
      content={<VitalRatingShares ratings={ratings} formatPercent={formatShare} />}
      display="block"
    >
      <div
        role="img"
        tabIndex={0}
        aria-label={`${label}: ${summary}`}
        css={{
          display: 'flex',
          height: euiTheme.size.s,
          borderRadius: euiTheme.border.radius.small,
          overflow: 'hidden',
          background: euiTheme.colors.lightestShade,
        }}
      >
        {RATINGS.map((rating) => (
          <div
            key={rating}
            css={{
              width: `${ratings[rating] * 100}%`,
              // The colors of the ratings everywhere else, as in the apps list and the scorecard
              background: euiTheme.colors[RATING_COLORS[rating]],
            }}
          />
        ))}
      </div>
    </EuiToolTip>
  );
}

/**
 * The Core Web Vitals of a page in a few lines: each vital's 75th percentile, colored by its
 * rating, and the share of its measurements in each rating as one bar. A vital with too few
 * measurements says so rather than showing what one visit decides.
 */
export function CompactWebVitals({ webVitals }: { webVitals: PageWebVitals }) {
  const { euiTheme } = useEuiTheme();
  const { formatPercent } = useFormatters();
  return (
    <section data-test-subj="digitalExperienceCompactWebVitals">
      <EuiTitle size="xxs">
        <h3>{TITLE}</h3>
      </EuiTitle>
      <div
        css={{
          display: 'grid',
          gridTemplateColumns: 'max-content 5.5em minmax(6em, 1fr) max-content',
          alignItems: 'center',
          columnGap: euiTheme.size.m,
          rowGap: euiTheme.size.s,
          marginBlockStart: euiTheme.size.s,
        }}
      >
        {PAGE_SEGMENT_VITALS.map((vital) => {
          const { sampleCount, ratings } = webVitals[vital];
          const p75 = p75Of(webVitals, vital);
          const isShown = p75 !== null && sampleCount >= PAGE_MIN_VITAL_SAMPLES;
          return (
            <React.Fragment key={vital}>
              <EuiToolTip content={VITAL_NAMES[vital]}>
                <EuiText size="s" tabIndex={0}>
                  <strong>{VITAL_LABELS[vital]}</strong>
                </EuiText>
              </EuiToolTip>
              <EuiText
                size="s"
                textAlign="right"
                data-test-subj={`digitalExperienceCompactVital-${vital}`}
              >
                {isShown ? (
                  <WebVitalValue
                    vital={vital}
                    value={p75}
                    data-test-subj={`digitalExperienceCompactVitalValue-${vital}`}
                  />
                ) : (
                  <EuiToolTip content={sampleCount === 0 ? undefined : TOO_FEW}>
                    <span tabIndex={0}>
                      <EmptyCellValue />
                    </span>
                  </EuiToolTip>
                )}
              </EuiText>
              {isShown && ratings ? (
                <RatingsBar ratings={ratings} label={VITAL_LABELS[vital]} />
              ) : (
                <span />
              )}
              <EuiText size="xs" color="subdued">
                {isShown && ratings
                  ? poorShareOf(formatPercent(Math.round(ratings.poor * 1000) / 1000), sampleCount)
                  : measurementsOf(sampleCount)}
              </EuiText>
            </React.Fragment>
          );
        })}
      </div>
    </section>
  );
}
