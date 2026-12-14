/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, type ReactNode } from 'react';
import {
  EuiBadge,
  EuiBasicTable,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { KbnWarningCallout } from '@kbn/ui-callout';
import type { AlertPreviewRow, AlertTemplateId, AlertWebVital } from '../../../common/types/alerts';
import { formatAlertValue, formatReleaseGroup } from './alert_template_meta';
import type { AlertRulePreview } from './use_alert_rule_preview';

interface AlertRulePreviewPanelProps extends AlertRulePreview {
  templateId: AlertTemplateId;
  vital: AlertWebVital;
  minSamples: number | undefined;
  lookback: string;
  footer?: ReactNode;
}

/** The groups the rule would evaluate over its recent lookback, and which of them breach. */
export const AlertRulePreviewPanel = ({
  preview,
  isLoading,
  error,
  refresh,
  templateId,
  vital,
  minSamples,
  lookback,
  footer,
}: AlertRulePreviewPanelProps) => {
  const isReleaseRegression = templateId === 'release_regression';
  const columns = useMemo<Array<EuiBasicTableColumn<AlertPreviewRow>>>(
    () => [
      {
        name: i18n.translate('xpack.digitalExperience.alerts.preview.groupColumn', {
          defaultMessage: 'Group',
        }),
        render: (row: AlertPreviewRow) => {
          if (isReleaseRegression) {
            return formatReleaseGroup(row.groupValues);
          }
          const entries = Object.entries(row.groupValues);
          if (entries.length === 0) {
            return <span>{row.application}</span>;
          }
          return (
            <EuiFlexGroup gutterSize="xs" wrap responsive={false}>
              {entries.map(([key, value]) => (
                <EuiFlexItem key={key} grow={false}>
                  <EuiBadge color="hollow">
                    {key}: {value}
                  </EuiBadge>
                </EuiFlexItem>
              ))}
            </EuiFlexGroup>
          );
        },
      },
      {
        name: isReleaseRegression
          ? i18n.translate('xpack.digitalExperience.alerts.preview.relativeChangeLabel', {
              defaultMessage: 'Relative change',
            })
          : i18n.translate('xpack.digitalExperience.alerts.preview.valueColumn', {
              defaultMessage: 'Recent value',
            }),
        align: 'right',
        render: (row: AlertPreviewRow) =>
          formatAlertValue({
            templateId,
            value: row.value,
            vital: templateId === 'web_vital' ? vital : undefined,
          }),
      },
      {
        name: isReleaseRegression
          ? i18n.translate('xpack.digitalExperience.alerts.preview.lowerSessionCountLabel', {
              defaultMessage: 'Lower session count',
            })
          : i18n.translate('xpack.digitalExperience.alerts.preview.samplesColumn', {
              defaultMessage: 'Samples',
            }),
        align: 'right',
        render: (row: AlertPreviewRow) => row.samples.toLocaleString(),
      },
      {
        name: i18n.translate('xpack.digitalExperience.alerts.preview.statusColumn', {
          defaultMessage: 'Status',
        }),
        align: 'right',
        render: (row: AlertPreviewRow) => {
          if (row.breaching) {
            return (
              <EuiHealth color="danger" data-test-subj="digitalExperienceAlertPreviewBreaching">
                {i18n.translate('xpack.digitalExperience.alerts.preview.breaching', {
                  defaultMessage: 'Breaching',
                })}
              </EuiHealth>
            );
          }
          const minRequired = preview?.minSamples ?? minSamples ?? 1;
          if (templateId !== 'error_group_spike' && row.samples < minRequired) {
            return (
              <EuiHealth color="subdued">
                {i18n.translate('xpack.digitalExperience.alerts.preview.lowSamples', {
                  defaultMessage: 'Below min samples',
                })}
              </EuiHealth>
            );
          }
          if (isReleaseRegression && row.value === null) {
            return (
              <EuiHealth color="subdued">
                <FormattedMessage
                  id="xpack.digitalExperience.alerts.preview.insufficientDataLabel"
                  defaultMessage="Insufficient data"
                />
              </EuiHealth>
            );
          }
          return (
            <EuiHealth color="success">
              {i18n.translate('xpack.digitalExperience.alerts.preview.ok', {
                defaultMessage: 'OK',
              })}
            </EuiHealth>
          );
        },
      },
    ],
    [templateId, vital, preview?.minSamples, minSamples, isReleaseRegression]
  );

  const breachingCount = preview?.rows.filter((row) => row.breaching).length ?? 0;

  return (
    <EuiPanel hasBorder paddingSize="m" data-test-subj="digitalExperienceAlertPreviewPanel">
      <EuiFlexGroup alignItems="center" justifyContent="spaceBetween" responsive={false}>
        <EuiFlexItem>
          <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
            <EuiFlexItem grow={false}>
              <EuiTitle size="xs">
                <h3>
                  {i18n.translate('xpack.digitalExperience.alerts.preview.title', {
                    defaultMessage: 'Recent values preview',
                  })}
                </h3>
              </EuiTitle>
            </EuiFlexItem>
            {preview && preview.rows.length > 0 && (
              <EuiFlexItem grow={false}>
                <EuiBadge color={breachingCount > 0 ? 'danger' : 'success'}>
                  {i18n.translate('xpack.digitalExperience.alerts.preview.summaryBadge', {
                    defaultMessage: '{breaching} of {total} breaching (last {lookback})',
                    values: {
                      breaching: breachingCount,
                      total: preview.rows.length,
                      lookback: isReleaseRegression ? '24h' : preview.lookback,
                    },
                  })}
                </EuiBadge>
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            size="xs"
            iconType="refresh"
            isLoading={isLoading}
            onClick={refresh}
            data-test-subj="digitalExperienceAlertPreviewRefresh"
          >
            {i18n.translate('xpack.digitalExperience.alerts.preview.refresh', {
              defaultMessage: 'Refresh',
            })}
          </EuiButtonEmpty>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      {error ? (
        <KbnWarningCallout
          announceOnMount
          size="s"
          title={i18n.translate('xpack.digitalExperience.alerts.preview.errorTitle', {
            defaultMessage: 'Could not load the preview',
          })}
          text={error}
        />
      ) : preview && preview.rows.length > 0 ? (
        <EuiBasicTable
          tableCaption={i18n.translate('xpack.digitalExperience.alerts.preview.tableCaption', {
            defaultMessage: 'Recent values preview',
          })}
          items={preview.rows}
          columns={columns}
          loading={isLoading}
          compressed
          tableLayout="auto"
          data-test-subj="digitalExperienceAlertPreviewTable"
        />
      ) : (
        <EuiText size="s" color="subdued">
          <p>
            {isLoading && !preview
              ? i18n.translate('xpack.digitalExperience.alerts.preview.loading', {
                  defaultMessage: 'Evaluating recent telemetry against the threshold…',
                })
              : isReleaseRegression
                ? i18n.translate(
                    'xpack.digitalExperience.alerts.preview.noReleasePairsDescription',
                    {
                      defaultMessage: 'No eligible release pairs in the last 24 hours.',
                    }
                  )
                : i18n.translate('xpack.digitalExperience.alerts.preview.empty', {
                    defaultMessage:
                      'No matching telemetry in the last {lookback}. The rule will start evaluating as soon as events arrive.',
                    values: { lookback },
                  })}
          </p>
        </EuiText>
      )}
      {footer && (
        <>
          <EuiSpacer size="m" />
          {footer}
        </>
      )}
    </EuiPanel>
  );
};
