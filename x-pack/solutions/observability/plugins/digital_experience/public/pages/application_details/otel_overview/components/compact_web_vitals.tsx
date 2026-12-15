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
import type { CoreWebVital } from '../../../../../common/core_web_vitals';
import { CORE_WEB_VITAL } from '../../../../../common/core_web_vitals';
import { PAGE_MIN_VITAL_SAMPLES } from '../../../../../common/page_assessment';
import type { VitalRatings, WebVitals } from '../../../../../common/types/applications';
import { WebVitalValue } from '../../../../components/web_vital_badges';
import { useFormatters } from '../../../../hooks/use_formatters';
import { RATING_LABELS, VITAL_LABELS } from '../../../../utils/web_vitals';

const TITLE = i18n.translate('xpack.digitalExperience.overview.compactVitals.title', {
  defaultMessage: 'Core Web Vitals',
});

const VITAL_NAMES: Record<CoreWebVital, string> = {
  lcp: i18n.translate('xpack.digitalExperience.overview.compactVitals.lcp', {
    defaultMessage: 'Largest contentful paint: how long the main content takes to show.',
  }),
  inp: i18n.translate('xpack.digitalExperience.overview.compactVitals.inp', {
    defaultMessage: 'Interaction to next paint: how quickly the page responds to input.',
  }),
  cls: i18n.translate('xpack.digitalExperience.overview.compactVitals.cls', {
    defaultMessage: 'Cumulative layout shift: how much the page moves while it loads.',
  }),
  fcp: i18n.translate('xpack.digitalExperience.overview.compactVitals.fcp', {
    defaultMessage: 'First contentful paint.',
  }),
  ttfb: i18n.translate('xpack.digitalExperience.overview.compactVitals.ttfb', {
    defaultMessage: 'Time to first byte.',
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

const VITALS = [CORE_WEB_VITAL.lcp, CORE_WEB_VITAL.inp, CORE_WEB_VITAL.cls] as const;

const p75Of = (webVitals: WebVitals, vital: (typeof VITALS)[number]): number | null => {
  const stats = webVitals[vital];
  return 'p75Ms' in stats ? stats.p75Ms : stats.p75;
};

/** The shares of the measurements in each rating, as one bar, with the shares on hover. */
function RatingsBar({ ratings, label }: { ratings: VitalRatings; label: string }) {
  const { euiTheme } = useEuiTheme();
  const { formatPercent } = useFormatters();
  const parts = [
    { rating: 'good', share: ratings.good, color: euiTheme.colors.vis.euiColorVisSuccess0 },
    {
      rating: 'needsImprovement',
      share: ratings.needsImprovement,
      color: euiTheme.colors.vis.euiColorVisWarning0,
    },
    { rating: 'poor', share: ratings.poor, color: euiTheme.colors.vis.euiColorVisDanger0 },
  ] as const;
  const summary = parts
    .map(
      ({ rating, share }) =>
        `${RATING_LABELS[rating]} ${formatPercent(Math.round(share * 100) / 100)}`
    )
    .join(' · ');
  return (
    <EuiToolTip content={summary} display="block">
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
        {parts.map(({ rating, share, color }) => (
          <div key={rating} css={{ width: `${share * 100}%`, background: color }} />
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
export function CompactWebVitals({ webVitals }: { webVitals: WebVitals }) {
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
        {VITALS.map((vital) => {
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
                  ? `${formatPercent(Math.round(ratings.poor * 1000) / 1000)} ${RATING_LABELS.poor.toLowerCase()} · ${measurementsOf(sampleCount)}`
                  : measurementsOf(sampleCount)}
              </EuiText>
            </React.Fragment>
          );
        })}
      </div>
    </section>
  );
}
