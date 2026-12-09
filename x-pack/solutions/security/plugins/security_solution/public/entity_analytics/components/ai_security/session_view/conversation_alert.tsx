/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiLink } from '@elastic/eui';
import { noop } from 'lodash/fp';
import { PreferenceFormattedDate } from '../../../../common/components/formatted_date';
import { FLYOUT_ORIGIN } from '../../../../common/lib/telemetry';
import { getShortRuleName } from '../components/detection_badge';
import { DetectionLine } from './detection_line';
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
  const { openDocumentFlyoutFromIndexAsChild } = useFlyoutApi();
  const ruleHref = useRuleDetailsLink({ ruleId: alert.ruleUuid ?? null });
  const { id, index, ruleName, timestamp } = alert;
  // Named as a lead is: the detection the alert's own event names, else the rule's short name.
  const name = alert.eventRuleName ?? (ruleName ? getShortRuleName(ruleName) : t.ALERT);
  const open = (trigger: HTMLElement) =>
    returnToTrigger(
      openDocumentFlyoutFromIndexAsChild({
        documentId: id,
        indexName: index ?? '',
        renderCellActions: cellActionRenderer,
        onAlertUpdated: noop,
        origin: FLYOUT_ORIGIN.INSIGHTS_ALERTS,
        title: ruleName,
      }),
      trigger
    );
  return (
    <DetectionLine
      severity={alert.severity}
      name={name}
      onOpen={index ? open : undefined}
      openLabel={t.OPEN_ALERT}
      linkTestSubj="aiConversationOpenAlert"
      data-test-subj="aiConversationAlert"
      meta={
        <>
          {!index && (
            <>
              {t.ALERT_RECORD_UNAVAILABLE}
              {' · '}
            </>
          )}
          {timestamp && (
            <>
              {t.ALERT_CREATED} <PreferenceFormattedDate value={new Date(timestamp)} />
            </>
          )}
          {/* The rule that raised the alert, in grey, opens the rule. */}
          {ruleName && (
            <>
              {' · '}
              {t.RULE_LABEL}{' '}
              {ruleHref ? (
                <EuiLink
                  href={ruleHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  color="subdued"
                  title={t.VIEW_RULE}
                  data-test-subj="aiConversationViewRule"
                >
                  {ruleName}
                </EuiLink>
              ) : (
                ruleName
              )}
            </>
          )}
          {showAssociation && (
            <>
              {' · '}
              {action ? (
                <>
                  {action.kind === 'tool_call' ? t.MATCHED_PROCESS : t.ALERT_ON_ACTION}
                  {onLocateAction && (
                    <>
                      {' · '}
                      <EuiLink color="subdued" onClick={() => onLocateAction(action.key)}>
                        <PreferenceFormattedDate
                          value={new Date(action.time)}
                          dateFormat="HH:mm:ss"
                        />
                      </EuiLink>
                    </>
                  )}
                </>
              ) : (
                t.ACTION_UNAVAILABLE
              )}
            </>
          )}
        </>
      }
    />
  );
};
