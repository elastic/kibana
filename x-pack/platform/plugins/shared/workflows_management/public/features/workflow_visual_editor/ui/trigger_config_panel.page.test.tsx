/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { parseDocument } from 'yaml';
import { I18nProvider } from '@kbn/i18n-react';
import { TriggerConfigPanel } from './trigger_config_panel';
import { triggerSchemas } from '../../../trigger_schemas';

jest.mock('@kbn/code-editor', () => ({
  CodeEditor: () => null,
}));
jest.mock('@kbn/monaco', () => ({ YAML_LANG_ID: 'yaml' }));
// The form itself is covered where it lives; here it shows what the panel hands it.
jest.mock('@kbn/workflows-ui', () => ({
  workflowsEditorChromeOverrides: {},
  ensureWorkflowGraphEuiIcons: jest.fn(),
  resolveNodeChipStyle: () => ({ background: 'bg', border: 'border', iconColor: 'icon' }),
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

const FRAGMENT = [
  'type: page',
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

const renderPanel = (initialFragment = FRAGMENT, onExpandedChange = jest.fn()) => {
  const onFragmentChange = jest.fn();
  render(
    <I18nProvider>
      <TriggerConfigPanel
        mode="edit"
        triggerType="page"
        triggerLabel="Page"
        initialFragment={initialFragment}
        onFragmentChange={onFragmentChange}
        onClose={jest.fn()}
        onRevert={jest.fn()}
        onExpandedChange={onExpandedChange}
      />
    </I18nProvider>
  );
  return {
    onExpandedChange,
    written: (): Record<string, unknown> =>
      parseDocument(onFragmentChange.mock.calls.at(-1)?.[0] ?? '').toJS(),
  };
};

describe('TriggerConfigPanel page trigger', () => {
  describe('with pages enabled', () => {
    beforeEach(() => {
      jest.spyOn(triggerSchemas, 'getTriggerSchemaOptions').mockReturnValue({
        includePageTrigger: true,
      });
    });
    afterEach(() => jest.restoreAllMocks());

    it('shows the title, the description and the form instead of "No configuration needed"', () => {
      renderPanel();

      expect(screen.getByTestId('workflowTriggerConfigPageTitle')).toHaveValue('Report an issue');
      expect(screen.getByTestId('workflowTriggerConfigPageDescription')).toHaveValue(
        'Tell us what broke'
      );
      expect(screen.getByTestId('workflowTriggerConfigPageForm-summary')).toHaveTextContent(
        '1 question'
      );
      expect(screen.queryByTestId('workflowTriggerConfigPanelAlertInfo')).not.toBeInTheDocument();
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
      renderPanel('type: page\ntitle: ""\n');

      expect(screen.getByText('A page needs a title.')).toBeInTheDocument();
    });

    it('opens the form editor, widens the panel, and shows the page heading and notice in the preview', () => {
      const { onExpandedChange } = renderPanel();

      fireEvent.click(screen.getByTestId('workflowTriggerConfigPageForm-edit'));

      expect(onExpandedChange).toHaveBeenLastCalledWith(true);
      expect(screen.getByTestId('workflowFormEditorPageTitle')).toHaveTextContent(
        'Report an issue'
      );
      expect(screen.getByTestId('workflowFormEditorPageDescription')).toHaveTextContent(
        'Tell us what broke'
      );
      expect(screen.getByTestId('workflowFormEditorPageNotice')).toHaveTextContent(
        'A user of this Elastic deployment made this form, not Elastic.'
      );
    });

    it('writes inputs and ui when a question is added, and keeps the title', () => {
      const { written } = renderPanel();
      fireEvent.click(screen.getByTestId('workflowTriggerConfigPageForm-edit'));

      fireEvent.click(screen.getByTestId('workflowFormQuestion-add'));

      const result = written() as {
        title: string;
        inputs: { properties: Record<string, unknown> };
      };
      expect(result.title).toBe('Report an issue');
      expect(Object.keys(result.inputs.properties)).toEqual(['summary', 'question_1']);
    });

    it('goes back to the fields, and the panel is narrow again', () => {
      const { onExpandedChange } = renderPanel();
      fireEvent.click(screen.getByTestId('workflowTriggerConfigPageForm-edit'));

      fireEvent.click(screen.getByTestId('workflowFormEditorSubFlyoutBack'));

      expect(onExpandedChange).toHaveBeenLastCalledWith(false);
      expect(screen.getByTestId('workflowTriggerConfigPageTitle')).toBeInTheDocument();
    });
  });

  it('keeps the previous panel when pages are not enabled', () => {
    renderPanel();

    expect(screen.queryByTestId('workflowTriggerConfigPanelPage')).not.toBeInTheDocument();
  });
});
