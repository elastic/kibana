/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen, within } from '@testing-library/react';
import React from 'react';
import { Provider } from 'react-redux-v7';
import { parseDocument } from 'yaml';
import { I18nProvider } from '@kbn/i18n-react';
import { emptyWorkflowContextRegistry } from './empty_workflow_context_registry.mock';
import { StepConfigPanel } from './step_config_panel';
import { createMockStore } from '../../../entities/workflows/store/__mocks__/store.mock';
import { mockCodeEditorState } from '../test_utils/mock_code_editor';

jest.mock('@kbn/code-editor', () =>
  jest.requireActual('../test_utils/mock_code_editor').createCodeEditorModuleMock()
);
jest.mock('@kbn/monaco', () => ({
  XJSON_LANG_ID: 'xjson',
  YAML_LANG_ID: 'yaml',
  ESQL_LANG_ID: 'esql',
}));
// The form itself is covered where it lives; here it shows what the panel hands it.
jest.mock('@kbn/workflows-ui', () => ({
  ...jest.requireActual('../test_utils/mock_workflows_ui').createWorkflowsUiModuleMock(),
  WorkflowForm: ({ schema, ui }: { schema: unknown; ui: unknown }) =>
    jest
      .requireActual('react')
      .createElement(
        'pre',
        { 'data-test-subj': 'workflowFormPreviewStub' },
        JSON.stringify({ schema, ui })
      ),
}));
jest.mock('../../../shared/ui/step_icons/step_icon', () => ({
  StepIcon: () => null,
}));
jest.mock('../model/use_step_output_samples', () => ({
  useStepOutputSamples: () => ({ byStep: {}, isFullRunInProgress: false }),
}));

const FRAGMENT = [
  'name: ask',
  'type: waitForInput',
  'with:',
  '  message: "Add context for {{ steps.a.output.host }}"',
  '  schema:',
  '    type: object',
  '    properties:',
  '      note:',
  '        type: string',
  '        title: Note',
  '      urgent:',
  '        type: boolean',
  '    required:',
  '      - note',
  '  ui:',
  '    note:',
  '      ui:widget: textarea',
  '      ui:help: Be brief',
  '    ui:submitButtonOptions:',
  '      submitText: Send',
  '',
].join('\n');

const renderPanel = (initialFragment = FRAGMENT, readOnly = false) => {
  const onFragmentChange = jest.fn();
  render(
    <Provider store={createMockStore()}>
      <I18nProvider>
        <StepConfigPanel
          registry={emptyWorkflowContextRegistry}
          mode="edit"
          stepType="waitForInput"
          initialFragment={initialFragment}
          connectors={[]}
          onClose={jest.fn()}
          onRevert={jest.fn()}
          onFragmentChange={onFragmentChange}
          readOnly={readOnly}
        />
      </I18nProvider>
    </Provider>
  );
  return {
    written: (): Record<string, unknown> =>
      parseDocument(onFragmentChange.mock.calls.at(-1)?.[0] ?? '').toJS(),
  };
};

const openEditor = () =>
  fireEvent.click(screen.getByTestId('workflowStepConfigField-with.schema-edit'));

describe('StepConfigPanel form editor (waitForInput)', () => {
  it('shows the questions as a count and a button, and keeps the layout hints out of the fields', () => {
    renderPanel();

    expect(screen.getByTestId('workflowStepConfigField-with.schema-summary')).toHaveTextContent(
      '2 questions'
    );
    expect(screen.getByTestId('workflowStepConfigField-with.schema-edit')).toHaveTextContent(
      'Edit form'
    );
    expect(screen.queryByTestId('workflowStepConfigField-with.ui')).not.toBeInTheDocument();
  });

  it('lists each question with its answer type and whether it is required', () => {
    renderPanel();

    const chips = screen.getByTestId('workflowStepConfigField-with.schema-chips');
    expect(chips).toHaveTextContent('Note · long text · required');
    expect(chips).toHaveTextContent('urgent · yes / no');
  });

  it('leaves the editor with Done, and for the YAML tab with the link under the questions', () => {
    renderPanel();
    openEditor();
    fireEvent.click(screen.getByTestId('workflowFormEditorSubFlyoutDone'));
    expect(screen.queryByTestId('workflowFormEditorSubFlyout')).not.toBeInTheDocument();

    openEditor();
    fireEvent.click(screen.getByTestId('workflowFormEditorEditAsYaml'));
    expect(screen.queryByTestId('workflowFormEditorSubFlyout')).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'YAML' })).toHaveAttribute('aria-selected', 'true');
  });

  it('opens the editor with the questions, the message and the form as it will be drawn', () => {
    renderPanel();
    openEditor();

    expect(screen.getAllByTestId(/^workflowFormQuestion-label-/)[0]).toBeInTheDocument();
    expect(screen.getByTestId('workflowFormEditorMessage')).toHaveTextContent(
      'Add context for host'
    );
    expect(screen.getByTestId('workflowFormEditorMessageReference')).toHaveTextContent('host');
    expect(screen.getByTestId('workflowFormEditorMessageHint')).toBeInTheDocument();
    expect(screen.getByTestId('workflowFormEditorPreviewOnly')).toHaveTextContent(
      'Nothing is sent from here'
    );
    const preview = JSON.parse(screen.getByTestId('workflowFormPreviewStub').textContent ?? '');
    expect(Object.keys(preview.schema.properties)).toEqual(['note', 'urgent']);
    expect(preview.ui.note).toEqual({ 'ui:widget': 'textarea', 'ui:help': 'Be brief' });
  });

  it('writes both the schema and the ui when a question is added, and keeps the hints it does not own', () => {
    const { written } = renderPanel();
    openEditor();

    fireEvent.click(screen.getByTestId('workflowFormQuestion-add'));

    const { with: step } = written() as { with: { schema: any; ui: any } };
    expect(Object.keys(step.schema.properties)).toEqual(['note', 'urgent', 'question_1']);
    expect(step.schema.required).toEqual(['note']);
    expect(step.ui).toEqual({
      note: { 'ui:widget': 'textarea', 'ui:help': 'Be brief' },
      'ui:submitButtonOptions': { submitText: 'Send' },
    });
  });

  it('removes the schema and the ui when the last question goes', () => {
    const { written } = renderPanel(
      'name: ask\ntype: waitForInput\nwith:\n  schema:\n    type: object\n    properties:\n      a:\n        type: string\n'
    );
    openEditor();

    fireEvent.click(screen.getByTestId(/^workflowFormQuestion-remove-/));

    expect((written().with as Record<string, unknown>)?.schema).toBeUndefined();
  });

  it('notes the simpler form of Slack and email links only when a channel is set', () => {
    renderPanel(
      `${FRAGMENT}  channels:\n    email:\n      connector-id: mail\n      to:\n        - a@example.com\n`
    );
    openEditor();

    expect(screen.getByTestId('workflowFormEditorPreviewNote')).toHaveTextContent(
      'Slack and email links show a simpler form for now.'
    );
  });

  it('has no such note without a channel', () => {
    renderPanel();
    openEditor();

    expect(screen.queryByTestId('workflowFormEditorPreviewNote')).not.toBeInTheDocument();
  });

  it('opens a schema the form editor cannot take as JSON', () => {
    renderPanel(
      'name: ask\ntype: waitForInput\nwith:\n  schema:\n    type: object\n    properties:\n      a:\n        type: string\n        minLength: 2\n'
    );

    expect(screen.getByTestId('workflowStepConfigField-with.schema-edit')).toHaveTextContent(
      'Edit as JSON'
    );
    openEditor();

    expect(screen.getByTestId('workflowFieldEditorSubFlyout')).toBeInTheDocument();
    expect(screen.queryByTestId('workflowFormEditorSubFlyout')).not.toBeInTheDocument();
  });

  describe('when the workflow cannot be edited', () => {
    it('opens the questions to look at, without a way to change them', () => {
      renderPanel(FRAGMENT, true);

      expect(screen.getByTestId('workflowStepConfigField-with.schema-edit')).toHaveTextContent(
        'View form'
      );
      openEditor();

      expect(screen.getByTestId('workflowFormEditorSubFlyout')).toBeInTheDocument();
      expect(screen.queryByTestId('workflowFormQuestion-add')).not.toBeInTheDocument();
      expect(screen.queryByTestId('workflowFormEditorSubFlyoutDone')).not.toBeInTheDocument();
      expect(screen.queryByTestId('workflowFormEditorYamlNote')).not.toBeInTheDocument();
      expect(screen.getByTestId('workflowFormEditorEditMessage')).toHaveTextContent('View message');
    });

    it('opens a schema the form editor cannot take as JSON that cannot be typed in', () => {
      mockCodeEditorState.mountedOptions.length = 0;
      renderPanel(
        'name: ask\ntype: waitForInput\nwith:\n  schema:\n    type: object\n    properties:\n      a:\n        type: string\n        minLength: 2\n',
        true
      );

      expect(screen.getByTestId('workflowStepConfigField-with.schema-edit')).toHaveTextContent(
        'View as JSON'
      );
      openEditor();

      expect(screen.getByTestId('workflowFieldEditorSubFlyout')).toBeInTheDocument();
      expect(screen.queryByTestId('workflowDataReferenceCatalogTree')).not.toBeInTheDocument();
      expect(mockCodeEditorState.mountedOptions.at(-1)).toMatchObject({ readOnly: true });
    });
  });

  describe('the message and the questions of a step', () => {
    it('goes from the questions to the message and back with one click each', () => {
      renderPanel();
      openEditor();

      fireEvent.click(screen.getByTestId('workflowFormEditorEditMessage'));
      expect(screen.getByTestId('workflowFieldEditorSubFlyoutTitle')).toHaveTextContent('Message');
      expect(screen.queryByTestId('workflowFormEditorSubFlyout')).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId('workflowFieldEditorSubFlyoutSibling'));
      expect(screen.getByTestId('workflowFormEditorSubFlyout')).toBeInTheDocument();
    });

    it('goes back to the questions from a message opened from them, and says so', () => {
      renderPanel();
      openEditor();
      fireEvent.click(screen.getByTestId('workflowFormEditorEditMessage'));

      expect(screen.getByTestId('workflowFieldEditorSubFlyoutBack')).toHaveTextContent(
        'Back to questions'
      );
      fireEvent.click(screen.getByTestId('workflowFieldEditorSubFlyoutBack'));

      expect(screen.getByTestId('workflowFormEditorSubFlyout')).toBeInTheDocument();
      // Back from the questions then goes to the step form, as ever.
      fireEvent.click(screen.getByTestId('workflowFormEditorSubFlyoutBack'));
      expect(screen.queryByTestId('workflowFormEditorSubFlyout')).not.toBeInTheDocument();
      expect(screen.queryByTestId('workflowFieldEditorSubFlyout')).not.toBeInTheDocument();
    });

    it('goes back to the step form from a message opened there', () => {
      renderPanel();
      const messageRow = screen
        .getByTestId('workflowStepConfigField-with.message')
        .closest('.workflowStepConfigFieldRow') as HTMLElement;
      fireEvent.click(within(messageRow).getByTestId('workflowStepConfigDataReferenceExpand'));

      expect(screen.getByTestId('workflowFieldEditorSubFlyoutBack')).toHaveTextContent('Back');
      fireEvent.click(screen.getByTestId('workflowFieldEditorSubFlyoutBack'));

      expect(screen.queryByTestId('workflowFieldEditorSubFlyout')).not.toBeInTheDocument();
      expect(screen.queryByTestId('workflowFormEditorSubFlyout')).not.toBeInTheDocument();
    });

    it('offers to write a message when there is none', () => {
      renderPanel(
        'name: ask\ntype: waitForInput\nwith:\n  schema:\n    type: object\n    properties:\n      a:\n        type: string\n'
      );
      openEditor();

      expect(screen.getByTestId('workflowFormEditorEditMessage')).toHaveTextContent('Add message');
      expect(screen.queryByTestId('workflowFormEditorMessage')).not.toBeInTheDocument();
    });
  });
});
