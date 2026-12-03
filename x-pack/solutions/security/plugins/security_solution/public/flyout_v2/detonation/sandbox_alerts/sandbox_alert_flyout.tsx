/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo } from 'react';
import {
  EuiDescriptionList,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiHealth,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { FormattedDate } from '@kbn/i18n-react';
import type { SandboxAlert } from './data';
import { SEVERITY_COLOR } from './data';
import { SandboxDisclaimer, useSandboxStripes } from './shared';
import * as i18n from './translations';

export const SANDBOX_ALERT_FLYOUT_TEST_ID = 'sandboxAlertFlyout';

/** One sandbox alert. Marked as sandbox so it can't be mistaken for a real alert. */
export const SandboxAlertFlyout = memo(({ alert }: { alert: SandboxAlert }) => {
  const stripes = useSandboxStripes();
  return (
    <>
      <EuiFlyoutHeader
        hasBorder
        css={{ background: stripes }}
        data-test-subj={SANDBOX_ALERT_FLYOUT_TEST_ID}
      >
        <EuiText size="xs" color="subdued">
          {i18n.SANDBOX_ALERT}
        </EuiText>
        <EuiSpacer size="xs" />
        <EuiTitle size="s">
          <h2>{alert.rule}</h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <SandboxDisclaimer compact />
        <EuiSpacer size="m" />
        <EuiDescriptionList
          type="column"
          compressed
          columnWidths={[1, 2]}
          listItems={[
            {
              title: i18n.SEVERITY,
              description: <EuiHealth color={SEVERITY_COLOR[alert.severity]}>{alert.severity}</EuiHealth>,
            },
            { title: i18n.STATUS, description: alert.status },
            {
              title: i18n.DETECTED,
              description: (
                <FormattedDate
                  value={alert.detectedAt}
                  year="numeric"
                  month="short"
                  day="numeric"
                  hour="numeric"
                  minute="numeric"
                />
              ),
            },
            { title: i18n.PROCESS, description: alert.process },
            { title: i18n.TECHNIQUE, description: alert.technique },
            { title: i18n.ENVIRONMENT, description: i18n.SANDBOX_ENVIRONMENT },
          ]}
        />
        <EuiSpacer size="m" />
        <EuiTitle size="xxs">
          <h3>{i18n.DESCRIPTION}</h3>
        </EuiTitle>
        <EuiSpacer size="xs" />
        <EuiText size="s">{alert.description}</EuiText>
      </EuiFlyoutBody>
    </>
  );
});

SandboxAlertFlyout.displayName = 'SandboxAlertFlyout';
