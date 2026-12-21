/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiBasicTable,
  EuiButton,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
  type EuiBasicTableColumn,
  type Criteria,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import type { SloRow, SloStatus, SlosTabData } from './fake_entity_tabs';
import { useEntityFlyoutServices } from './services_context';
import { useFlyoutTableFont } from './flyout_table_font';

interface SlosTabProps {
  readonly slos: SlosTabData;
}

const SLO_STATUS_COLOR: Record<SloStatus, string> = {
  Met: 'success',
  Breaching: 'danger',
  Degrading: 'warning',
  'No data': 'hollow',
};

/** App path under the current Kibana base path, opened from a flyout link. */
const kibanaAppHref = (appPath: string): string => {
  const appIndex = window.location.pathname.indexOf('/app/');
  const basePath = appIndex > 0 ? window.location.pathname.slice(0, appIndex) : '';
  return `${basePath}${appPath}`;
};

export const SlosTab = ({ slos }: SlosTabProps) => {
  const { euiTheme } = useEuiTheme();
  const { density } = useEntityFlyoutServices();
  const { textSize: cellSize, tableCss } = useFlyoutTableFont();
  const [{ pageIndex, pageSize }, setPagination] = useState({ pageIndex: 0, pageSize: 10 });
  const columns = useMemo<Array<EuiBasicTableColumn<SloRow>>>(
    () => [
      {
        field: 'name',
        name: i18n.translate('entityCentricLabFlyout.flyout.slos.columns.name', {
          defaultMessage: 'SLO',
        }),
        render: (name: string) => (
          <a
            role="button"
            tabIndex={0}
            data-test-subj="entityCentricLabSloLink"
            css={css`
              color: ${euiTheme.colors.primaryText};
              cursor: pointer;
              font-size: inherit;
              &:hover {
                text-decoration: underline;
              }
            `}
            onClick={() => {}}
          >
            {name} <EuiIcon type="external" size="s" aria-hidden={true} />
          </a>
        ),
      },
      {
        field: 'target',
        name: i18n.translate('entityCentricLabFlyout.flyout.slos.columns.target', {
          defaultMessage: 'Target',
        }),
        width: '80px',
        render: (target: string) => <EuiText size={cellSize}>{target}</EuiText>,
      },
      {
        field: 'current',
        name: i18n.translate('entityCentricLabFlyout.flyout.slos.columns.current', {
          defaultMessage: 'Current',
        }),
        width: '80px',
        render: (current: string, row: SloRow) => (
          <EuiText
            size={cellSize}
            css={css`
              font-weight: 600;
              color: ${
                row.status === 'Met'
                  ? 'inherit'
                  : row.status === 'Degrading'
                    ? 'var(--euiColorWarningText, #b5a642)'
                    : 'var(--euiColorDangerText, #bd271e)'
              };
            `}
          >
            {current}
          </EuiText>
        ),
      },
      {
        field: 'status',
        name: i18n.translate('entityCentricLabFlyout.flyout.slos.columns.status', {
          defaultMessage: 'Status',
        }),
        width: '95px',
        render: (status: SloStatus) => (
          <EuiBadge color={SLO_STATUS_COLOR[status]}>{status}</EuiBadge>
        ),
      },
    ],
    [cellSize]
  );

  if (slos.slos.length === 0) {
    return (
      <EuiEmptyPrompt
        iconType="visGauge"
        title={
          <h2>
            {i18n.translate('entityCentricLabFlyout.flyout.slos.empty.title', {
              defaultMessage: 'No SLOs defined',
            })}
          </h2>
        }
        body={
          <EuiText size="s" color="subdued">
            <p>
              {i18n.translate('entityCentricLabFlyout.flyout.slos.empty.body', {
                defaultMessage:
                  'Service Level Objectives help you track reliability targets for this entity. Create an SLO to start monitoring availability, latency, or error rate against a target.',
              })}
            </p>
          </EuiText>
        }
        actions={
          <EuiButton
            color="primary"
            href={kibanaAppHref('/app/slos/create')}
            target="_blank"
            iconType="external"
            iconSide="right"
            data-test-subj="entityCentricLabSlosCreateButton"
          >
            {i18n.translate('entityCentricLabFlyout.flyout.slos.empty.createButton', {
              defaultMessage: 'Create SLO',
            })}
          </EuiButton>
        }
      />
    );
  }

  const breachingCount = slos.slos.filter((s) => s.status === 'Breaching').length;
  const degradingCount = slos.slos.filter((s) => s.status === 'Degrading').length;

  return (
    <>
      <EuiFlexGroup gutterSize="s" responsive={false}>
        <EuiFlexItem>
          <EuiPanel hasBorder hasShadow={false} paddingSize="s">
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiIcon type="visGauge" size="l" color="subdued" />
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiText size="xs" color="subdued">
                  {i18n.translate('entityCentricLabFlyout.flyout.slos.stats.total', {
                    defaultMessage: 'Total SLOs',
                  })}
                </EuiText>
                <EuiTitle size="s">
                  <span>{slos.slos.length}</span>
                </EuiTitle>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiPanel>
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiPanel hasBorder hasShadow={false} paddingSize="s">
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiIcon type="error" size="l" color={breachingCount > 0 ? 'danger' : 'subdued'} />
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiText size="xs" color="subdued">
                  {i18n.translate('entityCentricLabFlyout.flyout.slos.stats.breaching', {
                    defaultMessage: 'Breaching',
                  })}
                </EuiText>
                <EuiTitle size="s">
                  <span>{breachingCount}</span>
                </EuiTitle>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiPanel>
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiPanel hasBorder hasShadow={false} paddingSize="s">
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiIcon
                  type="warning"
                  size="l"
                  color={degradingCount > 0 ? 'warning' : 'subdued'}
                />
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiText size="xs" color="subdued">
                  {i18n.translate('entityCentricLabFlyout.flyout.slos.stats.degrading', {
                    defaultMessage: 'Degrading',
                  })}
                </EuiText>
                <EuiTitle size="s">
                  <span>{degradingCount}</span>
                </EuiTitle>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiPanel>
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
              {i18n.translate('entityCentricLabFlyout.flyout.slos.detailsTitle', {
                defaultMessage: 'SLO details',
              })}
            </h4>
          </EuiTitle>
          <EuiText size="s" color="subdued">
            {i18n.translate('entityCentricLabFlyout.flyout.slos.showingCount', {
              defaultMessage:
                'Showing {start}-{end} of {total} {total, plural, one {SLO} other {SLOs}}',
              values: {
                start: pageIndex * pageSize + 1,
                end: Math.min((pageIndex + 1) * pageSize, slos.slos.length),
                total: slos.slos.length,
              },
            })}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButton
            size="s"
            color="primary"
            iconType="plus"
            href={kibanaAppHref('/app/slos/create')}
            target="_blank"
            data-test-subj="entityCentricLabSlosCreateCta"
          >
            {i18n.translate('entityCentricLabFlyout.flyout.slos.createButton', {
              defaultMessage: 'Create SLO',
            })}
          </EuiButton>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      <div css={tableCss}>
        <EuiBasicTable<SloRow>
          items={slos.slos.slice(pageIndex * pageSize, pageIndex * pageSize + pageSize) as SloRow[]}
          columns={columns}
          compressed={density === 'compact'}
          tableCaption={i18n.translate('entityCentricLabFlyout.flyout.slos.tableCaption', {
            defaultMessage: 'Service Level Objectives',
          })}
          pagination={{
            pageIndex,
            pageSize,
            totalItemCount: slos.slos.length,
            pageSizeOptions: [10, 25, 50],
          }}
          onChange={({ page }: Criteria<SloRow>) => {
            if (page) {
              setPagination({ pageIndex: page.index, pageSize: page.size });
            }
          }}
          data-test-subj="entityCentricLabSlosTable"
        />
      </div>
    </>
  );
};
