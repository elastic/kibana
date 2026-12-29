/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { CanvasConfigPanelShell } from './canvas_config_panel_shell';
import { FormPreviewPanel } from './form_preview_panel';
import { TestProvider } from '../../../shared/mocks/test_providers';

const mockReportWorkflowFormPreviewViewed = jest.fn();
jest.mock('../../../hooks/use_telemetry', () => ({
  useTelemetry: () => ({ reportWorkflowFormPreviewViewed: mockReportWorkflowFormPreviewViewed }),
}));

jest.mock('@kbn/workflows-ui', () => ({
  ...jest.requireActual('@kbn/workflows-ui'),
  ...jest.requireActual('../test_utils/mock_workflows_ui').createWorkflowsUiModuleMock(),
}));

const schema = { type: 'object', properties: { note: { type: 'string' } } };

const renderPanel = (onClose = jest.fn()) =>
  ({
    onClose,
    panel: (
      <FormPreviewPanel schema={schema} ui={undefined} location="trigger_panel" onClose={onClose} />
    ),
  }) as const;

describe('FormPreviewPanel', () => {
  beforeEach(() => mockReportWorkflowFormPreviewViewed.mockClear());

  it('reports one preview view per opening, with the panel that opened it', () => {
    const { rerender } = render(
      <FormPreviewPanel
        schema={schema}
        ui={undefined}
        location="wait_for_input_step"
        onClose={jest.fn()}
      />,
      { wrapper: TestProvider }
    );
    rerender(
      <FormPreviewPanel
        schema={{ type: 'object' }}
        ui={undefined}
        location="wait_for_input_step"
        onClose={jest.fn()}
      />
    );

    expect(mockReportWorkflowFormPreviewViewed).toHaveBeenCalledTimes(1);
    expect(mockReportWorkflowFormPreviewViewed).toHaveBeenCalledWith({
      workflowId: undefined,
      location: 'wait_for_input_step',
    });
  });

  describe('the questions it draws', () => {
    const preview = (inputs: unknown) =>
      render(
        <FormPreviewPanel
          schema={inputs}
          ui={undefined}
          location="trigger_panel"
          onClose={jest.fn()}
        />,
        {
          wrapper: TestProvider,
        }
      );

    it('draws a valid schema', () => {
      preview(schema);

      expect(screen.getByTestId('workflowFormPreviewStub')).toBeInTheDocument();
      expect(screen.queryByTestId('workflowFormPreviewInvalid')).not.toBeInTheDocument();
    });

    it('draws the message and a button when there are no questions yet', () => {
      preview(undefined);

      expect(screen.getByTestId('workflowFormPreviewStub')).toBeInTheDocument();
      expect(screen.queryByTestId('workflowFormPreviewInvalid')).not.toBeInTheDocument();
    });

    it('says so, and draws nothing, when a question is not a schema yet', () => {
      preview({ type: 'object', properties: { broken: null } });

      expect(screen.getByTestId('workflowFormPreviewInvalid')).toBeInTheDocument();
      expect(screen.queryByTestId('workflowFormPreviewStub')).not.toBeInTheDocument();
    });
  });

  describe('outside the canvas shell', () => {
    it('draws in place, with nothing docked to', () => {
      const { panel } = renderPanel();
      render(panel, { wrapper: TestProvider });

      expect(screen.getByTestId('workflowFormPreviewPanel')).toBeInTheDocument();
      expect(screen.queryByTestId('workflowCanvasAsidePanelHost')).not.toBeInTheDocument();
    });

    it('closes with its button or Escape', () => {
      const { panel, onClose } = renderPanel();
      render(panel, { wrapper: TestProvider });

      fireEvent.click(screen.getByTestId('workflowFormPreviewClose'));
      fireEvent.keyDown(screen.getByTestId('workflowFormPreviewPanel'), { key: 'Escape' });

      expect(onClose).toHaveBeenCalledTimes(2);
    });
  });

  describe('inside the canvas shell', () => {
    it('docks beside the panel, not in place', () => {
      const { panel } = renderPanel();
      render(
        <CanvasConfigPanelShell width={400} canvasWidth={1600} onWidthChange={jest.fn()}>
          {panel}
        </CanvasConfigPanelShell>,
        { wrapper: TestProvider }
      );

      expect(screen.getByTestId('workflowCanvasAsidePanelHost')).toContainElement(
        screen.getByTestId('workflowFormPreviewPanel')
      );
    });
  });
});
