/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEuiTheme } from '@elastic/eui';
import { createEvent, fireEvent, render, renderHook, screen } from '@testing-library/react';
import React from 'react';
import { I18nProvider } from '@kbn/i18n-react';
import { FieldEditorSubFlyout } from './field_editor_sub_flyout';
import type { DataReferenceCatalog, DataReferenceItem } from '../lib/build_data_reference_catalog';
import { GraphTelemetryProvider } from '../model/graph_telemetry';
import { createMockGraphTelemetry } from '../model/graph_telemetry.mock';
import { mockCodeEditorState } from '../test_utils/mock_code_editor';

jest.mock('@kbn/monaco', () => ({ XJSON_LANG_ID: 'xjson' }));

jest.mock('@kbn/workflows-ui', () =>
  jest.requireActual('../test_utils/mock_workflows_ui').createWorkflowsUiModuleMock()
);

jest.mock('./data_reference_catalog_tree', () => ({
  DataReferenceCatalogTree: ({ onInsert }: { onInsert: (token: string) => void }) => (
    <button
      type="button"
      data-test-subj="workflowDataReferenceCatalogTree"
      onClick={() => onInsert('{{ steps.a.output }}')}
    >
      {'insert'}
    </button>
  ),
}));

jest.mock('./reference_capable_field', () => ({
  ReferenceCapableField: ({
    children,
    onChange,
  }: {
    children: (bind: {
      teachingPlaceholder: string;
      appendControls: null;
      reportChange: (next: string, caret: number) => void;
      registerSelection: (bridge: unknown) => void;
    }) => React.ReactElement;
    value: string;
    onChange: (next: string) => void;
  }) =>
    children({
      teachingPlaceholder: 'Type @',
      appendControls: null,
      reportChange: (next) => onChange(next),
      registerSelection: () => undefined,
    }),
}));

jest.mock('@kbn/code-editor', () =>
  jest.requireActual('../test_utils/mock_code_editor').createCodeEditorModuleMock()
);

/** The shared editor mock's knobs (`dropColumn`: where a drop lands). */
const mockEditorProps = mockCodeEditorState;

const item = (overrides: Partial<DataReferenceItem>): DataReferenceItem => ({
  path: 'p',
  label: 'p',
  typeLabel: 'string',
  drillable: false,
  originLabel: 'test',
  ...overrides,
});

const catalog: DataReferenceCatalog = { groups: [] };
const listCatalog = {
  groups: [
    {
      id: 'context',
      label: 'Context',
      description: '',
      emptyMessage: '',
      items: [item({ path: 'consts.tags', typeLabel: 'array' })],
    },
  ],
} as unknown as DataReferenceCatalog;

const renderFlyout = (
  overrides: Partial<React.ComponentProps<typeof FieldEditorSubFlyout>> = {}
) => {
  const onChange = jest.fn();
  render(
    <I18nProvider>
      <FieldEditorSubFlyout
        fieldLabel="Message"
        value="hi"
        onChange={onChange}
        catalog={catalog}
        onBack={jest.fn()}
        onCloseStack={jest.fn()}
        {...overrides}
      />
    </I18nProvider>
  );
  return { onChange };
};

describe('FieldEditorSubFlyout', () => {
  beforeEach(() => {
    mockEditorProps.dropColumn = 1;
  });

  it('Back / Escape close only the child; ✕ closes the whole stack', () => {
    const onBack = jest.fn();
    const onCloseStack = jest.fn();

    renderFlyout({ onBack, onCloseStack });

    fireEvent.click(screen.getByTestId('workflowFieldEditorSubFlyoutBack'));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onCloseStack).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('workflowFieldEditorSubFlyoutClose'));
    expect(onCloseStack).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('leaves room beside the editor text for the Insert data control in the corner', () => {
    const { result } = renderHook(() => useEuiTheme());
    renderFlyout();

    const box = screen.getByTestId('workflowFieldEditorSubFlyoutTextarea').parentElement;
    expect(box).not.toBeNull();
    expect(getComputedStyle(box as HTMLElement).paddingRight).toBe(
      result.current.euiTheme.size.xxl
    );
  });

  it('teaches { and {{ for plain text, where a single { is not syntax', () => {
    renderFlyout({ value: 'hi' });

    expect(screen.getByTestId('workflowFieldEditorSubFlyoutValueDescription')).toHaveTextContent(
      'Drag a reference in, or type { / {{'
    );
  });

  it('loads the field value and accepts typing with live write-through', () => {
    const { onChange } = renderFlyout({
      fieldLabel: 'Connector',
      value: '{\n  "id": "x"\n}',
      language: 'json',
    });

    expect(screen.getByTestId('workflowFieldEditorSubFlyoutValueLabel')).toHaveTextContent('Value');
    // A single `{` is syntax in JSON, so only {{ opens the dropdown.
    expect(screen.getByTestId('workflowFieldEditorSubFlyoutValueDescription')).toHaveTextContent(
      'Drag a reference in, or type {{'
    );

    const editor = screen.getByTestId('workflowFieldEditorSubFlyoutTextarea');
    expect(editor).toHaveValue('{\n  "id": "x"\n}');
    expect(editor).toHaveAttribute('data-language', 'xjson');
    expect(screen.queryByTestId('workflowFieldEditorSubFlyoutFooter')).not.toBeInTheDocument();

    fireEvent.change(editor, { target: { value: '{"id":"y"}' } });
    expect(onChange).toHaveBeenCalledWith('{"id":"y"}');
  });

  it('keeps Cmd/Ctrl+Z and redo inside the editor instead of the canvas', () => {
    const outerKeyDown = jest.fn();
    const onChange = jest.fn();
    render(
      <I18nProvider>
        {/* Stands in for the canvas / YAML shortcuts that must not see undo and redo. */}
        <div role="presentation" onKeyDown={outerKeyDown}>
          <FieldEditorSubFlyout
            fieldLabel="Message"
            value="one"
            onChange={onChange}
            catalog={catalog}
            onBack={jest.fn()}
            onCloseStack={jest.fn()}
          />
        </div>
      </I18nProvider>
    );
    const editor = screen.getByTestId('workflowFieldEditorSubFlyoutTextarea');

    fireEvent.keyDown(editor, { key: 'z', metaKey: true });
    fireEvent.keyDown(editor, { key: 'z', metaKey: true, shiftKey: true });
    fireEvent.keyDown(editor, { key: 'y', ctrlKey: true });
    expect(outerKeyDown).not.toHaveBeenCalled();
    // The editor owns undo now: the flyout must not rewrite the value on its own.
    expect(onChange).not.toHaveBeenCalled();
    expect(editor).toHaveValue('one');

    // Other keys still reach the outside as before.
    fireEvent.keyDown(editor, { key: 'a' });
    expect(outerKeyDown).toHaveBeenCalledTimes(1);
  });

  it('inserts a tree pick at the caret as an editor edit', () => {
    const { onChange } = renderFlyout({ value: 'Hi ' });
    const editor = screen.getByTestId(
      'workflowFieldEditorSubFlyoutTextarea'
    ) as HTMLTextAreaElement;
    editor.setSelectionRange(3, 3);

    fireEvent.click(screen.getByTestId('workflowDataReferenceCatalogTree'));
    expect(onChange).toHaveBeenLastCalledWith('Hi {{ steps.a.output }}');
  });

  it('inserts a dropped reference exactly once, at the pointer position', () => {
    const { onChange } = renderFlyout({ value: 'Hello' });
    mockEditorProps.dropColumn = 3;

    const drop = createEvent.drop(screen.getByTestId('workflowFieldEditorSubFlyoutEditorPane'));
    Object.defineProperty(drop, 'dataTransfer', {
      value: { getData: () => '{{ steps.a.output }}' },
    });
    fireEvent(screen.getByTestId('workflowFieldEditorSubFlyoutEditorPane'), drop);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('He{{ steps.a.output }}llo');
  });

  it('reports a dropped reference as a drag in the expanded editor, with only its path', () => {
    const reporter = createMockGraphTelemetry();
    render(
      <I18nProvider>
        <GraphTelemetryProvider value={reporter}>
          <FieldEditorSubFlyout
            fieldLabel="Message"
            value="Hello"
            onChange={jest.fn()}
            catalog={catalog}
            onBack={jest.fn()}
            onCloseStack={jest.fn()}
          />
        </GraphTelemetryProvider>
      </I18nProvider>
    );

    const pane = screen.getByTestId('workflowFieldEditorSubFlyoutEditorPane');
    const drop = createEvent.drop(pane);
    Object.defineProperty(drop, 'dataTransfer', {
      value: { getData: () => '{{ steps.a.output.status }}' },
    });
    fireEvent(pane, drop);

    expect(reporter.reportDataReferenceInserted).toHaveBeenCalledTimes(1);
    expect(reporter.reportDataReferenceInserted).toHaveBeenCalledWith({
      source: 'drag',
      surface: 'expanded',
      path: 'steps.a.output.status',
    });
  });

  it('warns about a list inside a sentence in plain text and rewrites it as JSON text', () => {
    const { onChange } = renderFlyout({
      value: 'Tags {{ consts.tags }} done',
      catalog: listCatalog,
    });
    expect(screen.getByTestId('workflowFieldEditorSubFlyout-containerCallout')).toBeVisible();

    fireEvent.click(screen.getByTestId('workflowFieldEditorSubFlyout-insertAsJson'));
    expect(onChange).toHaveBeenLastCalledWith('Tags {{ consts.tags | json }} done');
  });

  it('dismisses the warning with "Keep as is" without changing the text', () => {
    const { onChange } = renderFlyout({
      value: 'Tags {{ consts.tags }} done',
      catalog: listCatalog,
    });
    fireEvent.click(screen.getByTestId('workflowFieldEditorSubFlyout-keepAsIs'));
    expect(
      screen.queryByTestId('workflowFieldEditorSubFlyout-containerCallout')
    ).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('edits JSON + Liquid as text and offers a list inside it as JSON text', () => {
    const { onChange } = renderFlyout({
      value: '{"tags": {{ consts.tags }}}',
      catalog: listCatalog,
      language: 'json-liquid',
    });
    expect(document.querySelector('[data-language="workflows-json-liquid"]')).not.toBeNull();
    expect(screen.getByTestId('workflowFieldEditorSubFlyout-containerCallout')).toBeVisible();

    fireEvent.click(screen.getByTestId('workflowFieldEditorSubFlyout-insertAsJson'));
    expect(onChange).toHaveBeenLastCalledWith('{"tags": {{ consts.tags | json }}}');
  });

  it('does not warn inside a JSON field', () => {
    renderFlyout({
      value: '{ "tags": "{{ consts.tags }}" }',
      catalog: listCatalog,
      language: 'json',
    });
    expect(
      screen.queryByTestId('workflowFieldEditorSubFlyout-containerCallout')
    ).not.toBeInTheDocument();
  });
});
