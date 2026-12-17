/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEuiTheme } from '@elastic/eui';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import React from 'react';
import { I18nProvider } from '@kbn/i18n-react';
import { CodeField } from './code_field';
import type { DataReferenceCatalog } from '../lib/build_data_reference_catalog';
import type { StepFormField } from '../lib/step_form_schema';
import { mockCodeEditorState, resetMockCodeEditor } from '../test_utils/mock_code_editor';

jest.mock('@kbn/workflows-ui', () =>
  jest.requireActual('../test_utils/mock_workflows_ui').createWorkflowsUiModuleMock()
);

jest.mock('@kbn/code-editor', () =>
  jest.requireActual('../test_utils/mock_code_editor').createCodeEditorModuleMock()
);

// The ES|QL editor validates with the workflow's callbacks; grammar needs none.
jest.mock('../../../hooks/use_kibana', () => ({ useKibana: () => ({ services: {} }) }));
jest.mock(
  '../../../widgets/workflow_yaml_editor/lib/esql_validation/use_workflow_esql_callbacks',
  () => ({ useWorkflowEsqlCallbacks: () => ({}) })
);

// The real picker pulls in the step icons; its insert callback is all these tests need.
jest.mock('./data_reference_picker', () => ({
  DataReferencePicker: ({
    isOpen,
    onInsert,
    input,
  }: {
    isOpen: boolean;
    onInsert: (token: string) => void;
    input: React.ReactElement;
  }) => (
    <div>
      {input}
      {isOpen ? (
        <button type="button" data-test-subj="mockInsert" onClick={() => onInsert('{{ event.a }}')}>
          {'insert'}
        </button>
      ) : null}
    </div>
  ),
}));

const catalog: DataReferenceCatalog = { groups: [] };
const TEST_ID = 'code';

const fieldOf = (language: StepFormField['language']): StepFormField => ({
  key: 'body',
  path: ['with', 'body'],
  label: 'Body',
  required: false,
  kind: 'code',
  language,
});

const setup = ({
  language,
  value,
  withExpand = true,
  fixedOnly = false,
}: {
  language: StepFormField['language'];
  value: unknown;
  withExpand?: boolean;
  fixedOnly?: boolean;
}) => {
  const onChange = jest.fn();
  const onExpand = jest.fn();
  const onDraftErrorChange = jest.fn();
  const view = (current: unknown) => (
    <I18nProvider>
      <CodeField
        field={fieldOf(language)}
        value={current}
        catalog={catalog}
        onChange={onChange}
        testSubj={TEST_ID}
        isInvalid={false}
        onBlur={jest.fn()}
        onDraftErrorChange={onDraftErrorChange}
        onExpand={withExpand ? onExpand : undefined}
        fixedOnly={fixedOnly}
      />
    </I18nProvider>
  );
  const { rerender } = render(view(value));
  return {
    onChange,
    onExpand,
    onDraftErrorChange,
    rerender: (next: unknown) => rerender(view(next)),
  };
};

describe('CodeField', () => {
  describe('ES|QL validation', () => {
    const settle = async () => {
      await act(async () => {
        jest.advanceTimersByTime(1000);
        for (let i = 0; i < 50; i++) await Promise.resolve();
      });
    };
    const lastMarkers = () => mockCodeEditorState.markers.at(-1)?.markers ?? [];

    beforeEach(() => {
      jest.useFakeTimers();
      resetMockCodeEditor();
    });
    afterEach(() => jest.useRealTimers());

    it('marks a query that does not parse, and clears the marker once it is fixed', async () => {
      const { rerender } = setup({ language: 'esql', value: 'FROM logs-* | WHERE' });
      await settle();

      expect(lastMarkers().length).toBeGreaterThan(0);
      expect(lastMarkers()[0]).toMatchObject({ severity: 8, startLineNumber: 1 });
      expect(lastMarkers()[0].message).not.toBe('');

      rerender('FROM logs-* | LIMIT 1');
      await settle();

      expect(lastMarkers()).toEqual([]);
    });

    it('waits for a pause in typing before it validates', async () => {
      setup({ language: 'esql', value: 'FROM logs-* | WHERE' });
      await act(async () => {
        jest.advanceTimersByTime(50);
      });

      expect(mockCodeEditorState.markers).toEqual([]);
    });

    it('leaves the markers of other languages to their own editors', async () => {
      setup({ language: 'json-liquid', value: '{ "a": ' });
      await settle();

      expect(mockCodeEditorState.markers).toEqual([]);
    });
  });

  it('leaves room beside the inline editor text for the Insert data control in the corner', () => {
    const { result } = renderHook(() => useEuiTheme());
    setup({ language: 'esql', value: 'FROM logs' });

    expect(getComputedStyle(screen.getByTestId(TEST_ID)).paddingRight).toBe(
      result.current.euiTheme.size.xxl
    );
  });

  describe('a value that collapsing would change', () => {
    const multiline = 'first line\nsecond line';

    it('shows the collapsed text and opens the expanded editor on click, not an inline editor', () => {
      const { onChange, onExpand } = setup({ language: 'plaintext', value: multiline });

      const field = screen.getByTestId(TEST_ID);
      expect(field).toHaveTextContent('first line second line');
      fireEvent.click(field);

      expect(onExpand).toHaveBeenCalledTimes(1);
      expect(field).toHaveAttribute('data-mode', 'read');
      expect(onChange).not.toHaveBeenCalled();
    });

    it('opens the expanded editor from the keyboard too', () => {
      const { onExpand } = setup({ language: 'plaintext', value: multiline });
      fireEvent.keyDown(screen.getByTestId(TEST_ID), { key: 'Enter' });
      expect(onExpand).toHaveBeenCalledTimes(1);
    });

    it('does not open on focus, which would reopen it each time the expanded editor closes', () => {
      const { onExpand } = setup({ language: 'plaintext', value: multiline });
      fireEvent.focusIn(screen.getByTestId(TEST_ID));
      expect(onExpand).not.toHaveBeenCalled();
    });

    it('keeps a JSON text that is not JSON out of the inline editor', () => {
      const { onExpand } = setup({ language: 'json', value: 'a  b' });
      fireEvent.click(screen.getByTestId(TEST_ID));
      expect(onExpand).toHaveBeenCalledTimes(1);
    });

    it('appends a picked reference to the original text, not to its collapsed copy', () => {
      const { onChange } = setup({ language: 'plaintext', value: multiline });

      fireEvent.click(screen.getByTestId('workflowStepConfigDataReference'));
      fireEvent.click(screen.getByTestId('mockInsert'));

      expect(onChange).toHaveBeenCalledTimes(1);
      const [written] = onChange.mock.calls[0];
      expect(written.startsWith('first line\nsecond line')).toBe(true);
      expect(written).toContain('event.a');
    });

    it('is read-only, and opens the expanded editor, in a fixed-only field', () => {
      const { onChange, onExpand } = setup({
        language: 'plaintext',
        value: multiline,
        fixedOnly: true,
      });
      const input = screen.getByTestId(TEST_ID);
      expect(input).toHaveAttribute('readonly');
      fireEvent.click(input);
      expect(onExpand).toHaveBeenCalledTimes(1);
      expect(onChange).not.toHaveBeenCalled();
    });

    it('stays editable inline when there is no expanded editor to send the edit to', () => {
      setup({ language: 'plaintext', value: multiline, withExpand: false });
      expect(screen.getByTestId(TEST_ID)).toHaveAttribute('data-mode', 'read');
      fireEvent.focusIn(screen.getByTestId(TEST_ID));
      expect(screen.getByTestId(TEST_ID)).toBeInTheDocument();
      expect(document.querySelector('[data-mode="edit"]')).toBeInTheDocument();
    });
  });

  describe('a value that collapsing leaves as it is', () => {
    it('edits inline', () => {
      const { onExpand } = setup({ language: 'plaintext', value: 'one line' });
      fireEvent.focusIn(screen.getByTestId(TEST_ID));
      expect(document.querySelector('[data-mode="edit"]')).toBeInTheDocument();
      expect(onExpand).not.toHaveBeenCalled();
    });

    it('edits a JSON object inline: whitespace between tokens is not part of its value', () => {
      const { onExpand } = setup({ language: 'json', value: { a: 1, b: [1, 2] } });
      fireEvent.focusIn(screen.getByTestId(TEST_ID));
      expect(document.querySelector('[data-mode="edit"]')).toBeInTheDocument();
      expect(onExpand).not.toHaveBeenCalled();
    });
  });

  describe('the draft of an inline JSON field', () => {
    const typeInEditor = (text: string) => {
      const editor = document.querySelector('[data-mode="edit"] textarea') as HTMLTextAreaElement;
      fireEvent.change(editor, { target: { value: text, selectionStart: text.length } });
    };

    it('keeps what was typed when the parent echoes the valid value back re-formatted', () => {
      const { onChange, rerender } = setup({ language: 'json', value: { a: 1 } });
      fireEvent.focusIn(screen.getByTestId(TEST_ID));

      typeInEditor('{"a":2}');
      expect(onChange).toHaveBeenLastCalledWith({ a: 2 });

      // The fragment round-trip hands the parsed value back, which is shown as `{ "a": 2 }`.
      act(() => rerender({ a: 2 }));

      const editor = document.querySelector('[data-mode="edit"] textarea') as HTMLTextAreaElement;
      expect(editor.value).toBe('{"a":2}');
    });

    it('shows a value that changed from outside', () => {
      const { rerender } = setup({ language: 'json', value: { a: 1 } });
      act(() => rerender({ b: 3 }));
      expect(screen.getByTestId(TEST_ID)).toHaveTextContent('{"b":3}');
    });
  });
  describe('a JSON value with runs of spaces inside a string', () => {
    const value = { text: 'foo  bar' };

    it('shows the JSON on one line with the string as it is', () => {
      setup({ language: 'json', value, withExpand: false });
      expect(screen.getByTestId(TEST_ID)).toHaveTextContent('{"text":"foo  bar"}', {
        normalizeWhitespace: false,
      });
    });

    it('writes the string back as it is when another part of the value is edited', () => {
      const { onChange } = setup({ language: 'json', value, withExpand: false });
      fireEvent.focusIn(screen.getByTestId(TEST_ID));
      const editor = document.querySelector('[data-mode="edit"] textarea') as HTMLTextAreaElement;

      fireEvent.change(editor, {
        target: { value: '{"text":"foo  bar","n":1}', selectionStart: 24 },
      });

      expect(onChange).toHaveBeenLastCalledWith({ text: 'foo  bar', n: 1 });
    });
  });

  describe('a value typed with a run of spaces', () => {
    const edit = (text: string) => {
      const editor = document.querySelector('[data-mode="edit"] textarea') as HTMLTextAreaElement;
      fireEvent.change(editor, { target: { value: text, selectionStart: text.length } });
    };

    it('stays editable anywhere in the text while the editor is open, as the parent echoes it back', () => {
      const { onChange, rerender } = setup({ language: 'plaintext', value: 'a' });
      fireEvent.focusIn(screen.getByTestId(TEST_ID));

      edit('a ');
      act(() => rerender('a '));
      edit('a  ');
      expect(onChange).toHaveBeenLastCalledWith('a  ');
      act(() => rerender('a  '));

      const editor = document.querySelector('[data-mode="edit"] textarea') as HTMLTextAreaElement;
      expect(editor.value).toBe('a  ');

      // An edit before the end, which a preview would have to drop.
      edit('xa  ');
      expect(onChange).toHaveBeenLastCalledWith('xa  ');
    });

    it('is shown collapsed, and opens the expanded editor, when it comes from outside', () => {
      const { onExpand, rerender } = setup({ language: 'plaintext', value: 'a' });
      act(() => rerender('a  b'));
      expect(screen.getByTestId(TEST_ID)).toHaveTextContent('a b');
      fireEvent.click(screen.getByTestId(TEST_ID));
      expect(onExpand).toHaveBeenCalledTimes(1);
    });
  });

  describe('a reference picked into a preview', () => {
    it('leaves it a preview, so the next edit still goes to the expanded editor', () => {
      const { onChange, onExpand, rerender } = setup({
        language: 'plaintext',
        value: 'first line\nsecond line',
      });

      fireEvent.click(screen.getByTestId('workflowStepConfigDataReference'));
      fireEvent.click(screen.getByTestId('mockInsert'));
      const [written] = onChange.mock.calls[0];
      act(() => rerender(written));

      const field = screen.getByTestId(TEST_ID);
      expect(field).toHaveAttribute('data-mode', 'read');
      fireEvent.click(field);
      expect(onExpand).toHaveBeenCalledTimes(1);
    });
  });

  describe('a value that comes back to what the field last wrote, from outside', () => {
    const edit = (text: string) => {
      const editor = document.querySelector('[data-mode="edit"] textarea') as HTMLTextAreaElement;
      fireEvent.change(editor, { target: { value: text, selectionStart: text.length } });
    };

    it('is shown as it is, not as the newer text the field still held', () => {
      const { rerender } = setup({ language: 'plaintext', value: 'ab' });
      fireEvent.focusIn(screen.getByTestId(TEST_ID));
      edit('abc');
      act(() => rerender('abc'));

      // Edited in the expanded editor, then undone there.
      act(() => rerender('abcd'));
      act(() => rerender('abc'));

      const editor = document.querySelector('[data-mode="edit"] textarea') as HTMLTextAreaElement;
      expect(editor.value).toBe('abc');
    });
  });

  describe('a whole reference typed into a JSON field', () => {
    const typeInEditor = (text: string) => {
      const editor = document.querySelector('[data-mode="edit"] textarea') as HTMLTextAreaElement;
      fireEvent.change(editor, { target: { value: text, selectionStart: text.length } });
    };

    it('is the value, as it is when it is picked, not a JSON error', () => {
      const { onChange, onDraftErrorChange } = setup({ language: 'json', value: undefined });
      fireEvent.focusIn(screen.getByTestId(TEST_ID));

      typeInEditor('${{ event.a }}');

      expect(onChange).toHaveBeenLastCalledWith('${{ event.a }}');
      expect(onDraftErrorChange).not.toHaveBeenCalledWith(expect.any(String));
    });

    it('is still an error when something follows it, which is not one value', () => {
      const { onChange, onDraftErrorChange } = setup({ language: 'json', value: undefined });
      fireEvent.focusIn(screen.getByTestId(TEST_ID));

      typeInEditor('${{ event.a }}x');

      expect(onChange).not.toHaveBeenCalled();
      expect(onDraftErrorChange).toHaveBeenCalledWith('Must be valid JSON');
    });
  });

  describe('the insert button on a preview', () => {
    it('opens the picker without mounting the inline editor', () => {
      setup({ language: 'plaintext', value: 'first line\nsecond line' });

      fireEvent.click(screen.getByTestId('workflowStepConfigDataReference'));

      expect(screen.getByTestId('mockInsert')).toBeInTheDocument();
      expect(document.querySelector('[data-mode="edit"]')).not.toBeInTheDocument();
    });
  });

  describe('a reference picked into a JSON field', () => {
    it('is written as a JSON string, so the field still parses', () => {
      const { onChange } = setup({ language: 'json', value: undefined });

      fireEvent.click(screen.getByTestId('workflowStepConfigDataReference'));
      fireEvent.click(screen.getByTestId('mockInsert'));

      expect(onChange).toHaveBeenLastCalledWith('${{ event.a }}');
    });
  });

  describe('the inline editors', () => {
    it('leave a drop to the field, which inserts it once', () => {
      setup({ language: 'esql', value: 'FROM logs' });
      expect(mockCodeEditorState.mountedOptions.at(-1)?.dropIntoEditor).toEqual({ enabled: false });
    });

    it('set their text in the 14px of the other controls of the form', () => {
      setup({ language: 'esql', value: 'FROM logs' });
      expect(mockCodeEditorState.mountedOptions.at(-1)?.fontSize).toBe(14);
    });
  });
});
