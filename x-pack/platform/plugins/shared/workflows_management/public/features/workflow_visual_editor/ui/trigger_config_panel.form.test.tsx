/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { Provider } from 'react-redux-v7';
import { parseDocument } from 'yaml';
import { I18nProvider } from '@kbn/i18n-react';
import { TriggerConfigPanel } from './trigger_config_panel';
import { createMockStore } from '../../../entities/workflows/store/__mocks__/store.mock';
import { triggerSchemas } from '../../../trigger_schemas';

jest.mock('@kbn/code-editor', () => ({
  CodeEditor: () => null,
}));
jest.mock('@kbn/monaco', () => ({ YAML_LANG_ID: 'yaml' }));
jest.mock('@kbn/workflows-ui', () =>
  jest.requireActual('../test_utils/mock_workflows_ui').createWorkflowsUiModuleMock()
);
jest.mock('../../../shared/ui/step_icons/step_icon', () => ({
  StepIcon: () => null,
}));

const FRAGMENT = [
  'type: form',
  'id: default',
  'title: Report an issue',
  'description: Tell us what broke',
  'inputs:',
  '  type: object',
  '  properties:',
  '    summary:',
  '      type: string',
  '      title: Summary',
  '',
].join('\n');

const renderPanel = (initialFragment = FRAGMENT) => {
  const onFragmentChange = jest.fn();
  render(
    <Provider store={createMockStore()}>
      <I18nProvider>
        <TriggerConfigPanel
          mode="edit"
          triggerType="form"
          triggerLabel="Form"
          initialFragment={initialFragment}
          onFragmentChange={onFragmentChange}
          onClose={jest.fn()}
          onRevert={jest.fn()}
        />
      </I18nProvider>
    </Provider>
  );
  return {
    written: (): Record<string, unknown> =>
      parseDocument(onFragmentChange.mock.calls.at(-1)?.[0] ?? '').toJS(),
  };
};

describe('TriggerConfigPanel form trigger', () => {
  describe('with forms enabled', () => {
    beforeEach(() => {
      jest.spyOn(triggerSchemas, 'getTriggerSchemaOptions').mockReturnValue({
        includeFormTrigger: true,
      });
    });
    afterEach(() => jest.restoreAllMocks());

    it('shows the title, the description and the form instead of "No configuration needed"', () => {
      renderPanel();

      expect(screen.getByTestId('workflowTriggerConfigPageTitle')).toHaveValue('Report an issue');
      expect(screen.getByTestId('workflowTriggerConfigPageDescription')).toHaveValue(
        'Tell us what broke'
      );
      expect(screen.getAllByTestId(/^workflowFormQuestion-label-/)).toHaveLength(1);
      expect(screen.queryByTestId('workflowTriggerConfigPanelAlertInfo')).not.toBeInTheDocument();
    });

    it('marks the panel as technical preview, after the close button in focus order', () => {
      renderPanel();

      expect(screen.getByTestId('workflowFormsTechnicalPreviewBadge')).toHaveAccessibleName(
        'Technical preview'
      );
      // The panel focuses its first tabbable element on open: that stays the close button.
      const order = screen
        .getAllByTestId(/^workflow(TriggerConfigPanelClose|FormsTechnicalPreviewBadge)$/)
        .map((element) => element.getAttribute('data-test-subj'));
      expect(order).toEqual([
        'workflowTriggerConfigPanelClose',
        'workflowFormsTechnicalPreviewBadge',
      ]);
    });

    it('writes the title and the description as they are typed, and drops an emptied description', () => {
      const { written } = renderPanel();

      fireEvent.change(screen.getByTestId('workflowTriggerConfigPageTitle'), {
        target: { value: 'Report a problem' },
      });
      expect(written()).toMatchObject({
        title: 'Report a problem',
        description: 'Tell us what broke',
      });

      fireEvent.change(screen.getByTestId('workflowTriggerConfigPageDescription'), {
        target: { value: '' },
      });
      expect(written().description).toBeUndefined();
    });

    it('flags a title left empty', () => {
      renderPanel('type: form\ntitle: ""\n');

      expect(screen.getByText('A form needs a title.')).toBeInTheDocument();
    });

    it('opens the preview beside the fields, with the form heading and notice', () => {
      renderPanel();
      expect(screen.queryByTestId('workflowFormPreviewPanel')).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId('workflowFormPreviewButton'));

      expect(screen.getByTestId('workflowFormPreviewTitle')).toHaveTextContent('Report an issue');
      expect(screen.getByTestId('workflowFormPreviewDescription')).toHaveTextContent(
        'Tell us what broke'
      );
      expect(screen.getByTestId('workflowFormPreviewNotice')).toHaveTextContent(
        'A user of this Elastic deployment made this form, not Elastic.'
      );
      expect(screen.getByTestId('workflowTriggerConfigPageTitle')).toBeInTheDocument();
    });

    it('keeps the preview in step with the title as it is typed', () => {
      renderPanel();
      fireEvent.click(screen.getByTestId('workflowFormPreviewButton'));

      fireEvent.change(screen.getByTestId('workflowTriggerConfigPageTitle'), {
        target: { value: 'Report a problem' },
      });

      expect(screen.getByTestId('workflowFormPreviewTitle')).toHaveTextContent('Report a problem');
    });

    it('closes the preview from its button, its close button and Escape, leaving the panel open', () => {
      renderPanel();
      const button = screen.getByTestId('workflowFormPreviewButton');

      fireEvent.click(button);
      fireEvent.click(button);
      expect(screen.queryByTestId('workflowFormPreviewPanel')).not.toBeInTheDocument();

      fireEvent.click(button);
      fireEvent.click(screen.getByTestId('workflowFormPreviewClose'));
      expect(screen.queryByTestId('workflowFormPreviewPanel')).not.toBeInTheDocument();

      fireEvent.click(button);
      fireEvent.keyDown(screen.getByTestId('workflowFormPreviewPanel'), { key: 'Escape' });
      expect(screen.queryByTestId('workflowFormPreviewPanel')).not.toBeInTheDocument();
      expect(screen.getByTestId('workflowTriggerConfigPageTitle')).toBeInTheDocument();
    });

    it('edits the questions in place, and writes inputs and ui without losing the title', () => {
      const { written } = renderPanel();

      fireEvent.click(screen.getByTestId('workflowFormQuestion-add'));

      const result = written() as {
        title: string;
        inputs: { properties: Record<string, unknown> };
      };
      expect(result.title).toBe('Report an issue');
      expect(Object.keys(result.inputs.properties)).toEqual(['summary', 'question_1']);
    });
  });

  it('keeps the previous panel when forms are not enabled', () => {
    renderPanel();

    expect(screen.queryByTestId('workflowTriggerConfigPanelPage')).not.toBeInTheDocument();
    expect(screen.queryByTestId('workflowFormsTechnicalPreviewBadge')).not.toBeInTheDocument();
  });
});
