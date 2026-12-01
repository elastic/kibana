/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, useContext, useMemo } from 'react';
import {
  EuiAccordion,
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiLink,
  EuiText,
  EuiToolTip,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { FormattedMessage } from '@kbn/i18n-react';
import { i18n } from '@kbn/i18n';
import { noop } from 'lodash/fp';
import { getSeverityColor } from '../../../../../detections/components/alerts_kpis/severity_level_panel/helpers';
import { useFlyoutApi } from '../../../../use_flyout_api';
import { cellActionRenderer } from '../../../../shared/components/cell_actions';
import { FLYOUT_ORIGIN } from '../../../../../common/lib/telemetry';
import { PreferenceFormattedDate } from '../../../../../common/components/formatted_date';
import type { RunAlertRecord } from '../../../../../entity_analytics/components/ai_security/activity/types';
import type { AgentAlert } from '../../../../../entity_analytics/components/ai_security/types';
import { countBySeverity, groupAlertsByRule } from './alert_groups';
import { AI_AGENT_TEST_IDS } from '../test_ids';

/** The session's alerts by the process each fired on, so a step can show its own. */
export const StepAlertsContext = createContext<ReadonlyMap<string, readonly RunAlertRecord[]>>(
  new Map()
);

export const useStepAlerts = (processEntityId: string | undefined): readonly RunAlertRecord[] =>
  useContext(StepAlertsContext).get(processEntityId ?? '') ?? [];

/** Groups a session's alerts by the process they fired on. */
export const alertsByProcess = (
  alerts: readonly RunAlertRecord[]
): Map<string, RunAlertRecord[]> => {
  const result = new Map<string, RunAlertRecord[]>();
  for (const alert of alerts) {
    if (alert.processEntityId) {
      result.set(alert.processEntityId, [...(result.get(alert.processEntityId) ?? []), alert]);
    }
  }
  return result;
};

const toAgentAlert = (alert: RunAlertRecord): AgentAlert => ({
  id: alert.id,
  index: alert.index ?? '',
  timestamp: alert.timestamp,
  ruleName: alert.ruleName,
  severity: alert.severity?.toLowerCase(),
  status: alert.workflowStatus,
  riskScore: alert.riskScore,
  isMock: false,
});

const STEP_ALERTS_LABEL = (count: number) =>
  i18n.translate('xpack.securitySolution.flyout.entityDetails.aiAgent.activity.stepAlerts', {
    defaultMessage: '{count, plural, one {# alert} other {# alerts}}',
    values: { count },
  });

/** A marker on a step that raised alerts, with their rules in a tooltip. */
export const StepAlertsBadge = ({ alerts }: { alerts: readonly RunAlertRecord[] }) => {
  if (alerts.length === 0) return null;
  const rules = [...new Set(alerts.map(({ ruleName }) => ruleName).filter(Boolean))];
  const label = STEP_ALERTS_LABEL(alerts.length);
  return (
    <EuiToolTip content={rules.join('\n') || label}>
      <EuiBadge
        color="danger"
        iconType="warning"
        tabIndex={0}
        aria-label={`${label}: ${rules.join(', ')}`}
        data-test-subj={AI_AGENT_TEST_IDS.stepAlerts}
      >
        {label}
      </EuiBadge>
    </EuiToolTip>
  );
};

export interface SessionAlertsProps {
  readonly alerts: readonly RunAlertRecord[];
  readonly isOpen: boolean;
  readonly onToggle: (isOpen: boolean) => void;
}

/**
 * The session's alerts, grouped by rule with the worst first, collapsed until asked for. Each rule
 * opens its newest alert in the alert flyout.
 */
export const SessionAlerts = ({ alerts, isOpen, onToggle }: SessionAlertsProps) => {
  const { euiTheme } = useEuiTheme();
  const { openDocumentFlyoutFromIndexAsChild } = useFlyoutApi();
  const accordionId = useGeneratedHtmlId({ prefix: 'aiAgentSessionAlerts' });
  const agentAlerts = useMemo(() => alerts.map(toAgentAlert), [alerts]);
  const groups = useMemo(() => groupAlertsByRule(agentAlerts), [agentAlerts]);
  const bySeverity = useMemo(() => countBySeverity(agentAlerts), [agentAlerts]);
  if (alerts.length === 0) return null;

  return (
    <EuiAccordion
      id={accordionId}
      forceState={isOpen ? 'open' : 'closed'}
      onToggle={onToggle}
      paddingSize="none"
      data-test-subj={AI_AGENT_TEST_IDS.sessionAlertsList}
      buttonProps={{ 'data-test-subj': AI_AGENT_TEST_IDS.sessionAlertsToggle }}
      buttonContent={
        <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false} wrap>
          <EuiFlexItem grow={false}>
            <EuiText size="s">
              <strong>
                <FormattedMessage
                  id="xpack.securitySolution.flyout.entityDetails.aiAgent.activity.sessionAlertsTitle"
                  defaultMessage="Alerts in this session ({count})"
                  values={{ count: alerts.length }}
                />
              </strong>
            </EuiText>
          </EuiFlexItem>
          {bySeverity.map(([severity, count]) => (
            <EuiFlexItem grow={false} key={severity}>
              <EuiHealth color={getSeverityColor(severity, euiTheme)}>
                <EuiText size="xs">{`${severity} ${count}`}</EuiText>
              </EuiHealth>
            </EuiFlexItem>
          ))}
        </EuiFlexGroup>
      }
    >
      <ul
        css={css`
          list-style: none;
          margin: ${euiTheme.size.s} 0 0;
          padding: 0;
        `}
      >
        {groups.map(({ key, ruleName, count, severity, newest }) => (
          <li
            key={key}
            css={css`
              display: flex;
              gap: ${euiTheme.size.s};
              align-items: baseline;
              padding: ${euiTheme.size.xs} 0;
              border-top: 1px solid ${euiTheme.colors.borderBaseSubdued};
            `}
          >
            <EuiText size="xs" css={{ minWidth: 0, flex: 1 }}>
              <EuiLink
                onClick={() =>
                  openDocumentFlyoutFromIndexAsChild({
                    documentId: newest.id,
                    indexName: newest.index,
                    renderCellActions: cellActionRenderer,
                    onAlertUpdated: noop,
                    origin: FLYOUT_ORIGIN.INSIGHTS_ALERTS,
                    title: ruleName,
                  })
                }
                data-test-subj={AI_AGENT_TEST_IDS.sessionAlertRule}
              >
                {ruleName ?? newest.id}
              </EuiLink>
            </EuiText>
            {count > 1 && (
              <EuiText size="xs" color="subdued">
                {`×${count}`}
              </EuiText>
            )}
            <EuiText size="xs" color="subdued">
              <PreferenceFormattedDate value={new Date(newest.timestamp)} dateFormat="HH:mm:ss" />
            </EuiText>
            {severity && (
              <EuiBadge color={getSeverityColor(severity, euiTheme)}>{severity}</EuiBadge>
            )}
          </li>
        ))}
      </ul>
    </EuiAccordion>
  );
};
