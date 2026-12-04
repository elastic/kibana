/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiPanel,
  EuiSpacer,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import { noop } from 'lodash/fp';
import { PreferenceFormattedDate } from '../../../../common/components/formatted_date';
import { FLYOUT_ORIGIN } from '../../../../common/lib/telemetry';
import { getSeverityColor } from '../../../../detections/components/alerts_kpis/severity_level_panel/helpers';
import { useRuleDetailsLink } from '../../../../flyout_v2/rule/main/hooks/use_rule_details_link';
import { cellActionRenderer } from '../../../../flyout_v2/shared/components/cell_actions';
import { useFlyoutApi } from '../../../../flyout_v2/use_flyout_api';
import type { RunAlertRecord } from '../activity/types';
import type { ActionItem } from './action_model';
import * as t from './conversation_translations';
import { returnToTrigger } from './return_to_trigger';

export const ConversationAlert = ({
  alert,
  action,
  onLocateAction,
  showAssociation = false,
}: {
  alert: RunAlertRecord;
  action?: ActionItem;
  onLocateAction?: (key: string) => void;
  showAssociation?: boolean;
}) => {
  const { euiTheme } = useEuiTheme();
  const { openDocumentFlyoutFromIndexAsChild } = useFlyoutApi();
  const ruleHref = useRuleDetailsLink({ ruleId: alert.ruleUuid ?? null });
  const severity = alert.severity?.toLowerCase();
  const { id, index, ruleName, timestamp } = alert;
  return (
    <EuiPanel
      hasBorder
      hasShadow={false}
      paddingSize="s"
      css={{ overflowWrap: 'anywhere' }}
      data-test-subj="aiConversationAlert"
    >
      <EuiFlexGroup gutterSize="s" responsive={false} alignItems="center" wrap>
        <EuiFlexItem grow={false}>
          <EuiText size="s">
            <strong>{ruleName ?? t.ALERT}</strong>
          </EuiText>
        </EuiFlexItem>
        {severity && (
          <EuiFlexItem grow={false}>
            <EuiBadge color={getSeverityColor(severity, euiTheme)}>{severity}</EuiBadge>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      {timestamp && (
        <EuiText size="xs" color="subdued">
          {t.ALERT_CREATED} <PreferenceFormattedDate value={new Date(timestamp)} />
        </EuiText>
      )}
      {showAssociation && (
        <EuiText size="xs" color="subdued">
          {action ? (
            <>
              {action.kind === 'tool_call' ? t.MATCHED_PROCESS : t.ALERT_ON_ACTION}
              {onLocateAction && (
                <>
                  {' · '}
                  <EuiLink onClick={() => onLocateAction(action.key)}>
                    <PreferenceFormattedDate value={new Date(action.time)} dateFormat="HH:mm:ss" />
                  </EuiLink>
                </>
              )}
            </>
          ) : (
            t.ACTION_UNAVAILABLE
          )}
        </EuiText>
      )}
      <EuiSpacer size="xs" />
      <EuiFlexGroup gutterSize="s" responsive={false} alignItems="center" wrap>
        <EuiFlexItem grow={false}>
          {index ? (
            <EuiButton
              size="s"
              onClick={(event: React.MouseEvent<HTMLElement>) =>
                returnToTrigger(
                  openDocumentFlyoutFromIndexAsChild(
                    {
                      documentId: id,
                      indexName: index,
                      renderCellActions: cellActionRenderer,
                      onAlertUpdated: noop,
                      origin: FLYOUT_ORIGIN.INSIGHTS_ALERTS,
                      title: ruleName,
                    },
                    { useMainHistory: true }
                  ),
                  event.currentTarget
                )
              }
              data-test-subj="aiConversationOpenAlert"
            >
              {t.OPEN_ALERT}
            </EuiButton>
          ) : (
            <EuiText size="xs" color="subdued">
              {t.ALERT_RECORD_UNAVAILABLE}
            </EuiText>
          )}
        </EuiFlexItem>
        {ruleHref && (
          <EuiFlexItem grow={false}>
            <EuiLink
              href={ruleHref}
              target="_blank"
              rel="noopener noreferrer"
              data-test-subj="aiConversationViewRule"
            >
              {t.VIEW_RULE}
            </EuiLink>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
    </EuiPanel>
  );
};
