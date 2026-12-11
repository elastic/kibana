/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/server/mocks';
import {
  SECURITY_SOLUTION_ALERT_ANALYSIS_WORKFLOW_AGENT_ID,
  SECURITY_SOLUTION_ALERT_ANALYSIS_WORKFLOW_AUTO_CLOSE_CONFIDENCE_SCORE_MAX_THRESHOLD,
  SECURITY_SOLUTION_ALERT_ANALYSIS_WORKFLOW_AUTO_CLOSE_CONFIDENCE_SCORE_MIN_THRESHOLD,
  SECURITY_SOLUTION_ALERT_ANALYSIS_WORKFLOW_AUTO_CLOSE_ENABLED,
} from '@kbn/management-settings-ids';
import { agentBuilderDefaultAgentId } from '@kbn/agent-builder-common';
import { initUiSettings } from './ui_settings';
import { GRAPH_DAILY_JOB_MODE_SETTING } from '../common/entity_analytics/graph_daily_job/constants';
import type { ExperimentalFeatures } from '../common/experimental_features';
import {
  DEFEND_CONFIGURATION_TROUBLESHOOTING_UNIVERSAL_SKILL_SETTING,
  DEFEND_POLICY_MANAGEMENT_UNIVERSAL_SKILL_SETTING,
  ENABLE_ATTACK_DISCOVERY_WORKFLOWS_SETTING,
  ENABLE_ASSET_INVENTORY_SETTING,
} from '../common/constants';

describe('initUiSettings', () => {
  let mockUiSettings: ReturnType<typeof coreMock.createSetup>['uiSettings'];
  const mockExperimentalFeatures = {
    extendedRuleExecutionLoggingEnabled: false,
    ruleChangesHistoryEnabled: false,
  } as ExperimentalFeatures;

  beforeEach(() => {
    mockUiSettings = coreMock.createSetup().uiSettings;
  });

  it('registers ENABLE_ATTACK_DISCOVERY_WORKFLOWS_SETTING synchronously', () => {
    initUiSettings(mockUiSettings, mockExperimentalFeatures, false);

    const registeredSettings = (mockUiSettings.register as jest.Mock).mock.calls[0][0];
    expect(registeredSettings).toHaveProperty(ENABLE_ATTACK_DISCOVERY_WORKFLOWS_SETTING);
  });

  it('registers ENABLE_ATTACK_DISCOVERY_WORKFLOWS_SETTING with value false (off by default)', () => {
    initUiSettings(mockUiSettings, mockExperimentalFeatures, false);

    const registeredSettings = (mockUiSettings.register as jest.Mock).mock.calls[0][0];
    expect(registeredSettings[ENABLE_ATTACK_DISCOVERY_WORKFLOWS_SETTING].value).toBe(false);
  });

  it('registers ENABLE_ATTACK_DISCOVERY_WORKFLOWS_SETTING as editable (not readonly)', () => {
    initUiSettings(mockUiSettings, mockExperimentalFeatures, false);

    const registeredSettings = (mockUiSettings.register as jest.Mock).mock.calls[0][0];
    expect(registeredSettings[ENABLE_ATTACK_DISCOVERY_WORKFLOWS_SETTING].readonly).toBeUndefined();
  });

  it('positions ENABLE_ATTACK_DISCOVERY_WORKFLOWS_SETTING immediately before ENABLE_ASSET_INVENTORY_SETTING', () => {
    initUiSettings(mockUiSettings, mockExperimentalFeatures, false);

    const keys = Object.keys((mockUiSettings.register as jest.Mock).mock.calls[0][0]);
    expect(keys.indexOf(ENABLE_ASSET_INVENTORY_SETTING)).toBe(
      keys.indexOf(ENABLE_ATTACK_DISCOVERY_WORKFLOWS_SETTING) + 1
    );
  });

  it('registers alert analysis workflow settings', () => {
    initUiSettings(mockUiSettings, mockExperimentalFeatures, false);

    const registeredSettings = (mockUiSettings.register as jest.Mock).mock.calls[0][0];
    expect(registeredSettings).toEqual(
      expect.objectContaining({
        [SECURITY_SOLUTION_ALERT_ANALYSIS_WORKFLOW_AUTO_CLOSE_ENABLED]: expect.objectContaining({
          value: true,
          type: 'boolean',
          technicalPreview: true,
        }),
        [SECURITY_SOLUTION_ALERT_ANALYSIS_WORKFLOW_AUTO_CLOSE_CONFIDENCE_SCORE_MIN_THRESHOLD]:
          expect.objectContaining({
            value: 0.85,
            type: 'number',
            technicalPreview: true,
          }),
        [SECURITY_SOLUTION_ALERT_ANALYSIS_WORKFLOW_AUTO_CLOSE_CONFIDENCE_SCORE_MAX_THRESHOLD]:
          expect.objectContaining({
            value: 1,
            type: 'number',
            technicalPreview: true,
          }),
      })
    );
  });

  it('registers the alert analysis workflow agent setting defaulting to the default agent', () => {
    initUiSettings(mockUiSettings, mockExperimentalFeatures, false);

    const registeredSettings = (mockUiSettings.register as jest.Mock).mock.calls[0][0];
    expect(registeredSettings[SECURITY_SOLUTION_ALERT_ANALYSIS_WORKFLOW_AGENT_ID]).toEqual(
      expect.objectContaining({
        value: agentBuilderDefaultAgentId,
        type: 'string',
        sensitive: true,
        technicalPreview: true,
      })
    );
  });

  it('registers the universal troubleshooting skill setting as readonly in the UI when enabled', () => {
    initUiSettings(
      mockUiSettings,
      { ...mockExperimentalFeatures, automaticTroubleshootingUniversalSkill: true },
      false
    );

    const registeredSettings = (mockUiSettings.register as jest.Mock).mock.calls[0][0];
    expect(
      registeredSettings[DEFEND_CONFIGURATION_TROUBLESHOOTING_UNIVERSAL_SKILL_SETTING]
    ).toEqual(
      expect.objectContaining({
        value: true,
        type: 'boolean',
        readonly: true,
        readonlyMode: 'ui',
      })
    );
  });

  it('registers the universal policy management skill setting as readonly in the UI when enabled', () => {
    initUiSettings(
      mockUiSettings,
      { ...mockExperimentalFeatures, elasticDefendPolicyManagementUniversalSkill: true },
      false
    );

    const registeredSettings = (mockUiSettings.register as jest.Mock).mock.calls[0][0];
    expect(registeredSettings[DEFEND_POLICY_MANAGEMENT_UNIVERSAL_SKILL_SETTING]).toEqual(
      expect.objectContaining({
        value: true,
        type: 'boolean',
        readonly: true,
        readonlyMode: 'ui',
      })
    );
  });

  it('does not register the universal policy management skill setting when disabled', () => {
    initUiSettings(
      mockUiSettings,
      { ...mockExperimentalFeatures, elasticDefendPolicyManagementUniversalSkill: false },
      false
    );

    const registeredSettings = (mockUiSettings.register as jest.Mock).mock.calls[0][0];
    expect(registeredSettings).not.toHaveProperty(DEFEND_POLICY_MANAGEMENT_UNIVERSAL_SKILL_SETTING);
  });

  it('does not register the universal troubleshooting skill setting when disabled', () => {
    initUiSettings(
      mockUiSettings,
      { ...mockExperimentalFeatures, automaticTroubleshootingUniversalSkill: false },
      false
    );

    const registeredSettings = (mockUiSettings.register as jest.Mock).mock.calls[0][0];
    expect(registeredSettings).not.toHaveProperty(
      DEFEND_CONFIGURATION_TROUBLESHOOTING_UNIVERSAL_SKILL_SETTING
    );
  });

  it('registers the graph daily job mode setting, graph left in Elasticsearch by default', () => {
    initUiSettings(
      mockUiSettings,
      { ...mockExperimentalFeatures, entityAnalyticsGraphDailyJob: true },
      false
    );

    const registeredSettings = (mockUiSettings.register as jest.Mock).mock.calls[0][0];
    const setting = registeredSettings[GRAPH_DAILY_JOB_MODE_SETTING];
    expect(setting.value).toBe('passes');
    expect(setting.options).toEqual(['passes', 'memory']);
    expect(Object.keys(setting.optionLabels)).toEqual(['passes', 'memory']);
    expect(setting.schema.validate('memory')).toBe('memory');
    expect(() => setting.schema.validate('both')).toThrow();
    // A run reads it at its start, so the next run follows a change with no reload or restart.
    expect(setting.requiresPageReload).toBe(false);
  });

  it('does not register the graph daily job mode setting when the job is off', () => {
    initUiSettings(
      mockUiSettings,
      { ...mockExperimentalFeatures, entityAnalyticsGraphDailyJob: false },
      false
    );

    const registeredSettings = (mockUiSettings.register as jest.Mock).mock.calls[0][0];
    expect(registeredSettings).not.toHaveProperty(GRAPH_DAILY_JOB_MODE_SETTING);
  });
});
