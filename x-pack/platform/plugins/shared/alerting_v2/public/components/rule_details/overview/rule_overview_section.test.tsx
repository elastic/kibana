/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import type {
  ChangeHistoryInsightsFetchProps,
  ChangeHistoryInsightsPublicStart,
} from '@kbn/change-history-insights-plugin/public';
import { RuleOverviewSection } from './rule_overview_section';
import { RuleProvider } from '../rule_context';
import type { RuleApiResponse } from '../../../services/rules_api';

jest.mock('./alert_timeline/alert_timeline_section', () => ({
  AlertTimelineSection: () => <div data-test-subj="alertTimelineSectionMock">timeline</div>,
}));

jest.mock('./signal_rule_overview', () => ({
  SignalRuleOverview: () => <div data-test-subj="signalRuleOverviewMock">signal</div>,
}));

jest.mock('./artifacts', () => ({
  ArtifactsSection: () => <div data-test-subj="artifactsSectionMock">artifacts</div>,
  SignalArtifactsSection: () => (
    <div data-test-subj="signalArtifactsSectionMock">signal artifacts</div>
  ),
}));

const mockCanRead = jest.fn();
const mockChangeHistoryInsights: {
  current?: ChangeHistoryInsightsPublicStart;
} = {};

jest.mock('@kbn/core-di-browser', () => ({
  CoreStart: (key: string) => key,
  useService: (token: unknown) =>
    token === Symbol.for('plugin.start.changeHistoryInsights')
      ? mockChangeHistoryInsights.current
      : { canRead: mockCanRead },
}));

const ChangeHistoryInsightsMock = ({ providerId, objectId }: ChangeHistoryInsightsFetchProps) => (
  <div data-test-subj="changeHistoryInsightsMock">{`${providerId}:${objectId}`}</div>
);

const baseRule: RuleApiResponse = {
  id: 'rule-1',
  kind: 'alert',
  enabled: true,
  version: 1,
  metadata: { name: 'Test Rule' },
  time_field: '@timestamp',
  schedule: { every: '5m', lookback: '10m' },
  query: { base: 'FROM logs-*' },
  created_by: { profile_uid: 'alice@example.com' },
  created_at: '2026-03-01T12:00:00.000Z',
  updated_by: { profile_uid: 'bob@example.com' },
  updated_at: '2026-03-04T12:00:00.000Z',
};

const renderSection = (rule: RuleApiResponse) =>
  render(
    <I18nProvider>
      <RuleProvider rule={rule}>
        <RuleOverviewSection />
      </RuleProvider>
    </I18nProvider>
  );

describe('RuleOverviewSection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCanRead.mockReturnValue(true);
    mockChangeHistoryInsights.current = undefined;
  });

  describe('activity section routing', () => {
    it('renders the alert timeline for alert rules', () => {
      renderSection({ ...baseRule, kind: 'alert' });
      expect(screen.getByTestId('alertTimelineSectionMock')).toBeInTheDocument();
      expect(screen.queryByTestId('signalRuleOverviewMock')).not.toBeInTheDocument();
    });

    it('renders the signal overview instead of the timeline for signal rules', () => {
      renderSection({ ...baseRule, kind: 'signal' });
      expect(screen.getByTestId('signalRuleOverviewMock')).toBeInTheDocument();
      expect(screen.queryByTestId('alertTimelineSectionMock')).not.toBeInTheDocument();
    });

    it('hides the alert timeline when the user cannot read alerts', () => {
      mockCanRead.mockReturnValue(false);
      renderSection({ ...baseRule, kind: 'alert' });
      expect(screen.queryByTestId('alertTimelineSectionMock')).not.toBeInTheDocument();
    });
  });

  describe('artifacts visibility', () => {
    it('shows the artifacts section for alert rules', () => {
      renderSection({ ...baseRule, kind: 'alert' });
      expect(screen.getByTestId('artifactsSectionMock')).toBeInTheDocument();
      expect(screen.queryByTestId('signalArtifactsSectionMock')).not.toBeInTheDocument();
    });

    it('shows the signal artifacts section for signal rules', () => {
      renderSection({ ...baseRule, kind: 'signal' });
      expect(screen.getByTestId('signalArtifactsSectionMock')).toBeInTheDocument();
      expect(screen.queryByTestId('artifactsSectionMock')).not.toBeInTheDocument();
    });
  });

  describe('change history insights', () => {
    const enableInsights = () => {
      mockChangeHistoryInsights.current = {
        ChangeHistoryInsights:
          ChangeHistoryInsightsMock as ChangeHistoryInsightsPublicStart['ChangeHistoryInsights'],
        getInsights: jest.fn(),
      };
    };

    it('renders insights for the rule when the plugin is available and the user can read alerts', () => {
      enableInsights();
      renderSection(baseRule);
      expect(screen.getByTestId('changeHistoryInsightsMock')).toHaveTextContent(
        'alerting-v2-rule:rule-1'
      );
    });

    it('omits insights when the plugin is unavailable', () => {
      renderSection(baseRule);
      expect(screen.queryByTestId('changeHistoryInsightsMock')).not.toBeInTheDocument();
      expect(screen.getByTestId('artifactsSectionMock')).toBeInTheDocument();
    });

    it('omits insights when the user cannot read alerts', () => {
      enableInsights();
      mockCanRead.mockReturnValue(false);
      renderSection(baseRule);
      expect(screen.queryByTestId('changeHistoryInsightsMock')).not.toBeInTheDocument();
    });
  });
});
