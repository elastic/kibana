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
jest.mock('@kbn/workflows-ui', () =>
  jest.requireActual('../test_utils/mock_workflows_ui').createWorkflowsUiModuleMock()
);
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

const renderPanel = (
  initialFragment = FRAGMENT,
  readOnly = false,
  stepType = 'waitForInput',
  workflowYaml?: string
) => {
  const onFragmentChange = jest.fn();
  render(
    <Provider store={createMockStore()}>
      <I18nProvider>
        <StepConfigPanel
          registry={emptyWorkflowContextRegistry}
          mode="edit"
          stepType={stepType}
          initialFragment={initialFragment}
          connectors={[]}
          onClose={jest.fn()}
          onRevert={jest.fn()}
          onFragmentChange={onFragmentChange}
          readOnly={readOnly}
          workflowYaml={workflowYaml}
        />
      </I18nProvider>
    </Provider>
  );
  return {
    written: (): Record<string, unknown> =>
      parseDocument(onFragmentChange.mock.calls.at(-1)?.[0] ?? '').toJS(),
  };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const UNSUPPORTED_SCHEMA =
  'name: ask\ntype: waitForInput\nwith:\n  schema:\n    type: object\n    properties:\n      a:\n        type: string\n        minLength: 2\n';

// A response is read downstream as `steps.<name>.output.response.<answer>`.
const WORKFLOW_YAML = [
  'name: wf',
  'steps:',
  '  - name: ask',
  '    type: waitForInput',
  '  - name: echo',
  '    type: console',
  '    with:',
  '      message: "{{ steps.ask.output.response.note }}"',
  '',
].join('\n');

const openPreview = () => fireEvent.click(screen.getByTestId('workflowFormPreviewButton'));

describe('StepConfigPanel questions and preview (waitForInput)', () => {
  describe('the questions field', () => {
    it('shows the questions as cards, with no summary, tag or collapse of their own', () => {
      renderPanel();

      expect(screen.getAllByTestId(/^workflowFormQuestion-label-/)).toHaveLength(2);
      expect(screen.getAllByTestId(/^workflowFormQuestion-answerBadge-/)[0]).toHaveTextContent(
        'Long text'
      );
      expect(screen.getByTestId('workflowFormQuestion-add')).toBeInTheDocument();
      expect(screen.queryByTestId('workflowStepConfigField-with.schema-summary')).toBeNull();
      expect(screen.queryByTestId('workflowStepConfigField-with.schema-chips')).toBeNull();
      expect(screen.queryByTestId('workflowStepConfigField-with.schema-toggle')).toBeNull();
      expect(screen.queryByText('FORM')).not.toBeInTheDocument();
      expect(screen.queryByTestId('workflowStepConfigField-with.ui')).not.toBeInTheDocument();
    });

    it('starts every question closed', () => {
      renderPanel(
        'name: ask\ntype: waitForInput\nwith:\n  schema:\n    type: object\n    properties:\n      a:\n        type: string\n        title: A\n      b:\n        type: string\n        title: B\n'
      );

      const rows = screen.getAllByTestId(/^workflowFormQuestion-row-/);
      expect(within(rows[0]).getAllByRole('button')[0]).toHaveAttribute('aria-expanded', 'false');
      expect(within(rows[1]).getAllByRole('button')[0]).toHaveAttribute('aria-expanded', 'false');
    });

    it('shows an empty state with the way to add the first question', () => {
      renderPanel('name: ask\ntype: waitForInput\nwith:\n  message: hi\n');

      expect(screen.queryAllByTestId(/^workflowFormQuestion-label-/)).toHaveLength(0);
      expect(screen.getByTestId('workflowFormQuestion-add')).toBeInTheDocument();
    });

    it('writes both the schema and the ui when a question is added, and keeps the hints it does not own', () => {
      const { written } = renderPanel();

      fireEvent.click(screen.getByTestId('workflowFormQuestion-add'));

      const { with: step } = written();
      if (!isRecord(step) || !isRecord(step.schema) || !isRecord(step.schema.properties)) {
        throw new Error('expected the step to hold a schema');
      }
      expect(Object.keys(step.schema.properties)).toEqual(['note', 'urgent', 'question_1']);
      expect(step.schema.required).toEqual(['note']);
      expect(step.ui).toEqual({
        note: { 'ui:widget': 'textarea', 'ui:help': 'Be brief' },
        'ui:submitButtonOptions': { submitText: 'Send' },
      });
    });

    describe('when a later step reads an answer as steps.<name>.output.response.<answer>', () => {
      it('asks before deleting the question, and names the step', () => {
        renderPanel(FRAGMENT, false, 'waitForInput', WORKFLOW_YAML);

        fireEvent.click(screen.getAllByTestId(/^workflowFormQuestion-remove-/)[0]);

        expect(screen.getByRole('alertdialog')).toHaveTextContent('echo');
      });

      it('deletes a question no step reads without asking', () => {
        const { written } = renderPanel(FRAGMENT, false, 'waitForInput', WORKFLOW_YAML);

        fireEvent.click(screen.getAllByTestId(/^workflowFormQuestion-remove-/)[1]);

        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
        const schema = (written().with as Record<string, unknown>).schema as {
          properties: Record<string, unknown>;
        };
        expect(Object.keys(schema.properties)).toEqual(['note']);
      });
    });

    it('removes the schema and the ui when the last question goes', () => {
      const { written } = renderPanel(
        'name: ask\ntype: waitForInput\nwith:\n  schema:\n    type: object\n    properties:\n      a:\n        type: string\n'
      );

      fireEvent.click(screen.getByTestId(/^workflowFormQuestion-remove-/));

      expect((written().with as Record<string, unknown>)?.schema).toBeUndefined();
    });

    it('opens a schema the question editor cannot take as JSON', () => {
      renderPanel(UNSUPPORTED_SCHEMA);

      expect(screen.queryByTestId('workflowStepConfigField-with.schema-toggle')).toBeNull();
      expect(screen.getByTestId('workflowStepConfigField-with.schema-jsonHint')).toHaveTextContent(
        "This form uses options the editor doesn't support yet."
      );
      fireEvent.click(screen.getByTestId('workflowStepConfigField-with.schema-editJson'));

      expect(screen.getByTestId('workflowFieldEditorSubFlyout')).toBeInTheDocument();
    });

    it('goes back to the step form from a field opened there', () => {
      renderPanel();
      const messageRow = screen
        .getByTestId('workflowStepConfigField-with.message')
        .closest('.workflowStepConfigFieldRow') as HTMLElement;
      fireEvent.click(within(messageRow).getByTestId('workflowStepConfigDataReferenceExpand'));

      expect(screen.getByTestId('workflowFieldEditorSubFlyoutBack')).toHaveTextContent('Back');
      fireEvent.click(screen.getByTestId('workflowFieldEditorSubFlyoutBack'));

      expect(screen.queryByTestId('workflowFieldEditorSubFlyout')).not.toBeInTheDocument();
    });
  });

  describe('the preview', () => {
    it('is closed until the Preview button is pressed, and the button toggles it', () => {
      renderPanel();
      expect(screen.queryByTestId('workflowFormPreviewPanel')).not.toBeInTheDocument();

      openPreview();
      expect(screen.getByTestId('workflowFormPreviewPanel')).toBeInTheDocument();

      openPreview();
      expect(screen.queryByTestId('workflowFormPreviewPanel')).not.toBeInTheDocument();
    });

    it('turns the button into "Close preview" while the preview is open, and back', () => {
      renderPanel();
      const button = screen.getByTestId('workflowFormPreviewButton');
      expect(button).toHaveTextContent('Preview');
      expect(button.querySelector('[data-euiicon-type="eye"]')).not.toBeNull();

      openPreview();

      expect(button).toHaveTextContent('Close preview');
      expect(button.querySelector('[data-euiicon-type="cross"]')).not.toBeNull();

      openPreview();

      expect(button).toHaveTextContent('Preview');
    });

    it('sits in the footer, after the Reset button, as a primary (filled) button', () => {
      renderPanel();
      const preview = screen.getByTestId('workflowFormPreviewButton');
      const reset = screen.getByTestId('workflowStepConfigPanelResetNode');

      expect(preview.className).toMatch(/fill/i);
      expect(reset.compareDocumentPosition(preview)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(screen.getByTestId('workflowStepConfigPanelClose').parentElement).not.toContainElement(
        preview
      );
    });

    it('closes with its close button or Escape, leaving the step panel open', () => {
      renderPanel();
      openPreview();
      fireEvent.click(screen.getByTestId('workflowFormPreviewClose'));
      expect(screen.queryByTestId('workflowFormPreviewPanel')).not.toBeInTheDocument();

      openPreview();
      fireEvent.keyDown(screen.getByTestId('workflowFormPreviewPanel'), { key: 'Escape' });
      expect(screen.queryByTestId('workflowFormPreviewPanel')).not.toBeInTheDocument();
      expect(screen.getByTestId('workflowStepConfigPanel')).toBeInTheDocument();
    });

    it('shows the message with its references as chips, and the form as it will be drawn', () => {
      renderPanel();
      openPreview();

      expect(screen.getByTestId('workflowFormPreviewMessage')).toHaveTextContent(
        'Add context for host'
      );
      expect(screen.getByTestId('workflowFormPreviewMessageReference')).toHaveTextContent('host');
      expect(screen.getByTestId('workflowFormPreviewMessageHint')).toBeInTheDocument();
      expect(screen.getByTestId('workflowFormPreviewSubtitle')).toHaveTextContent(
        "What the person sees. Answers aren't sent from the preview."
      );
      expect(screen.queryByTestId('workflowFormPreviewOnly')).not.toBeInTheDocument();
      const preview = JSON.parse(screen.getByTestId('workflowFormPreviewStub').textContent ?? '');
      expect(Object.keys(preview.schema.properties)).toEqual(['note', 'urgent']);
      expect(preview.ui.note).toEqual({ 'ui:widget': 'textarea', 'ui:help': 'Be brief' });
    });

    it('has no way to edit the message from it', () => {
      renderPanel();
      openPreview();

      const message = screen.getByTestId('workflowFormPreviewMessage');
      expect(within(message).queryByRole('button')).not.toBeInTheDocument();
      expect(within(message).queryByRole('textbox')).not.toBeInTheDocument();
    });

    it('follows a question added in the form', () => {
      renderPanel();
      openPreview();

      fireEvent.click(screen.getByTestId('workflowFormQuestion-add'));

      const preview = JSON.parse(screen.getByTestId('workflowFormPreviewStub').textContent ?? '');
      expect(Object.keys(preview.schema.properties)).toEqual(['note', 'urgent', 'question_1']);
    });

    it('opens from the YAML tab as well', () => {
      renderPanel();
      fireEvent.click(screen.getByRole('tab', { name: 'YAML' }));

      openPreview();

      expect(screen.getByTestId('workflowFormPreviewPanel')).toBeInTheDocument();
    });

    it('is not offered by a step that asks no questions', () => {
      renderPanel('name: log\ntype: console\nwith:\n  message: hi\n', false, 'console');

      expect(screen.queryByTestId('workflowFormPreviewButton')).not.toBeInTheDocument();
    });

    it.each([
      [
        'notes',
        `${FRAGMENT}  channels:\n    email:\n      connector-id: mail\n      to:\n        - a@example.com\n`,
        true,
      ],
      ['has no note', FRAGMENT, false],
    ])(
      '%s the simpler form of Slack and email links depending on the channel',
      (_, fragment, shown) => {
        renderPanel(fragment);
        openPreview();

        if (shown) {
          expect(screen.getByTestId('workflowFormPreviewNote')).toHaveTextContent(
            'Slack and email links show a simpler form for now.'
          );
        } else {
          expect(screen.queryByTestId('workflowFormPreviewNote')).not.toBeInTheDocument();
        }
      }
    );

    it('shows no message block when the step has none', () => {
      renderPanel(
        'name: ask\ntype: waitForInput\nwith:\n  schema:\n    type: object\n    properties:\n      a:\n        type: string\n'
      );
      openPreview();

      expect(screen.queryByTestId('workflowFormPreviewMessage')).not.toBeInTheDocument();
    });
  });

  describe('when the workflow cannot be edited', () => {
    it('shows every question open, without a way to change them', () => {
      renderPanel(FRAGMENT, true);

      expect(screen.getAllByTestId(/^workflowFormQuestion-label-/)).toHaveLength(2);
      expect(screen.queryByTestId('workflowFormQuestion-add')).not.toBeInTheDocument();
      expect(screen.queryByTestId(/^workflowFormQuestion-remove-/)).not.toBeInTheDocument();
    });

    it('still opens the preview', () => {
      renderPanel(FRAGMENT, true);

      openPreview();

      expect(screen.getByTestId('workflowFormPreviewPanel')).toBeInTheDocument();
    });

    it('opens a schema the question editor cannot take as JSON that cannot be typed in', () => {
      mockCodeEditorState.mountedOptions.length = 0;
      renderPanel(UNSUPPORTED_SCHEMA, true);

      expect(screen.getByTestId('workflowStepConfigField-with.schema-editJson')).toHaveTextContent(
        'View as JSON'
      );
      fireEvent.click(screen.getByTestId('workflowStepConfigField-with.schema-editJson'));

      expect(screen.getByTestId('workflowFieldEditorSubFlyout')).toBeInTheDocument();
      expect(screen.queryByTestId('workflowDataReferenceCatalogTree')).not.toBeInTheDocument();
      expect(mockCodeEditorState.mountedOptions.at(-1)).toMatchObject({ readOnly: true });
    });
  });
});
