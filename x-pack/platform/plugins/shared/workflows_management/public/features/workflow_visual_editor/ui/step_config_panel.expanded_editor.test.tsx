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
import type { ConnectorContractUnion } from '@kbn/workflows';
import { z } from '@kbn/zod/v4';
import { emptyWorkflowContextRegistry } from './empty_workflow_context_registry.mock';
import { StepConfigPanel } from './step_config_panel';
import { createMockStore } from '../../../entities/workflows/store/__mocks__/store.mock';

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
      // `body` is a JSON field; `index` takes one string or a list of strings, so a list that holds
      // anything else is not tags and is edited as JSON.
      body: z.record(z.string(), z.unknown()).optional(),
      index: z.union([z.string(), z.array(z.string())]).optional(),
    }),
    outputSchema: z.unknown(),
    summary: 'Sample',
    description: null,
  } as unknown as ConnectorContractUnion,
];

const FRAGMENT =
  'name: sample\ntype: sample\nwith:\n  body:\n    a: 1\n  index:\n    - 1\n    - 2\n';

const renderPanel = (initialFragment = FRAGMENT, overrides: { onClose?: () => void } = {}) => {
  const onFragmentChange = jest.fn();
  render(
    <Provider store={createMockStore()}>
      <I18nProvider>
        <StepConfigPanel
          registry={emptyWorkflowContextRegistry}
          mode="edit"
          stepType="sample"
          initialFragment={initialFragment}
          connectors={connectors}
          onClose={overrides.onClose ?? jest.fn()}
          onRevert={jest.fn()}
          onFragmentChange={onFragmentChange}
        />
      </I18nProvider>
    </Provider>
  );
  return {
    written: (): Record<string, unknown> =>
      parseDocument(onFragmentChange.mock.calls.at(-1)?.[0] ?? '').toJS(),
  };
};

const expandField = (key: string) => {
  const row = screen
    .getByTestId(`workflowStepConfigField-with.${key}`)
    .closest('.workflowStepConfigFieldRow');
  expect(row).not.toBeNull();
  fireEvent.click(within(row as HTMLElement).getByTestId('workflowStepConfigDataReferenceExpand'));
  return screen.getByTestId('workflowFieldEditorSubFlyoutTextarea') as HTMLTextAreaElement;
};

describe('StepConfigPanel expanded editor', () => {
  describe('a JSON field', () => {
    it('keeps the text as typed while the value it stands for is written to the step', () => {
      const { written } = renderPanel();
      const editor = expandField('body');
      expect(editor).toHaveValue('{\n  "a": 1\n}');

      fireEvent.change(editor, { target: { value: '{"b":2}' } });

      expect(editor).toHaveValue('{"b":2}');
      expect(written()).toMatchObject({ with: { body: { b: 2 } } });
    });

    it('keeps a typed JSON string with its quotes', () => {
      const { written } = renderPanel();
      const editor = expandField('body');

      fireEvent.change(editor, { target: { value: '"x"' } });

      expect(editor).toHaveValue('"x"');
      expect(written()).toMatchObject({ with: { body: 'x' } });
    });

    it('takes a whole reference as the value, as a picked one is stored', () => {
      const { written } = renderPanel();
      const editor = expandField('body');

      fireEvent.change(editor, { target: { value: '${{ steps.a.output }}' } });

      expect(editor).toHaveValue('${{ steps.a.output }}');
      expect(written()).toMatchObject({ with: { body: '${{ steps.a.output }}' } });
      expect(screen.queryByTestId('workflowFieldEditorSubFlyoutError')).not.toBeInTheDocument();
    });

    it('keeps whitespace typed into an emptied editor', () => {
      const { written } = renderPanel();
      const editor = expandField('body');

      fireEvent.change(editor, { target: { value: '\n' } });

      expect(editor).toHaveValue('\n');
      expect((written().with as Record<string, unknown>).body).toBeUndefined();
    });

    it('shows the value the step has when it changes to something the draft does not say', () => {
      const { written } = renderPanel();
      const editor = expandField('body');
      fireEvent.change(editor, { target: { value: '{"b":2}' } });

      fireEvent.change(editor, { target: { value: '{"b":2' } });

      // Still the last valid value in the step, and the half-typed draft in the editor.
      expect(editor).toHaveValue('{"b":2');
      expect(written()).toMatchObject({ with: { body: { b: 2 } } });
    });
  });

  describe('the Data side of a list of strings', () => {
    const TAGS_FRAGMENT = 'name: sample\ntype: sample\nwith:\n  index:\n    - a\n    - b\n';
    const WHOLE_LIST = '${{ steps.build.output.case.tags }}';

    const expandFromData = () => {
      fireEvent.click(screen.getByTestId('workflowStepConfigField-with.index-source-data'));
      fireEvent.click(screen.getByTestId('workflowStepConfigField-with.index-expand'));
      return screen.getByTestId('workflowFieldEditorSubFlyoutTextarea') as HTMLTextAreaElement;
    };

    it('offers the expanded editor, so a reference the catalog does not list can be typed', () => {
      renderPanel(TAGS_FRAGMENT);
      fireEvent.click(screen.getByTestId('workflowStepConfigField-with.index-source-data'));

      expect(screen.getByTestId('workflowStepConfigField-with.index-expand')).toBeInTheDocument();
    });

    it('writes a whole reference typed there as the whole list, not as one entry of it', () => {
      const { written } = renderPanel(TAGS_FRAGMENT);
      const editor = expandFromData();

      fireEvent.change(editor, { target: { value: WHOLE_LIST } });

      expect(editor).toHaveValue(WHOLE_LIST);
      expect((written().with as Record<string, unknown>).index).toBe(WHOLE_LIST);
    });

    it('does not show the entries kept while the switch sits on Data', () => {
      renderPanel(TAGS_FRAGMENT);

      expect(expandFromData()).toHaveValue('');
    });

    it('keeps the last valid value while the text is not a whole reference', () => {
      const { written } = renderPanel(TAGS_FRAGMENT);
      const editor = expandFromData();

      fireEvent.change(editor, { target: { value: 'not a reference' } });

      expect((written().with as Record<string, unknown>).index).toEqual(['a', 'b']);
    });

    it('clears the field when the editor is emptied', () => {
      const { written } = renderPanel(TAGS_FRAGMENT);
      const editor = expandFromData();
      fireEvent.change(editor, { target: { value: WHOLE_LIST } });

      fireEvent.change(editor, { target: { value: '' } });

      expect((written().with as Record<string, unknown>).index).toBeUndefined();
    });
  });

  describe('a list that is not made of strings', () => {
    it('opens as JSON, not as the list joined into one string', () => {
      renderPanel();

      expect(expandField('index')).toHaveValue('[\n  1,\n  2\n]');
    });

    it('writes the edit back as a list, not as a string', () => {
      const { written } = renderPanel();
      const editor = expandField('index');

      fireEvent.change(editor, { target: { value: '[1, 2, 3]' } });

      expect(editor).toHaveValue('[1, 2, 3]');
      expect(written()).toMatchObject({ with: { index: [1, 2, 3] } });
    });
  });
  describe('a draft the step cannot take', () => {
    const typeHalfWrittenJson = () => {
      const view = renderPanel();
      const editor = expandField('body');
      fireEvent.change(editor, { target: { value: '{"b":' } });
      return { ...view, editor };
    };

    it('says so next to the editor and keeps the last valid value in the step', () => {
      const { written } = typeHalfWrittenJson();

      expect(screen.getByTestId('workflowFieldEditorSubFlyoutError')).toHaveTextContent(
        'Must be valid JSON'
      );
      expect(written()).toMatchObject({ with: { body: { a: 1 } } });
    });

    it('asks before Back discards it, and Keep editing leaves the draft in the editor', () => {
      const { editor } = typeHalfWrittenJson();

      fireEvent.click(screen.getByTestId('workflowFieldEditorSubFlyoutBack'));
      expect(screen.getByTestId('workflowStepConfigPanelDiscardModal')).toBeInTheDocument();

      fireEvent.click(screen.getByText('Keep editing'));
      expect(screen.queryByTestId('workflowStepConfigPanelDiscardModal')).not.toBeInTheDocument();
      expect(editor).toHaveValue('{"b":');
    });

    it('goes back to the form, keeping the last valid value, once Back is confirmed', () => {
      const { written } = typeHalfWrittenJson();

      fireEvent.click(screen.getByTestId('workflowFieldEditorSubFlyoutBack'));
      fireEvent.click(screen.getByText('Discard'));

      expect(screen.queryByTestId('workflowFieldEditorSubFlyout')).not.toBeInTheDocument();
      expect(written()).toMatchObject({ with: { body: { a: 1 } } });
    });

    it('asks before the step is closed too', () => {
      const onClose = jest.fn();
      const view = renderPanel(FRAGMENT, { onClose });
      fireEvent.change(expandField('body'), { target: { value: '{"b":' } });

      fireEvent.click(screen.getByTestId('workflowFieldEditorSubFlyoutClose'));

      expect(screen.getByTestId('workflowStepConfigPanelDiscardModal')).toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
      expect(view.written()).toMatchObject({ with: { body: { a: 1 } } });
    });

    it('lets Back through once the draft is valid again', () => {
      const { editor } = typeHalfWrittenJson();

      fireEvent.change(editor, { target: { value: '{"b":2}' } });
      expect(screen.queryByTestId('workflowFieldEditorSubFlyoutError')).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('workflowFieldEditorSubFlyoutBack'));

      expect(screen.queryByTestId('workflowStepConfigPanelDiscardModal')).not.toBeInTheDocument();
      expect(screen.queryByTestId('workflowFieldEditorSubFlyout')).not.toBeInTheDocument();
    });
  });
});
