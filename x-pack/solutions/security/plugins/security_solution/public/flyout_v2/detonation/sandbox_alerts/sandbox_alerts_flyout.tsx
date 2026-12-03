/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useMemo } from 'react';
import type { EuiBasicTableColumn } from '@elastic/eui';
import {
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiHealth,
  EuiInMemoryTable,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import type { SandboxAlert, SandboxSeverity } from './data';
import { SANDBOX_ALERTS, SEVERITY_COLOR, SEVERITY_ORDER, countBySeverity } from './data';
import {
  ExpandIcon,
  SandboxDisclaimer,
  SeverityBar,
  SeverityPill,
  useSandboxStripes,
} from './shared';
import { useSandboxAlertsFlyoutApi } from './use_sandbox_alerts_flyout_api';
import * as i18n from './translations';

export const SANDBOX_ALERTS_FLYOUT_TEST_ID = 'sandboxAlertsFlyout';

/**
 * List of the sandbox alerts of a detonation, shaped like the alerts list of other flyouts but
 * clearly marked as sandbox: striped header, Sandbox badge and a disclaimer.
 */
export const SandboxAlertsFlyout = memo(() => {
  const { euiTheme } = useEuiTheme();
  const stripes = useSandboxStripes();
  const { openSandboxAlertFlyout } = useSandboxAlertsFlyoutApi();
  const counts = countBySeverity(SANDBOX_ALERTS);
  const topSeverity = SEVERITY_ORDER.find((s) => counts[s] > 0) ?? 'High';

  const columns = useMemo<Array<EuiBasicTableColumn<SandboxAlert>>>(
    () => [
      {
        name: '',
        width: '40px',
        render: (alert: SandboxAlert) => (
          <EuiButtonIcon
            iconType={ExpandIcon}
            color="text"
            aria-label={i18n.OPEN_ALERT}
            onClick={() => openSandboxAlertFlyout(alert)}
            data-test-subj={`sandboxAlertOpen-${alert.id}`}
          />
        ),
      },
      { field: 'rule', name: i18n.RULE, sortable: true },
      {
        field: 'severity',
        name: i18n.SEVERITY,
        sortable: true,
        render: (severity: SandboxSeverity) => (
          <EuiHealth color={SEVERITY_COLOR[severity]}>{severity}</EuiHealth>
        ),
      },
      { field: 'status', name: i18n.STATUS, sortable: true },
    ],
    [openSandboxAlertFlyout]
  );

  return (
    <>
      <EuiFlyoutHeader
        hasBorder
        css={{ background: stripes }}
        data-test-subj={SANDBOX_ALERTS_FLYOUT_TEST_ID}
      >
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiTitle size="s">
              <h2>{i18n.SANDBOX_ALERTS}</h2>
            </EuiTitle>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <SandboxDisclaimer />
        <EuiSpacer size="m" />
        <div
          css={{
            padding: euiTheme.size.m,
            border: `1px dashed ${euiTheme.colors.mediumShade}`,
            borderRadius: euiTheme.border.radius.medium,
          }}
        >
          <EuiFlexGroup justifyContent="spaceBetween" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiText size="s">
                <strong>{i18n.SANDBOX_ALERTS}</strong>
              </EuiText>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <SeverityPill count={counts[topSeverity]} severity={topSeverity} />
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiSpacer size="s" />
          <SeverityBar alerts={SANDBOX_ALERTS} />
        </div>
        <EuiSpacer size="m" />
        <EuiInMemoryTable
          tableCaption={i18n.SANDBOX_ALERTS}
          items={SANDBOX_ALERTS}
          columns={columns}
          itemId="id"
          pagination={{ initialPageSize: 10, pageSizeOptions: [10, 25, 50] }}
          sorting={{ sort: { field: 'severity', direction: 'asc' } }}
          rowProps={(alert) => ({ 'data-test-subj': `sandboxAlertRow-${alert.id}` })}
        />
      </EuiFlyoutBody>
    </>
  );
});

SandboxAlertsFlyout.displayName = 'SandboxAlertsFlyout';
