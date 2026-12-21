/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEuiFontSize, useEuiTheme } from '@elastic/eui';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import React from 'react';
import { I18nProvider } from '@kbn/i18n-react';
import type { ReferenceCapableBind } from './reference_capable_field';
import { ReferenceCapableField } from './reference_capable_field';
import { ReferenceTextInput, SINGLE_LINE_EDITOR_OPTIONS } from './reference_text_input';
import { insertIntoActiveDataReferenceTarget } from '../../../shared/lib/active_data_reference_insert_target';
import type { DataReferenceCatalog } from '../lib/build_data_reference_catalog';
import { mockCodeEditorState } from '../test_utils/mock_code_editor';

jest.mock('@kbn/workflows-ui', () =>
  jest.requireActual('../test_utils/mock_workflows_ui').createWorkflowsUiModuleMock()
);

jest.mock('@kbn/code-editor', () =>
  jest.requireActual('../test_utils/mock_code_editor').createCodeEditorModuleMock()
);

// The real picker pulls in the step icons; these tests only need the field it wraps.
jest.mock('./data_reference_picker', () => ({
  DataReferencePicker: ({ input }: { input: React.ReactElement }) => <div>{input}</div>,
}));

const catalog: DataReferenceCatalog = { groups: [] };

const bind = (value: string, overrides: Partial<ReferenceCapableBind> = {}): ReferenceCapableBind =>
  ({
    value,
    isOpen: false,
    teachingPlaceholder: 'Type',
    appendControls: null,
    reportChange: () => undefined,
    openPickerAtRange: () => undefined,
    registerSelection: () => undefined,
    registerEditRequester: () => undefined,
    ...overrides,
  }) as unknown as ReferenceCapableBind;

const renderInput = (
  onBlur: () => void,
  value: string,
  {
    onChange = () => undefined,
    ...overrides
  }: Partial<ReferenceCapableBind> & { onChange?: (...args: unknown[]) => void } = {}
) => (
  <I18nProvider>
    <ReferenceTextInput
      bind={bind(value, overrides)}
      catalog={catalog}
      ariaLabel="Value"
      isInvalid={false}
      onBlur={onBlur}
      onChange={onChange}
      testSubj="field"
      warnContainersInSentence={false}
    />
  </I18nProvider>
);

describe('ReferenceTextInput', () => {
  it('has the radius of the other controls of the form, resting and while it is edited', () => {
    const { result } = renderHook(() => useEuiTheme());
    const radius = result.current.euiTheme.border.radius.control;
    render(renderInput(jest.fn(), 'abc'));

    // The read view and the edit view both sit in the box that draws the border.
    const boxRadius = (): string => {
      const box = document.querySelector('[data-mode]')?.parentElement;
      return box ? getComputedStyle(box).borderRadius : '';
    };
    expect(boxRadius()).toBe(radius);

    fireEvent.focusIn(screen.getByTestId('field'));

    expect(boxRadius()).toBe(radius);
  });

  describe('the size of its text', () => {
    // The Fixed controls next to it (combo boxes, the Data box) set theirs in EUI's `s`, 14px.
    it('is the same at rest and while it is edited', () => {
      const { result } = renderHook(() => useEuiFontSize('s'));
      render(renderInput(jest.fn(), 'abc'));
      expect(getComputedStyle(screen.getByTestId('field')).fontSize).toBe(result.current.fontSize);

      fireEvent.focusIn(screen.getByTestId('field'));

      const options = mockCodeEditorState.mountedOptions.at(-1);
      expect(options?.fontSize).toBe(14);
      expect(options?.lineHeight).toBe(20);
    });
  });

  it('calls the latest onBlur, not the one from when the editor mounted', () => {
    const first = jest.fn();
    const latest = jest.fn();
    const { rerender } = render(renderInput(first, 'a'));
    fireEvent.focusIn(screen.getByTestId('field'));
    // Parent re-renders with a new handler (e.g. one that closes over newer row state).
    rerender(renderInput(latest, 'ab'));

    fireEvent.blur(screen.getByTestId('field'));
    expect(latest).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });

  describe('what it reports to the field', () => {
    it('passes the character the user typed, so a typed { can start a reference', () => {
      const onChange = jest.fn();
      render(renderInput(jest.fn(), 'Hi ', { onChange }));
      fireEvent.focusIn(screen.getByTestId('field'));

      fireEvent.change(screen.getByTestId('field'), { target: { value: 'Hi {' } });

      expect(onChange).toHaveBeenCalledWith('Hi {', 4, '{');
    });

    it('passes no typed character for a deletion', () => {
      const onChange = jest.fn();
      render(renderInput(jest.fn(), 'Hi {{', { onChange }));
      fireEvent.focusIn(screen.getByTestId('field'));

      fireEvent.change(screen.getByTestId('field'), { target: { value: 'Hi {' } });

      expect(onChange).toHaveBeenCalledWith('Hi {', 4, undefined);
    });

    it('passes no typed character for a paste', () => {
      const onChange = jest.fn();
      render(renderInput(jest.fn(), 'Hi ', { onChange }));
      fireEvent.focusIn(screen.getByTestId('field'));

      fireEvent.change(screen.getByTestId('field'), { target: { value: 'Hi {{' } });

      expect(onChange).toHaveBeenCalledWith('Hi {{', 5, undefined);
    });
  });

  it('lets the field start editing, for the insert button pressed on text that is only shown', () => {
    const registerEditRequester = jest.fn();
    render(renderInput(jest.fn(), 'abc', { registerEditRequester }));
    expect(screen.getByTestId('field')).toHaveAttribute('data-mode', 'read');
    const [[requestEdit]] = registerEditRequester.mock.calls;

    act(() => requestEdit());

    expect(screen.getByTestId('field').tagName).toBe('TEXTAREA');
  });

  it('takes the field back when it goes away', () => {
    const registerEditRequester = jest.fn();
    const { unmount } = render(renderInput(jest.fn(), 'abc', { registerEditRequester }));

    unmount();

    expect(registerEditRequester).toHaveBeenLastCalledWith(null);
  });
  it('does not offer an editor to the insert button while it is a preview', () => {
    const registerEditRequester = jest.fn();
    render(
      <I18nProvider>
        <ReferenceTextInput
          bind={bind('first line second line', { registerEditRequester })}
          catalog={catalog}
          ariaLabel="Value"
          isInvalid={false}
          onBlur={jest.fn()}
          onChange={jest.fn()}
          testSubj="field"
          warnContainersInSentence={false}
          onEditRequest={jest.fn()}
        />
      </I18nProvider>
    );

    expect(registerEditRequester.mock.calls.every(([request]) => request === null)).toBe(true);
  });

  it('leaves a drop to the field, which inserts it once', () => {
    expect(SINGLE_LINE_EDITOR_OPTIONS.dropIntoEditor).toEqual({ enabled: false });
  });

  describe('click-to-insert after the editor lost focus', () => {
    it('inserts where the caret was, not at the end', () => {
      const onChange = jest.fn();
      render(
        <ReferenceCapableField catalog={catalog} value="hello world" onChange={onChange}>
          {(fieldBind) => (
            <ReferenceTextInput
              bind={fieldBind}
              catalog={catalog}
              ariaLabel="Value"
              isInvalid={false}
              onBlur={jest.fn()}
              onChange={fieldBind.reportChange}
              testSubj="field"
              warnContainersInSentence={false}
            />
          )}
        </ReferenceCapableField>,
        { wrapper: I18nProvider }
      );
      fireEvent.focusIn(screen.getByTestId('field'));
      const editor = screen.getByTestId('field') as HTMLTextAreaElement;
      editor.setSelectionRange(5, 5);
      fireEvent.select(editor);
      fireEvent.blur(editor);

      act(() => {
        insertIntoActiveDataReferenceTarget('{{ a }}');
      });

      expect(onChange).toHaveBeenLastCalledWith('hello{{ a }} world');
    });
  });
});
