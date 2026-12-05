/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiErrorBoundary, EuiSpacer } from '@elastic/eui';
import { PluginStart } from '@kbn/core-di';
import { useService } from '@kbn/core-di-browser';
import type { ChangeHistoryInsightsPublicStart } from '@kbn/change-history-insights-plugin/public';
import { ALERTING_V2_INSIGHTS_PROVIDER_ID } from '../../../../common/rule_changes_history_constants';
import { UserCapabilities } from '../../../services/user_capabilities';
import { AlertTimelineSection } from './alert_timeline/alert_timeline_section';
import { ArtifactsSection, SignalArtifactsSection } from './artifacts';
import { SignalRuleOverview } from './signal_rule_overview';
import { useRule } from '../rule_context';

export const RuleOverviewSection: React.FC = () => {
  const rule = useRule();
  const canReadAlerts = useService(UserCapabilities).canRead('alerts');
  const changeHistoryInsights = useService(PluginStart('changeHistoryInsights'), {
    optional: true,
  }) as ChangeHistoryInsightsPublicStart | undefined;

  return (
    <div data-test-subj="ruleOverviewSection">
      {rule.kind === 'signal' ? (
        <EuiErrorBoundary>
          <SignalRuleOverview />
        </EuiErrorBoundary>
      ) : canReadAlerts ? (
        <EuiErrorBoundary>
          <AlertTimelineSection />
        </EuiErrorBoundary>
      ) : null}
      {canReadAlerts && changeHistoryInsights ? (
        <>
          <EuiSpacer size="l" />
          <EuiErrorBoundary>
            <changeHistoryInsights.ChangeHistoryInsights
              providerId={ALERTING_V2_INSIGHTS_PROVIDER_ID}
              objectId={rule.id}
            />
          </EuiErrorBoundary>
        </>
      ) : null}
      {rule.kind === 'alert' ? (
        <>
          <EuiSpacer size="l" />
          <ArtifactsSection rule={rule} />
        </>
      ) : null}
      {rule.kind === 'signal' ? (
        <>
          <EuiSpacer size="l" />
          <SignalArtifactsSection rule={rule} />
        </>
      ) : null}
    </div>
  );
};
