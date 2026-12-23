/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiBasicTable,
  EuiButton,
  EuiContextMenu,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiPanel,
  EuiPopover,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import type { EuiBasicTableColumn, EuiContextMenuPanelDescriptor } from '@elastic/eui';
import { FormattedDate } from '@kbn/i18n-react';
import { InfoBlocks } from '@kbn/flyout-info-blocks';
import { ExpandableSection } from '../../shared/components/expandable_section';
import type { SandboxAlert, SandboxSeverity } from './data';
import { SEVERITY_COLOR } from './data';
import { SandboxDisclaimer, useSandboxStripes } from './shared';
import * as i18n from './translations';

export const SANDBOX_ALERT_FLYOUT_TEST_ID = 'sandboxAlertFlyout';
export const SANDBOX_ALERT_TAKE_ACTION_TEST_ID = 'sandboxAlertTakeAction';
export const SANDBOX_ALERT_ACTIONS_MENU_TEST_ID = 'sandboxAlertActionsMenu';

/** Risk score an alert of each severity gets by default, like a real alert. */
const RISK_SCORE: Record<SandboxSeverity, number> = { High: 73, Medium: 47, Low: 21 };

interface FieldRow {
  field: string;
  value: string;
}

const FIELD_COLUMNS: Array<EuiBasicTableColumn<FieldRow>> = [
  { field: 'field', name: i18n.FIELD, width: '40%' },
  { field: 'value', name: i18n.VALUE },
];

/** The "Take action" menu of the footer. Its actions are not decided yet. */
const TakeAction = memo(() => {
  const [isOpen, setIsOpen] = useState(false);
  const panels = useMemo<EuiContextMenuPanelDescriptor[]>(
    () => [
      {
        id: 0,
        items: [
          {
            name: i18n.ACTIONS_TBD,
            disabled: true,
            'data-test-subj': 'sandboxAlertActionsTbd',
          },
        ],
      },
    ],
    []
  );

  return (
    <EuiPopover
      aria-label={i18n.TAKE_ACTION}
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      anchorPosition="upRight"
      panelPaddingSize="none"
      button={
        <EuiButton
          fill
          iconType="chevronSingleDown"
          iconSide="right"
          onClick={() => setIsOpen((open) => !open)}
          data-test-subj={SANDBOX_ALERT_TAKE_ACTION_TEST_ID}
        >
          {i18n.TAKE_ACTION}
        </EuiButton>
      }
    >
      <EuiContextMenu
        initialPanelId={0}
        panels={panels}
        data-test-subj={SANDBOX_ALERT_ACTIONS_MENU_TEST_ID}
      />
    </EuiPopover>
  );
});
TakeAction.displayName = 'TakeAction';

/**
 * One detonation alert, laid out like a regular alert: title, date, badges, a read-only summary
 * card, details and a Take action menu. It cannot be assigned, annotated or have its status
 * changed, and it is marked as not real: gray diagonal lines on top of the header and a short
 * callout.
 */
export const SandboxAlertFlyout = memo(({ alert }: { alert: SandboxAlert }) => {
  const stripes = useSandboxStripes();

  const fields = useMemo<FieldRow[]>(
    () => [
      { field: 'kibana.alert.rule.name', value: alert.rule },
      { field: 'process', value: alert.process },
      { field: 'threat.technique', value: alert.technique },
      { field: 'kibana.alert.severity', value: alert.severity },
      { field: 'host.environment', value: i18n.SANDBOX_ENVIRONMENT },
    ],
    [alert]
  );

  return (
    <>
      <EuiFlyoutHeader hasBorder data-test-subj={SANDBOX_ALERT_FLYOUT_TEST_ID}>
        <div
          aria-hidden="true"
          css={{ height: 20, margin: '-16px -16px 12px', background: stripes }}
          data-test-subj="sandboxAlertStripes"
        />
        <EuiTitle size="s">
          <h2>{alert.rule}</h2>
        </EuiTitle>
        <EuiSpacer size="xs" />
        <EuiText size="xs" color="subdued" data-test-subj="sandboxAlertDate">
          <FormattedDate
            value={alert.detectedAt}
            year="numeric"
            month="short"
            day="numeric"
            hour="numeric"
            minute="numeric"
            second="numeric"
          />
        </EuiText>
        <EuiSpacer size="s" />
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
          <EuiFlexItem grow={false}>
            <EuiBadge color="default" iconType="warning" data-test-subj="sandboxAlertTypeBadge">
              {i18n.ALERT_BADGE}
            </EuiBadge>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiBadge color={SEVERITY_COLOR[alert.severity]} data-test-subj="sandboxAlertSeverity">
              {alert.severity}
            </EuiBadge>
          </EuiFlexItem>
        </EuiFlexGroup>
        <EuiSpacer size="m" />
        <InfoBlocks
          maxColumns={2}
          data-test-subj="sandboxAlertSummary"
          items={[
            { id: 'status', title: i18n.STATUS, value: alert.status },
            { id: 'riskScore', title: i18n.RISK_SCORE, value: String(RISK_SCORE[alert.severity]) },
          ]}
        />
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <SandboxDisclaimer compact />
        <EuiSpacer size="m" />
        <ExpandableSection
          title={i18n.ABOUT}
          expanded
          gutterSize="s"
          data-test-subj="sandboxAlertAbout"
        >
          <EuiPanel hasBorder hasShadow={false}>
            <EuiTitle size="xxs">
              <h3>{i18n.RULE_DESCRIPTION}</h3>
            </EuiTitle>
            <EuiSpacer size="xs" />
            <EuiText size="s" data-test-subj="sandboxAlertDescription">
              {alert.description}
            </EuiText>
          </EuiPanel>
        </ExpandableSection>
        <EuiSpacer size="m" />
        <ExpandableSection
          title={i18n.HIGHLIGHTED_FIELDS}
          expanded
          gutterSize="s"
          data-test-subj="sandboxAlertHighlightedFields"
        >
          <EuiPanel hasBorder hasShadow={false} paddingSize="s">
            <EuiBasicTable<FieldRow>
              tableCaption={i18n.HIGHLIGHTED_FIELDS}
              items={fields}
              columns={FIELD_COLUMNS}
              compressed
            />
          </EuiPanel>
        </ExpandableSection>
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="flexEnd" responsive={false}>
          <EuiFlexItem grow={false}>
            <TakeAction />
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </>
  );
});

SandboxAlertFlyout.displayName = 'SandboxAlertFlyout';
