/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiBasicTable,
  EuiButton,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
  euiFontSize,
  useEuiTheme,
  type EuiBasicTableColumn,
  type Criteria,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { Axis, Chart, LineSeries, Position, ScaleType, Settings } from '@elastic/charts';
import {
  AlertNotificationsCell,
  AlertsNotConfiguredPrompt,
  formatIncidentTick,
  useEntityFlyoutServices,
} from '@kbn/entity-centric-lab-flyout';
import type { AlertRow, AlertsTabData } from '@kbn/entity-centric-lab-flyout';
import { StreamsFlyoutChartPanel } from './flyout_chart_panel';

const CREATE_ALERT_RULE_TYPE_ID = 'observability.rules.custom_threshold';

/** App path under the current Kibana base path, opened from a flyout link. */
const kibanaAppHref = (appPath: string): string => {
  const appIndex = window.location.pathname.indexOf('/app/');
  const basePath = appIndex > 0 ? window.location.pathname.slice(0, appIndex) : '';
  return `${basePath}${appPath}`;
};

/** Lets Rule name and Reason wrap inside the fixed table layout. */
const wrappingCellCss = css`
  display: block;
  min-width: 0;
  max-width: 100%;
  white-space: normal;
  overflow-wrap: break-word;
  word-break: break-word;
`;

export interface StreamsElasticOnAlertsTabProps {
  readonly alerts: AlertsTabData;
  readonly entityName: string;
  readonly onOpenAlertRow: (row: AlertRow) => void;
  readonly onOpenRuleRow: (row: AlertRow) => void;
}

/**
 * ElasticOn / Phase 1 alerts tab — lives in Streams so rule-name clicks and
 * child flyouts stay in the same bundle as {@link AllEntitiesViewInner}.
 */
export const StreamsElasticOnAlertsTab = ({
  alerts,
  entityName,
  onOpenAlertRow,
  onOpenRuleRow,
}: StreamsElasticOnAlertsTabProps) => {
  const euiThemeContext = useEuiTheme();
  const { euiTheme } = euiThemeContext;
  const { charts, density, notifications, tabSize = 's' } = useEntityFlyoutServices();
  const textSize = tabSize === 'm' ? 's' : 'xs';
  const tableType = euiFontSize(euiThemeContext, textSize === 's' ? 's' : 'xs');
  const tableCss = css`
    table {
      font-size: ${tableType.fontSize};
      line-height: ${tableType.lineHeight};
    }
  `;
  const chartBaseTheme = charts.theme.useChartsBaseTheme();
  const [{ pageIndex, pageSize }, setPagination] = useState({ pageIndex: 0, pageSize: 10 });

  const openAlertRow = useCallback(
    (row: AlertRow) => {
      onOpenAlertRow(row);
    },
    [onOpenAlertRow]
  );

  const openRuleRow = useCallback(
    (row: AlertRow) => {
      onOpenRuleRow(row);
    },
    [onOpenRuleRow]
  );

  const pageOfItems = useMemo(
    () => alerts.details.slice(pageIndex * pageSize, pageIndex * pageSize + pageSize),
    [alerts.details, pageIndex, pageSize]
  );

  const columns = useMemo<Array<EuiBasicTableColumn<AlertRow>>>(
    () => [
      {
        field: 'id',
        name: '',
        width: '40px',
        render: (_id: string, row: AlertRow) => (
          <EuiToolTip
            content={i18n.translate('entityCentricLabFlyout.flyout.alerts.expandAlertTooltip', {
              defaultMessage: 'View alert details',
            })}
          >
            <EuiButtonIcon
              iconType="maximize"
              color="text"
              size="xs"
              aria-label={i18n.translate(
                'entityCentricLabFlyout.flyout.alerts.expandAlertAriaLabel',
                {
                  defaultMessage: 'View alert details for {ruleName}',
                  values: { ruleName: row.ruleName },
                }
              )}
              onClick={() => openAlertRow(row)}
              data-test-subj="streamsElasticOnAlertsExpandButton"
            />
          </EuiToolTip>
        ),
      },
      {
        field: 'status',
        name: i18n.translate('entityCentricLabFlyout.flyout.alerts.columns.status', {
          defaultMessage: 'Status',
        }),
        width: '100px',
        render: (status: AlertRow['status']) => <EuiBadge color="danger">{status}</EuiBadge>,
      },
      {
        field: 'notificationSuppression',
        name: i18n.translate('entityCentricLabFlyout.flyout.alerts.columns.notifications', {
          defaultMessage: 'Notifications & actions',
        }),
        width: '200px',
        render: (_value: AlertRow['notificationSuppression'], row: AlertRow) => (
          <AlertNotificationsCell row={row} textSize={textSize} entityName={entityName} />
        ),
      },
      {
        field: 'triggeredAt',
        name: i18n.translate('entityCentricLabFlyout.flyout.alerts.columns.triggered', {
          defaultMessage: 'Triggered',
        }),
        sortable: true,
        render: (triggeredAt: string) => <EuiText size={textSize}>{triggeredAt}</EuiText>,
      },
      {
        field: 'ruleName',
        name: i18n.translate('entityCentricLabFlyout.flyout.alerts.columns.ruleName', {
          defaultMessage: 'Rule name',
        }),
        truncateText: false,
        valign: 'top',
        render: (ruleName: string, row: AlertRow) => (
          <span css={wrappingCellCss}>
            <EuiText size={textSize}>
              <a
                role="button"
                tabIndex={0}
                data-test-subj="streamsElasticOnAlertsRuleLink"
                css={css`
                  color: ${euiTheme.colors.primaryText};
                  cursor: pointer;
                  white-space: normal;
                  overflow-wrap: break-word;
                  word-break: break-word;
                  &:hover {
                    text-decoration: underline;
                  }
                `}
                onClick={(event) => {
                  event.preventDefault();
                  openRuleRow(row);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') openRuleRow(row);
                }}
              >
                {ruleName}
              </a>
            </EuiText>
          </span>
        ),
      },
      {
        field: 'reason',
        name: i18n.translate('entityCentricLabFlyout.flyout.alerts.columns.reason', {
          defaultMessage: 'Reason',
        }),
        truncateText: false,
        valign: 'top',
        render: (reason: string, row: AlertRow) => (
          <span css={wrappingCellCss}>
            <EuiText size={textSize}>
              <a
                role="button"
                tabIndex={0}
                css={css`
                  color: ${euiTheme.colors.primaryText};
                  cursor: pointer;
                  white-space: normal;
                  overflow-wrap: break-word;
                  word-break: break-word;
                  &:hover {
                    text-decoration: underline;
                  }
                `}
                onClick={(event) => {
                  event.preventDefault();
                  openAlertRow(row);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') openAlertRow(row);
                }}
              >
                {reason}
              </a>
            </EuiText>
          </span>
        ),
      },
    ],
    [openAlertRow, openRuleRow, textSize, euiTheme, entityName]
  );

  const activePercent =
    alerts.totalCount > 0 ? Math.round((alerts.activeCount / alerts.totalCount) * 100) : 0;

  if (alerts.rulesConfigured === false) {
    return <AlertsNotConfiguredPrompt />;
  }

  return (
    <>
      <EuiFlexGroup gutterSize="s" responsive={false} wrap>
        <EuiFlexItem grow={false} style={{ minWidth: 220 }}>
          <EuiPanel
            hasBorder
            hasShadow={false}
            paddingSize="s"
            css={css`
              height: 100%;
              display: flex;
              flex-direction: column;
            `}
          >
            <EuiFlexGroup
              gutterSize="s"
              responsive={false}
              alignItems="stretch"
              css={css`
                flex-grow: 0;
              `}
            >
              <EuiFlexItem grow={false}>
                <div
                  aria-hidden
                  css={css`
                    width: 6px;
                    align-self: stretch;
                    background-color: ${euiTheme.colors.danger};
                    border-radius: ${euiTheme.border.radius.small};
                  `}
                />
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiTitle size="xxs">
                  <h4>
                    {i18n.translate('entityCentricLabFlyout.flyout.alerts.activeAlertsTitle', {
                      defaultMessage: 'Active alerts',
                    })}
                  </h4>
                </EuiTitle>
                <EuiText size="s" color="subdued">
                  {i18n.translate('entityCentricLabFlyout.flyout.alerts.activePercent', {
                    defaultMessage: '{percent}% of {total}',
                    values: { percent: activePercent, total: alerts.totalCount },
                  })}
                </EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
            <EuiText
              textAlign="right"
              css={css`
                margin-top: auto;
                color: ${euiTheme.colors.danger};
                font-weight: ${euiTheme.font.weight.bold};
                font-size: 36px;
                line-height: 1;
              `}
            >
              {alerts.activeCount}
            </EuiText>
          </EuiPanel>
        </EuiFlexItem>
        <EuiFlexItem style={{ minWidth: 260 }}>
          <StreamsFlyoutChartPanel
            id="alerts-over-time"
            title={i18n.translate(
              'entityCentricLabFlyout.flyout.alerts.activeAlertsOverTimeTitle',
              {
                defaultMessage: 'Active alerts over time',
              }
            )}
            description={i18n.translate('entityCentricLabFlyout.flyout.alerts.overTimeTooltip', {
              defaultMessage:
                'Number of active alerts attributed to this entity over the selected time window.',
            })}
            notifications={notifications}
            chart={{
              series: [
                {
                  label: i18n.translate('entityCentricLabFlyout.flyout.alerts.activeAlertsLegend', {
                    defaultMessage: 'Active alerts',
                  }),
                  points: alerts.overTime,
                },
              ],
            }}
          >
            <div
              css={css`
                padding: ${euiTheme.size.s};
              `}
            >
              <div style={{ height: 140 }} data-test-subj="entityCentricLabAlertsOverTimeChart">
                <Chart>
                  <Settings
                    baseTheme={chartBaseTheme}
                    locale={i18n.getLocale()}
                    showLegend={false}
                  />
                  <Axis
                    id="alerts-over-time-x"
                    position={Position.Bottom}
                    tickFormat={(value) => formatIncidentTick(Number(value))}
                  />
                  <Axis id="alerts-over-time-y" position={Position.Left} />
                  <LineSeries
                    id="active-alerts"
                    name="Active alerts"
                    xScaleType={ScaleType.Time}
                    yScaleType={ScaleType.Linear}
                    xAccessor="x"
                    yAccessors={['y']}
                    data={alerts.overTime as Array<{ x: number; y: number }>}
                    color={euiTheme.colors.vis.euiColorVis0}
                    timeZone="utc"
                  />
                </Chart>
              </div>
            </div>
          </StreamsFlyoutChartPanel>
        </EuiFlexItem>
      </EuiFlexGroup>

      <EuiSpacer size="s" />

      <EuiFlexGroup
        alignItems="center"
        justifyContent="spaceBetween"
        gutterSize="s"
        responsive={false}
      >
        <EuiFlexItem>
          <EuiTitle size="xxs">
            <h4>
              {i18n.translate('entityCentricLabFlyout.flyout.alerts.detailsTitle', {
                defaultMessage: 'Active alerts details',
              })}
            </h4>
          </EuiTitle>
          <EuiText size="s" color="subdued">
            {i18n.translate('entityCentricLabFlyout.flyout.alerts.showingCount', {
              defaultMessage:
                'Showing {start}-{end} of {total} {total, plural, one {Alert} other {Alerts}}',
              values: {
                start: pageIndex * pageSize + 1,
                end: Math.min((pageIndex + 1) * pageSize, alerts.details.length),
                total: alerts.details.length,
              },
            })}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButton
            size="s"
            color="primary"
            iconType="plus"
            href={kibanaAppHref(
              `/app/rules/create/${encodeURIComponent(CREATE_ALERT_RULE_TYPE_ID)}`
            )}
            target="_blank"
            data-test-subj="streamsElasticOnAlertsCreateRule"
          >
            {i18n.translate('entityCentricLabFlyout.flyout.alerts.createRuleButton', {
              defaultMessage: 'Create rule',
            })}
          </EuiButton>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      <div css={tableCss}>
        <EuiBasicTable<AlertRow>
          items={pageOfItems}
          columns={columns}
          compressed={density === 'compact'}
          tableCaption={i18n.translate('entityCentricLabFlyout.flyout.alerts.detailsTableCaption', {
            defaultMessage: 'Active alerts details',
          })}
          pagination={{
            pageIndex,
            pageSize,
            totalItemCount: alerts.details.length,
            pageSizeOptions: [10, 25, 50],
          }}
          onChange={({ page }: Criteria<AlertRow>) => {
            if (page) {
              setPagination({ pageIndex: page.index, pageSize: page.size });
            }
          }}
          data-test-subj="streamsElasticOnAlertsDetailsTable"
        />
      </div>
    </>
  );
};
