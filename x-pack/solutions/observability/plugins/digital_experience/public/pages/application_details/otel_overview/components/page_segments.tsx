/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiButtonGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { PAGE_MIN_VITAL_SAMPLES } from '../../../../../common/page_assessment';
import {
  PAGE_SEGMENT_DIMENSIONS,
  PAGE_SEGMENT_VITALS,
  type PageSegment,
  type PageSegmentDimension,
  type PageSegmentVital,
} from '../../../../../common/types/overview';
import type { WebVitals } from '../../../../../common/types/applications';
import { browserIcon, deviceIcon, osIcon } from '../../../../components/client_icons';
import {
  APPLICATION_OVERVIEW_EBT_ELEMENTS,
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
} from '../../../../ebt_constants';
import { useFormatters } from '../../../../hooks/use_formatters';
import { countryName } from '../../../../utils/country_name';
import { VITAL_LABELS } from '../../../../utils/web_vitals';
import { FILTER_LABELS } from './overview_filter_labels';

/** How many values of each attribute are listed, those where the vital is poor most often. */
const ROWS_PER_DIMENSION = 4;

/**
 * A segment stands out when the vital is poor this many times as often as on the page as a whole,
 * and at least `MIN_DIFFERENCE` more: a share that doubles from 0.5% to 1% is not worth a look.
 */
const WORSE_RATIO = 1.5;
const MIN_DIFFERENCE = 0.02;

const TITLE = i18n.translate('xpack.digitalExperience.overview.pageSegments.title', {
  defaultMessage: "Who's affected",
});

const VITAL_LEGEND = i18n.translate('xpack.digitalExperience.overview.pageSegments.vitalLegend', {
  defaultMessage: 'The web vital to break down',
});

const WORSE_LABEL = i18n.translate('xpack.digitalExperience.overview.pageSegments.worse', {
  defaultMessage: 'Values in red are poor more often than the page as a whole.',
});

const NONE_MESSAGE = i18n.translate('xpack.digitalExperience.overview.pageSegments.none', {
  defaultMessage: 'No value with enough measurements.',
});

const descriptionOf = (vital: string, share: string) =>
  i18n.translate('xpack.digitalExperience.overview.pageSegments.description', {
    defaultMessage:
      'The share of the {vital} measurements of the page that are poor, for the values of each attribute where it is highest; {share} on the page as a whole. Values with fewer than {count} measurements are left out. Select a value to filter the Overview by the page and that value.',
    values: { vital, share, count: PAGE_MIN_VITAL_SAMPLES },
  });

const filterLabel = (name: string) =>
  i18n.translate('xpack.digitalExperience.overview.pageSegments.filter', {
    defaultMessage: 'Filter the Overview by this page and {name}',
    values: { name },
  });

const rowLabel = (name: string, share: string, samples: number) =>
  i18n.translate('xpack.digitalExperience.overview.pageSegments.row', {
    defaultMessage:
      '{name}: {share} poor, of {samples, plural, one {# measurement} other {# measurements}}',
    values: { name, share, samples },
  });

/** A value of one attribute, to filter the Overview by along with the page. */
export interface PageSegmentSelection {
  dimension: PageSegmentDimension;
  value: string;
}

interface SegmentRow {
  name: string;
  share: number;
  samples: number;
  isWorse: boolean;
}

/** The share of poor measurements of the page as a whole, from its ratings. */
const pageShareOf = (webVitals: WebVitals, vital: PageSegmentVital): number | null => {
  const { ratings, sampleCount } = webVitals[vital];
  return ratings && sampleCount >= PAGE_MIN_VITAL_SAMPLES ? ratings.poor : null;
};

/** The vital the page is poor on most often, to break down first. */
export const worstVitalOf = (webVitals: WebVitals): PageSegmentVital =>
  PAGE_SEGMENT_VITALS.reduce((worst, vital) =>
    (pageShareOf(webVitals, vital) ?? -1) > (pageShareOf(webVitals, worst) ?? -1) ? vital : worst
  );

/** The values of one attribute with enough measurements, where the vital is poor most often. */
export const segmentRowsOf = (
  segments: PageSegment[],
  vital: PageSegmentVital,
  pageShare: number | null
): SegmentRow[] =>
  segments
    .map(({ name, vitals }) => ({ name, ...vitals[vital] }))
    .filter(({ samples }) => samples >= PAGE_MIN_VITAL_SAMPLES)
    .map(({ name, samples, poor }) => {
      const share = poor / samples;
      return {
        name,
        share,
        samples,
        isWorse:
          pageShare !== null &&
          share >= pageShare * WORSE_RATIO &&
          share - pageShare >= MIN_DIFFERENCE,
      };
    })
    .sort((a, b) => b.share - a.share || b.samples - a.samples)
    .slice(0, ROWS_PER_DIMENSION);

const iconOf = (dimension: PageSegmentDimension, name: string, isDark: boolean) => {
  switch (dimension) {
    case 'browser':
      return browserIcon(name);
    case 'os':
      return osIcon(name, isDark);
    case 'device':
      return deviceIcon(name);
    default:
      return null;
  }
};

/** The values of one attribute, each with a bar for its share of poor measurements. */
function SegmentList({
  dimension,
  rows,
  maxShare,
  onSelect,
}: {
  dimension: PageSegmentDimension;
  rows: SegmentRow[];
  maxShare: number;
  onSelect: (segment: PageSegmentSelection) => void;
}) {
  const { euiTheme, colorMode } = useEuiTheme();
  const { formatPercent } = useFormatters();
  const percent = (share: number) => formatPercent(Math.round(share * 1000) / 1000);
  return (
    <section data-test-subj={`digitalExperiencePageSegments-${dimension}`}>
      <EuiText size="xs" color="subdued">
        <strong>{FILTER_LABELS[dimension]}</strong>
      </EuiText>
      {rows.length === 0 ? (
        <EuiText size="xs" color="subdued">
          {NONE_MESSAGE}
        </EuiText>
      ) : (
        rows.map(({ name, share, samples, isWorse }) => {
          const label = dimension === 'country' ? countryName(name) : name;
          const icon = iconOf(dimension, name, colorMode === 'DARK');
          return (
            <div
              key={name}
              data-test-subj="digitalExperiencePageSegment"
              data-worse={isWorse}
              css={{ paddingBlock: euiTheme.size.xs }}
            >
              <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
                {icon && (
                  <EuiFlexItem grow={false} css={{ display: 'flex' }}>
                    {icon}
                  </EuiFlexItem>
                )}
                <EuiFlexItem className="eui-textTruncate">
                  <EuiText size="s">
                    <EuiToolTip content={rowLabel(label, percent(share), samples)}>
                      <EuiLink
                        color="text"
                        css={{ fontWeight: isWorse ? 600 : undefined }}
                        aria-label={filterLabel(label)}
                        onClick={() => onSelect({ dimension, value: name })}
                        data-test-subj={`digitalExperiencePageSegmentFilter-${dimension}-${name}`}
                        {...getEbtProps({
                          action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
                          element: APPLICATION_OVERVIEW_EBT_ELEMENTS.PAGE_DETAILS_SEGMENT_FILTER,
                        })}
                      >
                        {label}
                      </EuiLink>
                    </EuiToolTip>
                  </EuiText>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiText size="s" color={isWorse ? 'danger' : 'default'}>
                    {percent(share)}
                  </EuiText>
                </EuiFlexItem>
              </EuiFlexGroup>
              <div
                aria-hidden
                css={{
                  height: euiTheme.size.xxs,
                  marginBlockStart: euiTheme.size.xxs,
                  background: euiTheme.colors.lightestShade,
                }}
              >
                <div
                  css={{
                    height: '100%',
                    width: `${maxShare > 0 ? (share / maxShare) * 100 : 0}%`,
                    background: isWorse
                      ? euiTheme.colors.vis.euiColorVisDanger0
                      : euiTheme.colors.mediumShade,
                  }}
                />
              </div>
            </div>
          );
        })
      )}
    </section>
  );
}

/**
 * For whom a vital of the page is poor: its share of poor measurements in each release, browser,
 * system, device and country, beside the page as a whole, so a segment that is worse stands out
 * where the totals hide it. Starts on the vital the page is poor on most often.
 */
export function PageSegments({
  segments,
  webVitals,
  onSelect,
}: {
  segments: Record<PageSegmentDimension, PageSegment[]>;
  webVitals: WebVitals;
  /** Filters the Overview by the page and the selected value. */
  onSelect: (segment: PageSegmentSelection) => void;
}) {
  const { euiTheme } = useEuiTheme();
  const { formatPercent } = useFormatters();
  const [vital, setVital] = useState<PageSegmentVital>(() => worstVitalOf(webVitals));
  const pageShare = pageShareOf(webVitals, vital);
  const lists = useMemo(
    () =>
      PAGE_SEGMENT_DIMENSIONS.map((dimension) => ({
        dimension,
        rows: segmentRowsOf(segments[dimension], vital, pageShare),
      })),
    [segments, vital, pageShare]
  );
  const maxShare = Math.max(0, ...lists.flatMap(({ rows }) => rows.map(({ share }) => share)));

  return (
    <section data-test-subj="digitalExperiencePageSegments">
      <EuiFlexGroup justifyContent="spaceBetween" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiTitle size="xxs">
            <h3>{TITLE}</h3>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonGroup
            legend={VITAL_LEGEND}
            buttonSize="compressed"
            idSelected={vital}
            options={PAGE_SEGMENT_VITALS.map((id) => ({
              id,
              label: VITAL_LABELS[id],
              'data-test-subj': `digitalExperiencePageSegmentsVital-${id}`,
            }))}
            onChange={(id) => {
              const next = PAGE_SEGMENT_VITALS.find((candidate) => candidate === id);
              if (next) setVital(next);
            }}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiText size="xs" color="subdued" css={{ marginBlock: euiTheme.size.s }}>
        {descriptionOf(
          VITAL_LABELS[vital],
          pageShare === null ? '–' : formatPercent(Math.round(pageShare * 1000) / 1000)
        )}{' '}
        <span css={{ color: euiTheme.colors.textDanger }}>{WORSE_LABEL}</span>
      </EuiText>
      <div
        css={{
          display: 'grid',
          // Every attribute side by side in the flyout, fewer per row where it is narrower
          gridTemplateColumns: 'repeat(auto-fit, minmax(8rem, 1fr))',
          gap: `${euiTheme.size.m} ${euiTheme.size.m}`,
        }}
      >
        {lists.map(({ dimension, rows }) => (
          <SegmentList
            key={dimension}
            dimension={dimension}
            rows={rows}
            maxShare={maxShare}
            onSelect={onSelect}
          />
        ))}
      </div>
    </section>
  );
}
