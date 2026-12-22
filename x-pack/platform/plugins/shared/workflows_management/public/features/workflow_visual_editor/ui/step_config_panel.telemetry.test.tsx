/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import React from 'react';
import { Provider } from 'react-redux-v7';
import { I18nProvider } from '@kbn/i18n-react';
import type { ConnectorContractUnion } from '@kbn/workflows';
import { z } from '@kbn/zod/v4';
import { emptyWorkflowContextRegistry } from './empty_workflow_context_registry.mock';
import { StepConfigPanel } from './step_config_panel';
import { createMockStore } from '../../../entities/workflows/store/__mocks__/store.mock';
import type { GraphTelemetry } from '../model/graph_telemetry';
import { GraphTelemetryProvider } from '../model/graph_telemetry';
import { createMockGraphTelemetry } from '../model/graph_telemetry.mock';

jest.mock('@kbn/code-editor', () =>
  jest.requireActual('../test_utils/mock_code_editor').createCodeEditorModuleMock()
);
jest.mock('@kbn/monaco', () => ({
  XJSON_LANG_ID: 'xjson',
  YAML_LANG_ID: 'yaml',
  ESQL_LANG_ID: 'esql',
}));
jest.mock('@kbn/workflows-ui', () =>
  jest.requireActual('../test_utils/mock_workflows_ui').createWorkflowsUiModuleMock()
);
jest.mock('../../../shared/ui/step_icons/step_icon', () => ({
  StepIcon: () => null,
}));
jest.mock('../model/use_step_output_samples', () => ({
  useStepOutputSamples: () => ({ byStep: {}, isFullRunInProgress: false }),
}));

const connectors = [
  {
    type: 'sample',
    hasConnectorId: false,
    paramsSchema: z.object({
      text: z.string(),
      note: z.string().optional(),
      limit: z.number().optional(),
    }),
    outputSchema: z.unknown(),
    summary: 'Sample',
    description: null,
  } as unknown as ConnectorContractUnion,
];

const FRAGMENT = 'name: secret-name\ntype: sample\nwith:\n  text: hello\n';

const fieldRow = (key: string): HTMLElement => {
  const row = screen
    .getByTestId(`workflowStepConfigField-with.${key}`)
    .closest<HTMLElement>('.workflowStepConfigFieldRow');
  if (!row) throw new Error(`No field row for ${key}`);
  return row;
};

const renderPanel = (
  reporter: GraphTelemetry,
  mode: 'edit' | 'insert' = 'edit',
  initialFragment = FRAGMENT
) =>
  render(
    <Provider store={createMockStore()}>
      <I18nProvider>
        <GraphTelemetryProvider value={reporter}>
          <StepConfigPanel
            registry={emptyWorkflowContextRegistry}
            mode={mode}
            stepType="sample"
            initialFragment={initialFragment}
            connectors={connectors}
            onClose={jest.fn()}
            onRevert={jest.fn()}
            onFragmentChange={jest.fn()}
          />
        </GraphTelemetryProvider>
      </I18nProvider>
    </Provider>
  );

const typeInYaml = (value: string) =>
  fireEvent.change(screen.getByTestId('workflowStepConfigPanelYaml'), { target: { value } });

describe('StepConfigPanel telemetry', () => {
  let reporter: jest.Mocked<GraphTelemetry>;

  beforeEach(() => {
    reporter = createMockGraphTelemetry();
  });

  it('reports the panel opening with the step type and how it was opened', () => {
    renderPanel(reporter, 'insert');

    expect(reporter.reportStepConfigured).toHaveBeenCalledTimes(1);
    expect(reporter.reportStepConfigured).toHaveBeenCalledWith({
      target: 'step',
      type: 'sample',
      origin: 'insert',
      initialTab: 'form',
    });
  });

  it('reports a switch to the YAML tab and back, and no edit when nothing changed', () => {
    const { unmount } = renderPanel(reporter);

    fireEvent.click(screen.getByTestId('workflowStepConfigPanelView-yaml'));
    fireEvent.click(screen.getByTestId('workflowStepConfigPanelView-form'));
    unmount();

    expect(reporter.reportPanelTabChanged.mock.calls).toEqual([
      [{ target: 'step', tab: 'yaml', fromTab: 'form', hadValidationErrors: false }],
      [{ target: 'step', tab: 'form', fromTab: 'yaml', hadValidationErrors: false }],
    ]);
    expect(reporter.reportStepEdited).not.toHaveBeenCalled();
  });

  it('reports one edit made in the YAML tab, on close, however many keystrokes it took', () => {
    const { unmount } = renderPanel(reporter);
    fireEvent.click(screen.getByTestId('workflowStepConfigPanelView-yaml'));

    typeInYaml('name: secret-name\ntype: sample\nwith:\n  text: h\n');
    typeInYaml('name: secret-name\ntype: sample\nwith:\n  text: he\n');
    typeInYaml('name: secret-name\ntype: sample\nwith:\n  text: hel\n');
    expect(reporter.reportStepEdited).not.toHaveBeenCalled();
    unmount();

    expect(reporter.reportStepEdited).toHaveBeenCalledTimes(1);
    expect(reporter.reportStepEdited).toHaveBeenCalledWith({
      target: 'step',
      type: 'sample',
      editedIn: 'yaml',
      firstEditedIn: 'yaml',
      lastEditedIn: 'yaml',
      tabSwitches: 1,
      fieldsEdited: 1,
      optionalFieldsAdded: 0,
    });
  });

  it('reports a switch to YAML made while the step has validation errors', () => {
    renderPanel(reporter, 'edit', 'name: secret-name\ntype: sample\nwith: {}\n');

    fireEvent.click(screen.getByTestId('workflowStepConfigPanelView-yaml'));

    expect(reporter.reportPanelTabChanged).toHaveBeenCalledWith({
      target: 'step',
      tab: 'yaml',
      fromTab: 'form',
      hadValidationErrors: true,
    });
  });

  it('reports a session that starts in the form and ends in YAML, with the switches in between', () => {
    const { unmount } = renderPanel(reporter);
    fireEvent.click(screen.getByTestId('workflowStepConfigAddOptionalField'));
    fireEvent.click(screen.getByTestId('workflowStepConfigAddOptionalOption-with.note'));
    const text = screen.getByTestId('workflowStepConfigField-with.text');
    if (text.getAttribute('data-mode') === 'read') fireEvent.focusIn(text);
    fireEvent.change(screen.getByTestId('workflowStepConfigField-with.text'), {
      target: { value: 'hi' },
    });
    fireEvent.click(screen.getByTestId('workflowStepConfigPanelView-yaml'));
    typeInYaml('name: secret-name\ntype: sample\nwith:\n  text: hi\n  other: y\n');
    unmount();

    expect(reporter.reportStepEdited).toHaveBeenCalledTimes(1);
    expect(reporter.reportStepEdited).toHaveBeenCalledWith({
      target: 'step',
      type: 'sample',
      editedIn: 'both',
      firstEditedIn: 'form',
      lastEditedIn: 'yaml',
      tabSwitches: 1,
      fieldsEdited: 2,
      optionalFieldsAdded: 1,
    });
  });

  it('reports a field being opened in the expanded editor, with its kind', () => {
    renderPanel(reporter);

    fireEvent.click(within(fieldRow('text')).getByTestId('workflowStepConfigDataReferenceExpand'));

    expect(reporter.reportFieldEditorExpanded).toHaveBeenCalledTimes(1);
    expect(reporter.reportFieldEditorExpanded).toHaveBeenCalledWith({ fieldKind: 'text' });
  });

  it('reports each switch between Fixed and Data, and none when the same side is picked again', () => {
    renderPanel(reporter, 'edit', `${FRAGMENT}  limit: 3\n`);

    fireEvent.click(screen.getByTestId('workflowStepConfigField-with.limit-source-data'));
    fireEvent.click(screen.getByTestId('workflowStepConfigField-with.limit-source-data'));
    fireEvent.click(screen.getByTestId('workflowStepConfigField-with.limit-source-fixed'));

    expect(reporter.reportFieldSourceChanged.mock.calls).toEqual([
      [{ to: 'data', fieldKind: 'number' }],
      [{ to: 'fixed', fieldKind: 'number' }],
    ]);
  });

  it('reports a dropped data reference on the inline field, with only its path', () => {
    renderPanel(reporter);
    const target = within(fieldRow('text')).getByTestId(
      'workflowStepConfigDataReferenceDropTarget'
    );

    const drop = createEvent.drop(target);
    Object.defineProperty(drop, 'dataTransfer', {
      value: { getData: () => '{{ steps.first.output.status }}' },
    });
    fireEvent(target, drop);

    expect(reporter.reportDataReferenceInserted).toHaveBeenCalledWith({
      source: 'drag',
      surface: 'inline',
      path: 'steps.first.output.status',
    });
  });

  it('does not report a dropped text that is not a data reference', () => {
    renderPanel(reporter);
    const target = within(fieldRow('text')).getByTestId(
      'workflowStepConfigDataReferenceDropTarget'
    );

    const drop = createEvent.drop(target);
    Object.defineProperty(drop, 'dataTransfer', {
      value: { getData: () => 'text dragged in from another page' },
    });
    fireEvent(target, drop);

    expect(reporter.reportDataReferenceInserted).not.toHaveBeenCalled();
  });

  it('sends neither the step name nor anything typed', () => {
    const { unmount } = renderPanel(reporter);
    fireEvent.click(screen.getByTestId('workflowStepConfigPanelView-yaml'));
    typeInYaml('name: secret-name\ntype: sample\nwith:\n  text: typed-secret\n');
    unmount();

    const sent = JSON.stringify(
      Object.values(reporter).flatMap((report) => (report as jest.Mock).mock.calls)
    );
    expect(sent).not.toContain('secret-name');
    expect(sent).not.toContain('typed-secret');
  });

  it('reports nothing when it is not inside an editable graph editor', () => {
    const { unmount } = render(
      <Provider store={createMockStore()}>
        <I18nProvider>
          <StepConfigPanel
            registry={emptyWorkflowContextRegistry}
            mode="edit"
            stepType="sample"
            initialFragment={FRAGMENT}
            connectors={connectors}
            onClose={jest.fn()}
            onRevert={jest.fn()}
            onFragmentChange={jest.fn()}
          />
        </I18nProvider>
      </Provider>
    );
    fireEvent.click(screen.getByTestId('workflowStepConfigPanelView-yaml'));
    typeInYaml('name: secret-name\ntype: sample\nwith:\n  text: changed\n');
    unmount();

    Object.values(reporter).forEach((report) => expect(report).not.toHaveBeenCalled());
  });
});
