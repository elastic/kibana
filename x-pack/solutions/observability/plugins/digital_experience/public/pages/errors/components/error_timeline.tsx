/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import moment from 'moment-timezone';
import {
  AnnotationDomainType,
  Axis,
  BarSeries,
  Chart,
  LineAnnotation,
  Position,
  ScaleType,
  Settings,
  Tooltip,
} from '@elastic/charts';
import {
  EuiFlexGroup,
  EuiHealth,
  EuiIcon,
  EuiIconTip,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { useElasticChartsTheme } from '@kbn/charts-theme';
import { i18n } from '@kbn/i18n';
import type {
  ApplicationErrorsResponse,
  JsErrorGroup,
  JsErrorSummary,
} from '../../../../common/types/errors';
import { useFormatters } from '../../../hooks/use_formatters';
import { OCCURRENCES_LABEL, UNKNOWN_ERROR_TYPE_LABEL } from '../../../labels';
import { formatSessionDuration } from '../../../utils/format_session_duration';

const TITLE = i18n.translate('xpack.digitalExperience.errors.timeline.title', {
  defaultMessage: 'JS errors over time',
});
const HISTORY = i18n.translate('xpack.digitalExperience.errors.timeline.history', {
  defaultMessage: 'Occurrence history',
});
const ALL_GROUPS = i18n.translate('xpack.digitalExperience.errors.timeline.allGroups', {
  defaultMessage: 'All groups',
});
const OTHER_GROUPS = i18n.translate('xpack.digitalExperience.errors.timeline.otherGroups', {
  defaultMessage: 'Other groups',
});

export function ErrorTimeline({
  histogram,
  range,
  highlightedError,
  releases = [],
  compact = false,
}: {
  histogram: number[];
  range: ApplicationErrorsResponse['histogramRange'];
  highlightedError?: JsErrorGroup;
  releases?: JsErrorSummary['releases'];
  compact?: boolean;
}) {
  const baseTheme = useElasticChartsTheme();
  const { euiTheme } = useEuiTheme();
  const { formatDate, formatNumber, timeZone } = useFormatters();
  const start = Date.parse(range.start);
  const end = Date.parse(range.end);
  if (!histogram.length || !(end > start)) {
    return null;
  }

  const interval = (end - start) / histogram.length;
  // Histogram mode extends the last bucket one interval past the domain maximum.
  const xDomain = { min: start, max: end - interval, minInterval: interval };
  const data = histogram.map((total, index) => {
    const count = highlightedError
      ? Math.min(highlightedError.histogram[index] ?? 0, total)
      : total;
    return { timestamp: start + index * interval, count, other: total - count };
  });
  const peak = data.reduce((highest, bucket) => (bucket.count > highest.count ? bucket : highest));
  const clock = interval < 1000 ? 'HH:mm:ss.SSS' : 'HH:mm:ss';
  const timeFormat = moment.tz(start, timeZone).isSame(moment.tz(end, timeZone), 'day')
    ? clock
    : `MMM D, ${clock}`;
  const title = compact ? HISTORY : TITLE;
  const label = compact ? OCCURRENCES_LABEL : ALL_GROUPS;
  const markers = (compact ? [] : releases).map(({ version, firstSeen }) => ({
    dataValue: Date.parse(firstSeen),
    header: formatDate(firstSeen),
    details: i18n.translate('xpack.digitalExperience.errors.timeline.versionObserved', {
      defaultMessage: 'Version {version} first observed',
      values: { version },
    }),
  }));
  const markerColor = euiTheme.colors.primary;
  const series = [
    {
      id: 'count',
      name: highlightedError ? (highlightedError.type ?? UNKNOWN_ERROR_TYPE_LABEL) : label,
      color: euiTheme.colors.danger,
    },
  ];
  if (highlightedError) {
    series.push({ id: 'other', name: OTHER_GROUPS, color: euiTheme.colors.borderStrongNeutral });
  }

  return (
    <section data-test-subj="digitalExperienceErrorTimeline" aria-label={title}>
      <EuiFlexGroup
        alignItems="center"
        justifyContent="spaceBetween"
        responsive={false}
        gutterSize="s"
        wrap
      >
        <EuiTitle size="xs">
          <h2>{title}</h2>
        </EuiTitle>
        <EuiFlexGroup responsive={false} gutterSize="s" justifyContent="flexEnd" wrap>
          {series.map(({ id, name, color }) => (
            <EuiHealth key={id} color={color} textSize="xs">
              <span className="eui-textTruncate" css={{ maxInlineSize: '16rem' }} title={name}>
                {name}
              </span>
            </EuiHealth>
          ))}
          {markers.length > 0 && (
            <EuiFlexGroup
              alignItems="center"
              responsive={false}
              gutterSize="xs"
              css={{ flexGrow: 0 }}
            >
              <EuiHealth color={markerColor} textSize="xs">
                <span className="eui-textTruncate" css={{ maxInlineSize: '16rem' }}>
                  {i18n.translate('xpack.digitalExperience.errors.timeline.observedVersions', {
                    defaultMessage: 'First observed: {versions}',
                    values: { versions: releases.map(({ version }) => version).join(', ') },
                  })}
                </span>
              </EuiHealth>
              <EuiIconTip
                type="info"
                color="subdued"
                aria-label={i18n.translate('xpack.digitalExperience.errors.timeline.versionTimes', {
                  defaultMessage: 'Version observation times',
                })}
                content={markers.map(({ details, header }) => (
                  <div key={details}>
                    {details} · {header}
                  </div>
                ))}
              />
            </EuiFlexGroup>
          )}
        </EuiFlexGroup>
      </EuiFlexGroup>
      <EuiSpacer size="xs" />
      <EuiFlexGroup justifyContent="spaceBetween" responsive={false} gutterSize="xs" wrap>
        <EuiText size="xs" color="subdued">
          {i18n.translate('xpack.digitalExperience.errors.timeline.interval', {
            defaultMessage: 'Occurrences per {interval} · {timeZone}',
            values: { interval: formatSessionDuration(interval), timeZone },
          })}
        </EuiText>
        {peak.count > 0 && (
          <EuiText size="xs" color="subdued">
            {i18n.translate('xpack.digitalExperience.errors.timeline.peak', {
              defaultMessage:
                'Peak · {count, plural, one {# error} other {# errors}} · {from}–{to}',
              values: {
                count: peak.count,
                from: moment.tz(peak.timestamp, timeZone).format(timeFormat),
                to: moment.tz(peak.timestamp + interval, timeZone).format(timeFormat),
              },
            })}
          </EuiText>
        )}
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      <Chart size={{ height: compact ? 110 : 150 }}>
        <Settings
          baseTheme={baseTheme}
          theme={markers.length > 0 ? { chartMargins: { top: 20 } } : undefined}
          ariaLabel={title}
          locale={i18n.getLocale()}
          showLegend={false}
          xDomain={xDomain}
        />
        <Tooltip
          headerFormatter={({ value }) =>
            `${formatDate(value)} – ${formatDate(Number(value) + interval)}`
          }
        />
        <Axis id="time" position={Position.Bottom} />
        <Axis
          id="occurrences"
          position={Position.Left}
          gridLine={{ visible: true }}
          ticks={3}
          maximumFractionDigits={0}
          tickFormat={formatNumber}
        />
        {markers.length > 0 && (
          <LineAnnotation
            id="observedVersions"
            domainType={AnnotationDomainType.XDomain}
            dataValues={markers}
            style={{ line: { stroke: markerColor, strokeWidth: 1, dash: [4, 4] } }}
            marker={<EuiIcon type="tag" color={markerColor} aria-hidden={true} />}
            markerPosition={Position.Top}
          />
        )}
        {series.map(({ id, name, color }) => (
          <BarSeries
            key={id}
            id={id}
            name={name}
            color={color}
            xScaleType={ScaleType.Time}
            yScaleType={ScaleType.Linear}
            xAccessor="timestamp"
            yAccessors={[id]}
            stackAccessors={['timestamp']}
            data={data}
            enableHistogramMode
            timeZone={timeZone}
          />
        ))}
      </Chart>
    </section>
  );
}
