/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBasicTable,
  EuiCheckbox,
  EuiFieldNumber,
  EuiFlexGroup,
  EuiFlexItem,
  EuiText,
  EuiIconTip,
  useGeneratedHtmlId,
  useEuiTheme,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getAlertTemplateComparison, type AlertHistorySignal } from '../../../common/types/alerts';
import type { previewEpisodes, Recommendation } from './alert_recommendations';
import { ALERT_TEMPLATE_LABELS, getThresholdUnitLabel } from './alert_template_meta';

export const signalLabels: Record<AlertHistorySignal, string> = {
  lcp: i18n.translate('xpack.digitalExperience.recommendations.lcpLabel', {
    defaultMessage: 'LCP (p75)',
  }),
  inp: i18n.translate('xpack.digitalExperience.recommendations.inpLabel', {
    defaultMessage: 'INP (p75)',
  }),
  js: ALERT_TEMPLATE_LABELS.js_error_rate,
  traffic: ALERT_TEMPLATE_LABELS.traffic_drop,
  crash: ALERT_TEMPLATE_LABELS.mobile_crash_free_sessions,
  anr: i18n.translate('xpack.digitalExperience.recommendations.anrLabel', {
    defaultMessage: 'ANR rate',
  }),
  hang: i18n.translate('xpack.digitalExperience.recommendations.hangLabel', {
    defaultMessage: 'Hang rate',
  }),
};

export interface RecommendationRow extends Recommendation {
  display: string;
  invalid: boolean;
  preview?: ReturnType<typeof previewEpisodes>;
}

function HistorySparkline({ values, threshold, signal }: RecommendationRow) {
  const { euiTheme } = useEuiTheme();
  const samples = values.filter((value): value is number => value !== null);
  if (!samples.length) {
    return (
      <EuiText color="subdued" size="xs">
        {i18n.translate('xpack.digitalExperience.recommendations.noHistoryLabel', {
          defaultMessage: 'Not enough data',
        })}
      </EuiText>
    );
  }
  const min = Math.min(...samples, threshold);
  const max = Math.max(...samples, threshold);
  const y = (value: number) => (max === min ? 18 : 33 - ((value - min) / (max - min)) * 30);
  const path = values
    .map((value, index) => {
      if (value === null) return '';
      const command = index === 0 || values[index - 1] === null ? 'M' : 'L';
      return `${command}${(index * 160) / values.length},${y(value)}`;
    })
    .join(' ');
  return (
    <svg
      width="100%"
      height="36"
      viewBox="0 0 160 36"
      preserveAspectRatio="none"
      role="img"
      aria-label={i18n.translate('xpack.digitalExperience.recommendations.historyAriaLabel', {
        defaultMessage: '{metric} over the last 7 days. Dashed line: alert threshold.',
        values: { metric: signalLabels[signal] },
      })}
    >
      <path
        d={path}
        stroke={euiTheme.colors.vis.euiColorVis0}
        strokeWidth={1.25}
        fill="none"
        vectorEffect="non-scaling-stroke"
      />
      <line
        x1={0}
        x2={160}
        y1={y(threshold)}
        y2={y(threshold)}
        stroke={euiTheme.colors.textSubdued}
        strokeDasharray="4 3"
      />
    </svg>
  );
}

export function RecommendationTable({
  rows,
  disabled,
  onChange,
}: {
  rows: RecommendationRow[];
  disabled: boolean;
  onChange: (signal: AlertHistorySignal, change: { selected?: boolean; display?: string }) => void;
}) {
  const prefix = useGeneratedHtmlId();
  const columns: Array<EuiBasicTableColumn<RecommendationRow>> = [
    {
      name: i18n.translate('xpack.digitalExperience.recommendations.ruleColumn', {
        defaultMessage: 'Rule',
      }),
      render: ({ signal, selected, adjusted }: RecommendationRow) => (
        <div>
          <EuiCheckbox
            id={`${prefix}-${signal}`}
            data-test-subj={`digitalExperienceSelect-${signal}`}
            label={signalLabels[signal]}
            checked={selected}
            disabled={disabled}
            onChange={(event) => onChange(signal, { selected: event.target.checked })}
          />
          {adjusted && (
            <EuiText size="xs" color="subdued">
              {i18n.translate('xpack.digitalExperience.recommendations.tunedLabel', {
                defaultMessage: 'Based on 7 days',
              })}
            </EuiText>
          )}
        </div>
      ),
    },
    {
      name: i18n.translate('xpack.digitalExperience.recommendations.historyColumn', {
        defaultMessage: 'Last 7 days',
      }),
      render: (row: RecommendationRow) => <HistorySparkline {...row} />,
    },
    {
      name: i18n.translate('xpack.digitalExperience.recommendations.conditionColumn', {
        defaultMessage: 'Alert when',
      }),
      width: '16em',
      render: ({ input, signal, selected, invalid, display }: RecommendationRow) => {
        const unit = getThresholdUnitLabel(input);
        const below = getAlertTemplateComparison(input.templateId) === 'lt';
        return (
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              {below
                ? i18n.translate('xpack.digitalExperience.recommendations.belowLabel', {
                    defaultMessage: 'Below',
                  })
                : i18n.translate('xpack.digitalExperience.recommendations.aboveLabel', {
                    defaultMessage: 'Above',
                  })}
            </EuiFlexItem>
            <EuiFlexItem>
              <EuiFieldNumber
                compressed
                fullWidth
                value={display}
                disabled={disabled || !selected}
                min={signal === 'traffic' ? 1 : 0}
                step={signal === 'traffic' ? 1 : 'any'}
                append={unit}
                isInvalid={selected && invalid}
                data-test-subj={`digitalExperienceThreshold-${signal}`}
                aria-label={i18n.translate(
                  'xpack.digitalExperience.recommendations.thresholdAriaLabel',
                  {
                    defaultMessage: '{metric} threshold ({unit})',
                    values: { metric: signalLabels[signal], unit },
                  }
                )}
                onChange={(event) => onChange(signal, { display: event.target.value })}
              />
            </EuiFlexItem>
          </EuiFlexGroup>
        );
      },
    },
    {
      align: 'right',
      name: (
        <span>
          {i18n.translate('xpack.digitalExperience.recommendations.episodesColumn', {
            defaultMessage: 'Est. alerts',
          })}{' '}
          <EuiIconTip
            type="info"
            content={i18n.translate('xpack.digitalExperience.recommendations.episodesHelp', {
              defaultMessage:
                'Estimated alert starts over the last 7 days, using 15-minute intervals. Consecutive breaches count once. Rules check every 5 minutes, so actual counts can differ.',
            })}
          />
        </span>
      ),
      render: ({ preview }: RecommendationRow) =>
        preview?.count?.toLocaleString(i18n.getLocale()) ?? '—',
    },
  ];
  return (
    <EuiBasicTable
      itemId="signal"
      items={rows}
      columns={columns}
      tableLayout="auto"
      tableCaption={i18n.translate('xpack.digitalExperience.recommendations.tableCaption', {
        defaultMessage: 'Recommended alert rules',
      })}
    />
  );
}
