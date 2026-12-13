/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiFlexGroup,
  EuiHorizontalRule,
  EuiPanel,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';
import type {
  ApplicationErrorsResponse,
  JsErrorGroup,
  JsErrorMetrics,
  JsErrorSummary,
} from '../../../../common/types/errors';
import { useFormatters } from '../../../hooks/use_formatters';
import { ErrorChange } from './error_change';
import { ErrorTimeline } from './error_timeline';

const COUNTS = [
  {
    key: 'total',
    label: i18n.translate('xpack.digitalExperience.errors.summary.total', {
      defaultMessage: 'Total JS errors',
    }),
  },
  {
    key: 'groups',
    label: i18n.translate('xpack.digitalExperience.errors.summary.groups', {
      defaultMessage: 'Unique groups',
    }),
  },
  {
    key: 'sessions',
    label: i18n.translate('xpack.digitalExperience.errors.summary.sessions', {
      defaultMessage: 'Affected sessions',
    }),
  },
] as const;

const errorsPerHundredViews = ({ total, pageViews }: JsErrorMetrics) =>
  pageViews > 0 ? (100 * total) / pageViews : null;

function Metric({
  label,
  value,
  change,
  caption,
}: {
  label: string;
  value: React.ReactNode;
  change: React.ReactNode;
  caption: string;
}) {
  const { euiTheme } = useEuiTheme();
  return (
    <div
      role="group"
      aria-label={label}
      css={{
        paddingInline: euiTheme.size.base,
        overflowWrap: 'anywhere',
        '&:not(:first-of-type)': { borderInlineStart: euiTheme.border.thin },
        '@container (max-width: 700px)': {
          paddingInline: euiTheme.size.m,
          '&:nth-of-type(3)': { borderInlineStart: 'none' },
        },
      }}
    >
      <EuiText size="xs" color="subdued">
        {label}
      </EuiText>
      <EuiFlexGroup alignItems="center" responsive={false} gutterSize="s" wrap>
        <EuiTitle size="m">
          <p>{value}</p>
        </EuiTitle>
        {change}
      </EuiFlexGroup>
      <EuiText size="xs" color="subdued">
        {caption}
      </EuiText>
    </div>
  );
}

export function JsErrorSummaryPanel({
  summary: { current, previous, histogram },
  range,
  highlightedError,
}: {
  summary: JsErrorSummary;
  range: ApplicationErrorsResponse['histogramRange'];
  highlightedError?: JsErrorGroup;
}) {
  const { euiTheme } = useEuiTheme();
  const { formatNumber, formatErrorRate } = useFormatters();
  const rate = errorsPerHundredViews(current);
  const previousRate = errorsPerHundredViews(previous);

  return (
    <EuiPanel
      hasBorder
      paddingSize="none"
      data-test-subj="digitalExperienceErrorSummary"
      css={{ containerType: 'inline-size' }}
    >
      <div
        css={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
          paddingBlock: euiTheme.size.base,
          rowGap: euiTheme.size.m,
          '@container (max-width: 700px)': { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' },
        }}
      >
        {COUNTS.map(({ key, label }) => (
          <Metric
            key={key}
            label={label}
            value={formatNumber(current[key])}
            change={<ErrorChange current={current[key]} previous={previous[key]} />}
            caption={i18n.translate('xpack.digitalExperience.errors.summary.previous', {
              defaultMessage: 'vs {count} in previous period',
              values: { count: formatNumber(previous[key]) },
            })}
          />
        ))}
        <Metric
          label={i18n.translate('xpack.digitalExperience.errors.summary.rate', {
            defaultMessage: 'JS error rate',
          })}
          value={rate === null ? <EmptyCellValue /> : formatErrorRate(rate)}
          change={
            rate !== null &&
            previousRate !== null &&
            previousRate > 0 && <ErrorChange current={rate} previous={previousRate} />
          }
          caption={i18n.translate('xpack.digitalExperience.errors.summary.rateUnit', {
            defaultMessage: 'Errors per 100 page views',
          })}
        />
      </div>
      <EuiHorizontalRule margin="none" />
      <div css={{ padding: euiTheme.size.base }}>
        <ErrorTimeline histogram={histogram} range={range} highlightedError={highlightedError} />
      </div>
    </EuiPanel>
  );
}
