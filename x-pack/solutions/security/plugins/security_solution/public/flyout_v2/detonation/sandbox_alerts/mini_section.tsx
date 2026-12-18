/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo } from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiLink, EuiSpacer, EuiText, useEuiTheme } from '@elastic/eui';
import { SANDBOX_ALERTS, SEVERITY_ORDER, countBySeverity } from './data';
import {
  SandboxDisclaimer,
  SandboxHelpTooltip,
  SeverityBar,
  SeverityPill,
  useSandboxStripes,
} from './shared';
import { useSandboxAlertsFlyoutApi } from './use_sandbox_alerts_flyout_api';
import * as i18n from './translations';

export const SANDBOX_ALERTS_SECTION_TEST_ID = 'detonationSandboxAlerts';

/**
 * Mini section of the report overview: how many sandbox alerts the detonation raised, by severity.
 * Styled differently from real alerts (dashed gray border, stripes, Sandbox badge) and carries a
 * disclaimer. The header opens the full list in a flyout.
 */
export const SandboxAlertsSection = memo(() => {
  const { euiTheme } = useEuiTheme();
  const stripes = useSandboxStripes();
  const { openSandboxAlertsFlyout } = useSandboxAlertsFlyoutApi();
  const counts = countBySeverity(SANDBOX_ALERTS);
  const topSeverity = SEVERITY_ORDER.find((s) => counts[s] > 0) ?? 'High';

  return (
    <div
      css={{
        border: `1px dashed ${euiTheme.colors.mediumShade}`,
        borderRadius: euiTheme.border.radius.medium,
        overflow: 'hidden',
      }}
      data-test-subj={SANDBOX_ALERTS_SECTION_TEST_ID}
    >
      <div css={{ padding: `${euiTheme.size.s} ${euiTheme.size.m}`, background: stripes }}>
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiLink
              color="text"
              onClick={openSandboxAlertsFlyout}
              aria-label={i18n.OPEN_LIST}
              data-test-subj="detonationSandboxAlertsHeader"
            >
              <EuiText size="s">
                <strong>{i18n.SANDBOX_ALERTS}</strong>
              </EuiText>
            </EuiLink>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <SandboxHelpTooltip />
          </EuiFlexItem>
        </EuiFlexGroup>
      </div>
      <div css={{ padding: euiTheme.size.m }}>
        <SandboxDisclaimer compact />
        <EuiSpacer size="m" />
        <EuiFlexGroup alignItems="center" gutterSize="l" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiText size="m" css={{ lineHeight: 1.1 }}>
              <strong css={{ fontSize: 28 }}>{SANDBOX_ALERTS.length}</strong>
            </EuiText>
            <EuiText size="xs" color="subdued">
              {i18n.SANDBOX_ALERTS_COUNT_LABEL}
            </EuiText>
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiFlexGroup direction="column" gutterSize="s" alignItems="flexEnd" responsive={false}>
              <EuiFlexItem grow={false}>
                <SeverityPill count={counts[topSeverity]} severity={topSeverity} />
              </EuiFlexItem>
              <EuiFlexItem grow={false} css={{ alignSelf: 'stretch' }}>
                <SeverityBar alerts={SANDBOX_ALERTS} />
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
        </EuiFlexGroup>
      </div>
    </div>
  );
});

SandboxAlertsSection.displayName = 'SandboxAlertsSection';
