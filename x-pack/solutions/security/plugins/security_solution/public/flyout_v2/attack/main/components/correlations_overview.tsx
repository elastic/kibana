/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useMemo } from 'react';
import { EuiFlexGroup } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { ExpandablePanel } from '../../../shared/components/expandable_panel';
import { InsightsSummaryRow } from '../../../document/main/components/insights_summary_row';
import { useAttackCorrelationsCounts } from '../hooks/use_attack_correlations_counts';
import { INSIGHTS_CORRELATIONS_TEST_ID } from '../constants/test_ids';

export interface CorrelationsOverviewProps {
  /** Alert IDs belonging to the attack; the count is displayed as related alerts. */
  alertIds: string[];
  /** Callback to open the Correlations tool flyout. */
  onShowCorrelations: () => void;
}

/**
 * Correlations section for the attack flyout. Renders the number of alerts of the attack, and how
 * many of them are related to another alert of the attack by source event, session and ancestry.
 */
export const CorrelationsOverview: React.FC<CorrelationsOverviewProps> = memo(
  ({ alertIds, onShowCorrelations }) => {
    const relatedAlertsCount = alertIds.length;
    const { alertsRelatedBySourceEvent, alertsRelatedBySession, alertsRelatedByAncestry, loading } =
      useAttackCorrelationsCounts(alertIds);

    const link = useMemo(
      () => ({
        callback: onShowCorrelations,
        tooltip: (
          <FormattedMessage
            id="xpack.securitySolution.flyoutV2.attack.overview.insights.correlationsLinkTooltip"
            defaultMessage="Show related alerts"
          />
        ),
        text: (
          <FormattedMessage
            id="xpack.securitySolution.flyoutV2.attack.overview.insights.showCorrelationsLink"
            defaultMessage="Show correlations"
          />
        ),
      }),
      [onShowCorrelations]
    );

    return (
      <ExpandablePanel
        data-test-subj={INSIGHTS_CORRELATIONS_TEST_ID}
        header={{
          title: (
            <FormattedMessage
              id="xpack.securitySolution.flyoutV2.attack.overview.insights.correlationTitle"
              defaultMessage="Correlations"
            />
          ),
          link,
        }}
      >
        <EuiFlexGroup direction="column" gutterSize="s" responsive={false}>
          <InsightsSummaryRow
            text={
              <FormattedMessage
                id="xpack.securitySolution.flyoutV2.attack.overview.insights.relatedAlerts"
                defaultMessage="Related alerts"
              />
            }
            value={relatedAlertsCount}
            onShowDetails={onShowCorrelations}
            data-test-subj={`${INSIGHTS_CORRELATIONS_TEST_ID}RelatedAlerts`}
          />
          <InsightsSummaryRow
            loading={loading}
            text={
              <FormattedMessage
                id="xpack.securitySolution.flyoutV2.attack.overview.insights.alertsRelatedBySourceEvent"
                defaultMessage="Alerts related by source event"
              />
            }
            value={alertsRelatedBySourceEvent}
            onShowDetails={onShowCorrelations}
            data-test-subj={`${INSIGHTS_CORRELATIONS_TEST_ID}SourceEvent`}
          />
          <InsightsSummaryRow
            loading={loading}
            text={
              <FormattedMessage
                id="xpack.securitySolution.flyoutV2.attack.overview.insights.alertsRelatedBySession"
                defaultMessage="Alerts related by session"
              />
            }
            value={alertsRelatedBySession}
            onShowDetails={onShowCorrelations}
            data-test-subj={`${INSIGHTS_CORRELATIONS_TEST_ID}Session`}
          />
          <InsightsSummaryRow
            loading={loading}
            text={
              <FormattedMessage
                id="xpack.securitySolution.flyoutV2.attack.overview.insights.alertsRelatedByAncestry"
                defaultMessage="Alerts related by ancestry"
              />
            }
            value={alertsRelatedByAncestry}
            onShowDetails={onShowCorrelations}
            data-test-subj={`${INSIGHTS_CORRELATIONS_TEST_ID}Ancestry`}
          />
        </EuiFlexGroup>
      </ExpandablePanel>
    );
  }
);

CorrelationsOverview.displayName = 'CorrelationsOverview';
