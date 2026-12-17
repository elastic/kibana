/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { act, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { parseWorkflowForGraph, WorkflowPreview } from './workflow_preview';
import { WorkflowsUiServicesProvider } from '../../context';
import { createMockWorkflowsUiServices } from '../../context/__mocks__/mocks';

jest.mock('../../components', () => ({
  ...jest.requireActual('../../components'),
  preloadWorkflowGraphCanvas: jest.fn(() => Promise.resolve()),
  ReactFlowProvider: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  TypeIcon: () => <span data-test-subj="mockTypeIcon" />,
  WorkflowDetailBottomBar: ({
    editorView,
    onEditorViewChange,
    showViewToggle,
  }: {
    editorView: 'graph' | 'yaml';
    onEditorViewChange: (next: 'graph' | 'yaml') => void;
    showViewToggle?: boolean;
  }) => (
    <div data-test-subj="mockBottomBar" data-view={editorView}>
      {showViewToggle ? (
        <button
          type="button"
          data-test-subj="mockToggleView"
          onClick={() => onEditorViewChange(editorView === 'graph' ? 'yaml' : 'graph')}
        />
      ) : null}
    </div>
  ),
  WorkflowVisualEditorFlyout: ({
    target,
    onOpenInYaml,
  }: {
    target: { yamlSnippet?: string; triggerLabel?: string };
    onOpenInYaml?: () => void;
  }) => (
    <div data-test-subj="mockStepFlyout">
      <span data-test-subj="mockStepFlyoutTriggerLabel">{target.triggerLabel}</span>
      {target.yamlSnippet}
      <button type="button" data-test-subj="mockOpenInYaml" onClick={onOpenInYaml} />
    </div>
  ),
  WorkflowGraphCanvasWithoutProvider: ({
    onStepSelect,
    transformed,
  }: {
    transformed: { nodeRefs: Record<string, { kind: string }> };
    onStepSelect: (stepId: string) => void;
  }) => {
    const findNodeId = (kind: string) =>
      Object.entries(transformed.nodeRefs).find(([, ref]) => ref.kind === kind)?.[0];
    const stepNodeId = findNodeId('step');
    const triggerNodeId = findNodeId('trigger');
    return (
      <>
        <button
          type="button"
          data-test-subj="mockGraphCanvas"
          onClick={() => stepNodeId && onStepSelect(stepNodeId)}
        />
        <button
          type="button"
          data-test-subj="mockGraphCanvasTrigger"
          onClick={() => triggerNodeId && onStepSelect(triggerNodeId)}
        />
      </>
    );
  },
}));

// Stub the Monaco-backed preview so the test does not depend on the editor.
jest.mock('./template_yaml_preview', () => ({
  WorkflowYamlPreview: ({ yaml, 'data-test-subj': dataTestSubj }: any) => (
    <pre data-test-subj={dataTestSubj}>{yaml}</pre>
  ),
}));

const VALID_YAML = `name: Test
triggers:
  - type: manual
steps:
  - name: say_hello
    type: console
    with:
      message: hello
`;

describe('parseWorkflowForGraph', () => {
  it('returns the workflow and its graph for valid workflow YAML', () => {
    const result = parseWorkflowForGraph(VALID_YAML);

    expect(result?.workflow.name).toBe('Test');
    expect(Object.values(result?.transformed.nodeRefs ?? {})).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: 'step', stepName: 'say_hello' })])
    );
  });

  it('returns undefined for invalid YAML', () => {
    expect(parseWorkflowForGraph('steps: [\n  - name: x')).toBeUndefined();
  });

  it('returns undefined when steps or triggers are not arrays', () => {
    expect(parseWorkflowForGraph('steps:\n  say_hello:\n    type: console\n')).toBeUndefined();
    expect(parseWorkflowForGraph('triggers:\n  type: manual\n')).toBeUndefined();
  });

  it('returns undefined for a scalar document', () => {
    expect(parseWorkflowForGraph('just a string')).toBeUndefined();
  });
});

const renderPreview = (ui: React.ReactElement) =>
  render(
    <WorkflowsUiServicesProvider services={createMockWorkflowsUiServices()}>
      {ui}
    </WorkflowsUiServicesProvider>
  );

describe('WorkflowPreview', () => {
  describe('ready gate', () => {
    it('shows a loader until the step and trigger registries are ready', async () => {
      const services = createMockWorkflowsUiServices();
      let resolveReady: () => void = () => {};
      jest.mocked(services.workflowsExtensions.isReady).mockReturnValue(
        new Promise<void>((resolve) => {
          resolveReady = resolve;
        })
      );

      render(
        <WorkflowsUiServicesProvider services={services}>
          <WorkflowPreview yaml={VALID_YAML} />
        </WorkflowsUiServicesProvider>
      );

      // The loader is delayed, so fast registries never flash it.
      expect(screen.queryByTestId('workflowPreview-loading')).not.toBeInTheDocument();
      expect(await screen.findByTestId('workflowPreview-loading')).toBeInTheDocument();
      expect(screen.queryByTestId('mockGraphCanvas')).not.toBeInTheDocument();

      await act(async () => resolveReady());

      expect(screen.queryByTestId('workflowPreview-loading')).not.toBeInTheDocument();
      expect(screen.getByTestId('mockGraphCanvas')).toBeInTheDocument();
    });

    it('shows the graph when the registries fail to load', async () => {
      const services = createMockWorkflowsUiServices();
      jest
        .mocked(services.workflowsExtensions.isReady)
        .mockReturnValue(Promise.reject(new Error('load failed')));

      render(
        <WorkflowsUiServicesProvider services={services}>
          <WorkflowPreview yaml={VALID_YAML} />
        </WorkflowsUiServicesProvider>
      );

      expect(await screen.findByTestId('mockGraphCanvas')).toBeInTheDocument();
    });
  });

  it('shows the graph view by default for valid workflow YAML', async () => {
    renderPreview(<WorkflowPreview yaml={VALID_YAML} />);

    expect(await screen.findByTestId('mockGraphCanvas')).toBeInTheDocument();
    expect(screen.queryByTestId('workflowPreview-yaml')).not.toBeInTheDocument();
    expect(await screen.findByTestId('mockToggleView')).toBeInTheDocument();
  });

  it('switches to the YAML view with the bottom bar toggle and reports it', async () => {
    const onViewChange = jest.fn();
    renderPreview(<WorkflowPreview yaml={VALID_YAML} onViewChange={onViewChange} />);

    fireEvent.click(await screen.findByTestId('mockToggleView'));

    expect(await screen.findByTestId('workflowPreview-yaml')).toHaveTextContent('say_hello');
    expect(screen.queryByTestId('mockGraphCanvas')).not.toBeInTheDocument();
    expect(onViewChange).toHaveBeenCalledWith('yaml');
  });

  it('falls back to the YAML view and hides the toggle when the YAML is invalid', async () => {
    renderPreview(<WorkflowPreview yaml={'steps: [\n  - name: x'} />);

    expect(await screen.findByTestId('workflowPreview-yaml')).toBeInTheDocument();
    expect(screen.queryByTestId('mockGraphCanvas')).not.toBeInTheDocument();
    expect(screen.queryByTestId('mockToggleView')).not.toBeInTheDocument();
  });

  it('falls back to the YAML view when the YAML cannot be graphed', async () => {
    renderPreview(<WorkflowPreview yaml={'steps:\n  not: a list\n'} />);

    expect(await screen.findByTestId('workflowPreview-yaml')).toBeInTheDocument();
    expect(screen.queryByTestId('mockGraphCanvas')).not.toBeInTheDocument();
  });

  it('prefixes the test subjects with the given data-test-subj', async () => {
    renderPreview(<WorkflowPreview yaml={VALID_YAML} data-test-subj="myPreview" />);
    fireEvent.click(await screen.findByTestId('mockGraphCanvas'));

    expect(screen.getByTestId('myPreview')).toBeInTheDocument();
    expect(screen.getByTestId('myPreview-stepFlyout')).toBeInTheDocument();
  });

  it('opens the step details when a graph node is selected', async () => {
    renderPreview(<WorkflowPreview yaml={VALID_YAML} />);

    fireEvent.click(await screen.findByTestId('mockGraphCanvas'));

    expect(screen.getByTestId('workflowPreview-stepFlyout')).toBeInTheDocument();
    expect(screen.getByTestId('mockStepFlyout')).toHaveTextContent('name: say_hello');
  });

  it('titles the trigger details with the graph node label', async () => {
    renderPreview(<WorkflowPreview yaml={VALID_YAML} />);

    fireEvent.click(await screen.findByTestId('mockGraphCanvasTrigger'));

    expect(screen.getByTestId('mockStepFlyoutTriggerLabel')).toHaveTextContent('Manual');
    expect(screen.getByTestId('mockStepFlyout')).toHaveTextContent('type: manual');
  });

  it('closes the step details with Escape', async () => {
    renderPreview(<WorkflowPreview yaml={VALID_YAML} />);
    fireEvent.click(await screen.findByTestId('mockGraphCanvas'));

    fireEvent.keyDown(screen.getByTestId('workflowPreview-stepFlyout'), { key: 'Escape' });

    expect(screen.queryByTestId('workflowPreview-stepFlyout')).not.toBeInTheDocument();
  });

  it('switches to the YAML view from the step details and reports it', async () => {
    const onViewChange = jest.fn();
    renderPreview(<WorkflowPreview yaml={VALID_YAML} onViewChange={onViewChange} />);
    fireEvent.click(await screen.findByTestId('mockGraphCanvas'));

    fireEvent.click(screen.getByTestId('mockOpenInYaml'));

    expect(await screen.findByTestId('workflowPreview-yaml')).toBeInTheDocument();
    expect(screen.queryByTestId('workflowPreview-stepFlyout')).not.toBeInTheDocument();
    expect(onViewChange).toHaveBeenCalledWith('yaml');
  });
});
