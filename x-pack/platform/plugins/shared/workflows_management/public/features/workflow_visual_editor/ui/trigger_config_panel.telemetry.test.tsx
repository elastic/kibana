/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { I18nProvider } from '@kbn/i18n-react';
import { TriggerConfigPanel } from './trigger_config_panel';
import type { GraphTelemetry } from '../model/graph_telemetry';
import { GraphTelemetryProvider } from '../model/graph_telemetry';
import { createMockGraphTelemetry } from '../model/graph_telemetry.mock';

jest.mock('@kbn/code-editor', () => ({
  CodeEditor: (props: { value: string; onChange?: (v: string) => void; dataTestSubj?: string }) => (
    <textarea
      data-test-subj={props.dataTestSubj ?? 'mocked-code-editor'}
      value={props.value}
      onChange={(e) => props.onChange?.(e.target.value)}
    />
  ),
}));
jest.mock('@kbn/monaco', () => ({ YAML_LANG_ID: 'yaml' }));
jest.mock('@kbn/workflows-ui', () => ({
  workflowsEditorChromeOverrides: {},
  ensureWorkflowGraphEuiIcons: jest.fn(),
  resolveNodeChipStyle: () => ({
    background: 'bg-accent',
    border: 'border-accent',
    iconColor: 'text-accent',
    isBrand: false,
  }),
}));
jest.mock('../../../shared/ui/step_icons/step_icon', () => ({
  StepIcon: () => <span data-test-subj="mocked-step-icon" />,
}));

const renderPanel = (reporter: GraphTelemetry) =>
  render(
    <I18nProvider>
      <GraphTelemetryProvider value={reporter}>
        <TriggerConfigPanel
          mode="edit"
          triggerType="scheduled"
          triggerLabel="Scheduled"
          initialFragment={'type: scheduled\nwith:\n  every: 5m\n'}
          onFragmentChange={jest.fn()}
          onClose={jest.fn()}
          onRevert={jest.fn()}
        />
      </GraphTelemetryProvider>
    </I18nProvider>
  );

describe('TriggerConfigPanel telemetry', () => {
  it('reports the opening, a tab switch, and one edit made in the form, on close', () => {
    const reporter = createMockGraphTelemetry();
    const { unmount } = renderPanel(reporter);

    expect(reporter.reportStepConfigured).toHaveBeenCalledWith({
      target: 'trigger',
      type: 'scheduled',
      origin: 'edit',
      initialTab: 'form',
    });

    fireEvent.change(screen.getByTestId('workflowTriggerConfigPanelEvery'), {
      target: { value: '1' },
    });
    fireEvent.change(screen.getByTestId('workflowTriggerConfigPanelEvery'), {
      target: { value: '15' },
    });
    fireEvent.change(screen.getByTestId('workflowTriggerConfigPanelEvery'), {
      target: { value: '15m' },
    });
    fireEvent.click(screen.getByTestId('workflowTriggerConfigPanelView-yaml'));
    expect(reporter.reportPanelTabChanged).toHaveBeenCalledWith({
      target: 'trigger',
      tab: 'yaml',
      fromTab: 'form',
    });
    expect(reporter.reportStepEdited).not.toHaveBeenCalled();
    unmount();

    expect(reporter.reportStepEdited).toHaveBeenCalledTimes(1);
    expect(reporter.reportStepEdited).toHaveBeenCalledWith({
      target: 'trigger',
      type: 'scheduled',
      editedIn: 'form',
      firstEditedIn: 'form',
      lastEditedIn: 'form',
      tabSwitches: 1,
      fieldsEdited: 1,
      optionalFieldsAdded: 0,
    });
  });

  it('reports no edit for a panel that was only looked at', () => {
    const reporter = createMockGraphTelemetry();
    const { unmount } = renderPanel(reporter);
    unmount();

    expect(reporter.reportStepEdited).not.toHaveBeenCalled();
  });
});
