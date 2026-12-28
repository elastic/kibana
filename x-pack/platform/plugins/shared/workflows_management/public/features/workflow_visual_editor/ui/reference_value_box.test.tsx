/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEuiFontSize, useEuiTheme } from '@elastic/eui';
import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import React, { useState } from 'react';
import { ReferenceValueBox } from './reference_value_box';
import { insertIntoActiveDataReferenceTarget } from '../../../shared/lib/active_data_reference_insert_target';
import { TestProvider } from '../../../shared/mocks/test_providers';
import type { DataReferenceCatalog } from '../lib/build_data_reference_catalog';
import type { ReferenceForm } from '../lib/reference_value';
import { resetMockCodeEditor } from '../test_utils/mock_code_editor';

jest.mock('@kbn/code-editor', () =>
  jest.requireActual('../test_utils/mock_code_editor').createCodeEditorModuleMock()
);

const catalog: DataReferenceCatalog = {
  groups: [
    {
      id: 'context',
      title: 'Workflow context',
      description: '',
      items: [
        {
          path: 'consts.tags',
          label: 'tags',
          typeLabel: 'string[]',
          drillable: false,
          originLabel: 'Workflow context',
        },
        {
          path: 'consts.name',
          label: 'name',
          typeLabel: 'string',
          drillable: false,
          originLabel: 'Workflow context',
        },
      ],
    },
  ],
};

const TEST_ID = 'box';

const renderBox = (
  value: unknown,
  props: Partial<React.ComponentProps<typeof ReferenceValueBox>> & { form?: ReferenceForm } = {}
) => {
  const onChange = jest.fn();
  const onBlur = jest.fn();
  const view = render(
    <ReferenceValueBox
      catalog={catalog}
      value={value}
      form="value"
      onChange={onChange}
      onBlur={onBlur}
      ariaLabel="Index"
      data-test-subj={TEST_ID}
      {...props}
    />,
    { wrapper: TestProvider }
  );
  return { onChange, onBlur, ...view };
};

/** A box whose value follows what it reports, as in the form: it gets the text typed back. */
const renderControlled = (
  initial: string,
  props: Partial<React.ComponentProps<typeof ReferenceValueBox>> = {}
) => {
  const onChange = jest.fn();
  const Controlled = () => {
    const [value, setValue] = useState<unknown>(initial);
    return (
      <ReferenceValueBox
        catalog={catalog}
        value={value}
        form="text"
        onChange={(next) => {
          onChange(next);
          setValue(next);
        }}
        ariaLabel="Index"
        data-test-subj={TEST_ID}
        {...props}
      />
    );
  };
  render(<Controlled />, { wrapper: TestProvider });
  return { onChange };
};

describe('ReferenceValueBox', () => {
  beforeEach(resetMockCodeEditor);

  /** The input the box is: its read view, which becomes the editor once focused. */
  const input = () => screen.getByTestId(TEST_ID);
  const chipsOf = (element: HTMLElement) =>
    within(element).queryAllByTestId('workflowReferenceChip');
  /** Focuses the input, which mounts the editor, and types `text` as the whole text. */
  const type = (text: string) => {
    fireEvent.focusIn(input());
    fireEvent.change(input(), { target: { value: text } });
  };

  describe('how the box looks', () => {
    const useTokens = () => ({ theme: useEuiTheme().euiTheme, font: useEuiFontSize('s').fontSize });

    it('has the radius of the Fixed controls next to it', () => {
      const { result } = renderHook(useTokens, { wrapper: TestProvider });
      renderBox(undefined);
      expect(getComputedStyle(input().parentElement as HTMLElement).borderRadius).toBe(
        result.current.theme.border.radius.control
      );
    });

    it('sets what is shown in the same size as the Fixed controls', () => {
      const { result } = renderHook(useTokens, { wrapper: TestProvider });
      const empty = renderBox(undefined);
      expect(getComputedStyle(input()).fontSize).toBe(result.current.font);
      empty.unmount();

      renderBox('{{ consts.name }} dd');
      expect(getComputedStyle(input()).fontSize).toBe(result.current.font);
    });
  });

  describe('what the box shows', () => {
    it('invites to type while there is no value, with nothing to clear', () => {
      renderBox(undefined);
      expect(input()).toHaveTextContent('Type { to insert data');
      expect(screen.queryByTestId(`${TEST_ID}-clear`)).not.toBeInTheDocument();
    });

    it('shows a text that was kept while the switch sits on Data, and can clear it', () => {
      renderBox('abc');
      expect(input()).toHaveTextContent('abc');
      expect(screen.getByTestId(`${TEST_ID}-clear`)).toBeInTheDocument();
    });

    it('has nothing to show for a value that is not text', () => {
      renderBox(3);
      expect(input()).toHaveTextContent('Type { to insert data');
      expect(screen.queryByTestId(`${TEST_ID}-clear`)).not.toBeInTheDocument();
    });

    it('shows a whole reference as a chip carrying its catalog type', () => {
      renderBox('${{ consts.tags }}');
      const [chip] = chipsOf(input());
      expect(chip).toHaveAccessibleName('Reference consts.tags, string[]');
      expect(chip).toHaveAttribute('data-tone', 'neutral');
      expect(screen.getByTestId(`${TEST_ID}-clear`)).toBeInTheDocument();
    });

    it('shows a reference the catalog does not know with an unknown type', () => {
      renderBox('${{ steps.other.output }}');
      expect(chipsOf(input())[0]).toHaveAccessibleName('Reference steps.other.output, unknown');
    });

    it('shows a reference followed by a trailing space as typed, not as empty', () => {
      renderBox('{{ consts.name }} ');
      expect(chipsOf(input())[0]).toHaveAccessibleName('Reference consts.name, string');
      expect(input()).not.toHaveTextContent('Type { to insert data');
      expect(screen.getByTestId(`${TEST_ID}-clear`)).toBeInTheDocument();
    });

    it('shows a reference surrounded by text as a chip with the text around it', () => {
      renderBox('prefix-{{ consts.name }}-suffix');
      expect(chipsOf(input())).toHaveLength(1);
      expect(input()).toHaveTextContent('prefix-stringconsts.name-suffix');
    });

    it('shows a Liquid tag, which is not a reference, as typed', () => {
      renderBox('{% if consts.name %}x{% endif %}');
      expect(input()).toHaveTextContent('{% if consts.name %}x{% endif %}');
      expect(chipsOf(input())).toHaveLength(0);
      expect(screen.getByTestId(`${TEST_ID}-clear`)).toBeInTheDocument();
    });
  });

  describe('typing in the box', () => {
    it('takes text when there is no value yet', () => {
      const { onChange } = renderControlled('');
      type('abc');
      expect(onChange).toHaveBeenLastCalledWith('abc');
    });

    it('takes text typed after a whole reference', () => {
      const { onChange } = renderControlled('{{ consts.name }}');
      type('{{ consts.name }} z');
      expect(onChange).toHaveBeenLastCalledWith('{{ consts.name }} z');
    });

    it('takes text typed around a reference', () => {
      const { onChange } = renderControlled('{{ consts.name }} dd');
      type('{{ consts.name }} ddd');
      expect(onChange).toHaveBeenLastCalledWith('{{ consts.name }} ddd');
    });

    it('stays an editor while what is typed has no reference in it for a moment', () => {
      renderControlled('{{ consts.name }} dd');
      type('{{ consts.name dd');
      expect(input().tagName).toBe('TEXTAREA');
      expect(input()).toHaveValue('{{ consts.name dd');
    });

    it('shows what was typed, as text, once the input is left', () => {
      renderControlled('');
      type('abc');
      fireEvent.blur(input());
      expect(input()).toHaveAttribute('data-mode', 'read');
      expect(input()).toHaveTextContent('abc');
    });

    it('shows the chip again, once the input is left, when one whole reference is left', () => {
      renderControlled('{{ consts.name }} dd');
      type('{{ consts.name }}');
      fireEvent.blur(input());
      expect(chipsOf(input())).toHaveLength(1);
    });

    it('reports undefined, not an empty string, when the text is deleted', () => {
      const { onChange } = renderControlled('{{ consts.name }} dd');
      type('');
      expect(onChange).toHaveBeenLastCalledWith(undefined);
    });

    it('takes a reference typed with a brace from the picker, where the caret is', () => {
      const { onChange } = renderControlled('ab');
      fireEvent.focusIn(input());
      const editor = input() as HTMLTextAreaElement;
      editor.setSelectionRange(1, 1);
      fireEvent.select(editor);

      act(() => {
        insertIntoActiveDataReferenceTarget('{{ consts.tags }}');
      });

      expect(onChange).toHaveBeenLastCalledWith('a{{ consts.tags }}b');
    });

    it('opens the expanded editor for a value on several lines, instead of flattening it', () => {
      const multiline = '{% liquid\n  assign a = "x"\n  echo a\n%}';
      const onExpand = jest.fn();
      const { onChange } = renderBox(multiline, { onExpand });

      fireEvent.click(input());
      fireEvent.focusIn(input());

      expect(onExpand).toHaveBeenCalledTimes(1);
      expect(onChange).not.toHaveBeenCalled();
      expect(input()).toHaveAttribute('data-mode', 'read');
    });

    it('still types in place for a value on one line when the expanded editor is offered', () => {
      const onExpand = jest.fn();
      const { onChange } = renderBox('abc', { onExpand });

      type('abcd');

      expect(onChange).toHaveBeenLastCalledWith('abcd');
      expect(onExpand).not.toHaveBeenCalled();
    });

    it('reports blur', () => {
      const { onBlur } = renderBox(undefined);
      fireEvent.focusIn(input());
      fireEvent.blur(input());
      expect(onBlur).toHaveBeenCalled();
    });
  });

  describe('a field that takes a whole reference only', () => {
    const MUST_BE_REFERENCE = 'Must be a reference to data.';
    const renderStrict = (initial: unknown = undefined) => {
      const onDraftErrorChange = jest.fn();
      const onChange = jest.fn();
      const Controlled = () => {
        const [value, setValue] = useState<unknown>(initial);
        return (
          <ReferenceValueBox
            catalog={catalog}
            value={value}
            form="value"
            onChange={(next) => {
              onChange(next);
              setValue(next);
            }}
            referenceOnly
            onDraftErrorChange={onDraftErrorChange}
            ariaLabel="Size"
            data-test-subj={TEST_ID}
          />
        );
      };
      const view = render(<Controlled />, { wrapper: TestProvider });
      return { onChange, onDraftErrorChange, ...view };
    };

    it('keeps typed text as a draft, never as the value, and says why', () => {
      const { onChange, onDraftErrorChange } = renderStrict(5);
      type('abc');

      expect(onChange).not.toHaveBeenCalled();
      expect(input()).toHaveValue('abc');
      expect(onDraftErrorChange).toHaveBeenLastCalledWith(MUST_BE_REFERENCE);
    });

    it('does not write a reference that is half written', () => {
      const { onChange, onDraftErrorChange } = renderStrict(5);
      type('{{ consts.name');

      expect(onChange).not.toHaveBeenCalled();
      expect(onDraftErrorChange).toHaveBeenLastCalledWith(MUST_BE_REFERENCE);
    });

    it('does not write text around a reference', () => {
      const { onChange } = renderStrict(undefined);
      type('a {{ consts.name }}');
      expect(onChange).not.toHaveBeenCalled();
    });

    it('writes the whole reference once it is complete, and drops the error', () => {
      const { onChange, onDraftErrorChange } = renderStrict(undefined);
      type('{{ consts.name');
      type('{{ consts.name }}');

      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenLastCalledWith('{{ consts.name }}');
      expect(onDraftErrorChange).toHaveBeenLastCalledWith(undefined);
    });

    it('clears the value when the text is emptied, which drops the draft too', () => {
      const { onChange, onDraftErrorChange } = renderStrict(5);
      type('abc');
      type('');

      expect(onChange).toHaveBeenLastCalledWith(undefined);
      expect(onDraftErrorChange).toHaveBeenLastCalledWith(undefined);
    });

    it('leaves no error behind when the box goes away with a draft in it', () => {
      const { onDraftErrorChange, unmount } = renderStrict(5);
      type('abc');
      unmount();
      expect(onDraftErrorChange).toHaveBeenLastCalledWith(undefined);
    });

    it('takes any text in a box that does not ask for a reference only', () => {
      const { onChange } = renderControlled('');
      type('abc');
      expect(onChange).toHaveBeenLastCalledWith('abc');
    });
  });

  describe('keeping the type', () => {
    it('flags a text-form reference in a value-form box and fixes it in one click', () => {
      const { onChange } = renderBox('{{ consts.name }}', { form: 'value' });
      expect(screen.getByTestId(`${TEST_ID}-keepTypeHint`)).toBeInTheDocument();

      fireEvent.click(screen.getByTestId(`${TEST_ID}-keepType`));
      expect(onChange).toHaveBeenCalledWith('${{ consts.name }}');
    });

    it('does not flag a value-form reference', () => {
      renderBox('${{ consts.name }}', { form: 'value' });
      expect(screen.queryByTestId(`${TEST_ID}-keepTypeHint`)).not.toBeInTheDocument();
    });

    it('does not flag a text-form reference in a text-form box', () => {
      renderBox('{{ consts.name }}', { form: 'text' });
      expect(chipsOf(input())[0]).toHaveAttribute('data-tone', 'neutral');
      expect(screen.queryByTestId(`${TEST_ID}-keepTypeHint`)).not.toBeInTheDocument();
    });

    describe('where one string is a valid value too (containers only)', () => {
      it('does not flag a reference known to be one value', () => {
        renderBox('{{ consts.name }}', { keepTypeFor: 'containers' });
        expect(screen.queryByTestId(`${TEST_ID}-keepTypeHint`)).not.toBeInTheDocument();
      });

      it('flags a reference known to be a list', () => {
        renderBox('{{ consts.tags }}', { keepTypeFor: 'containers' });
        expect(screen.getByTestId(`${TEST_ID}-keepTypeHint`)).toBeInTheDocument();
      });

      it('does not flag a reference of unknown type', () => {
        renderBox('{{ steps.other.output }}', { keepTypeFor: 'containers' });
        expect(screen.queryByTestId(`${TEST_ID}-keepTypeHint`)).not.toBeInTheDocument();
      });
    });
  });

  describe('controls', () => {
    it('clears the value', () => {
      const { onChange } = renderBox('${{ consts.tags }}');
      fireEvent.click(screen.getByTestId(`${TEST_ID}-clear`));
      expect(onChange).toHaveBeenCalledWith(undefined);
    });

    it('clears a value with text around its reference', () => {
      const { onChange } = renderBox('{{ consts.name }} dd');
      fireEvent.click(screen.getByTestId(`${TEST_ID}-clear`));
      expect(onChange).toHaveBeenCalledWith(undefined);
    });

    it('offers the expanded editor only when asked to', () => {
      const { unmount } = renderBox('${{ consts.tags }}');
      expect(screen.queryByTestId(`${TEST_ID}-expand`)).not.toBeInTheDocument();
      unmount();

      const onExpand = jest.fn();
      renderBox('${{ consts.tags }}', { onExpand });
      fireEvent.click(screen.getByTestId(`${TEST_ID}-expand`));
      expect(onExpand).toHaveBeenCalledTimes(1);
    });

    it('opens and closes the picker from its button', async () => {
      renderBox(undefined);
      const pick = screen.getByTestId(`${TEST_ID}-pick`);
      expect(pick).toHaveAttribute('aria-pressed', 'false');
      await act(async () => {
        fireEvent.click(pick);
      });
      expect(pick).toHaveAttribute('aria-pressed', 'true');
      await act(async () => {
        fireEvent.click(pick);
      });
      expect(pick).toHaveAttribute('aria-pressed', 'false');
    });

    it('offers a search in the picker its button opens, which a typed brace does not', async () => {
      renderBox(undefined);
      await act(async () => {
        fireEvent.click(screen.getByTestId(`${TEST_ID}-pick`));
      });
      expect(screen.getByTestId('workflowDataReferenceSearch')).toBeInTheDocument();
    });

    it('opens the picker from a chip, to swap that reference', async () => {
      renderBox('${{ consts.tags }}');
      await act(async () => {
        fireEvent.click(chipsOf(input())[0]);
      });
      expect(screen.getByTestId('workflowDataReferenceRow-consts.name')).toBeInTheDocument();
      // It swaps that reference, in the text; the picker button is not what opened it.
      expect(screen.getByTestId(`${TEST_ID}-pick`)).toHaveAttribute('aria-pressed', 'false');
    });

    it('replaces the whole value with what the picker button picks', async () => {
      const { onChange } = renderBox('{{ consts.name }} dd', { form: 'value' });
      await act(async () => {
        fireEvent.click(screen.getByTestId(`${TEST_ID}-pick`));
      });
      await act(async () => {
        fireEvent.click(screen.getByTestId('workflowDataReferenceRow-consts.tags'));
      });
      expect(onChange).toHaveBeenLastCalledWith('${{ consts.tags }}');
    });

    it('fills an empty box with what the picker button picks, in the form the box holds', async () => {
      const { onChange } = renderBox(undefined, { form: 'text' });
      await act(async () => {
        fireEvent.click(screen.getByTestId(`${TEST_ID}-pick`));
      });
      await act(async () => {
        fireEvent.click(screen.getByTestId('workflowDataReferenceRow-consts.name'));
      });
      expect(onChange).toHaveBeenLastCalledWith('{{ consts.name }}');
    });
  });

  describe('click-to-insert from the execution flyout', () => {
    it('writes a picked reference in the form the box holds, once the box was focused', () => {
      const { onChange } = renderBox(undefined, { form: 'value' });
      fireEvent.focus(screen.getByTestId(`${TEST_ID}-pick`));
      expect(insertIntoActiveDataReferenceTarget('{{ consts.tags }}')).toBe(true);
      expect(onChange).toHaveBeenCalledWith('${{ consts.tags }}');
    });

    it('writes the text form in a text-form box', () => {
      const { onChange } = renderBox(undefined, { form: 'text' });
      fireEvent.focus(screen.getByTestId(`${TEST_ID}-pick`));
      insertIntoActiveDataReferenceTarget('{{ consts.tags }}');
      expect(onChange).toHaveBeenCalledWith('{{ consts.tags }}');
    });

    it('is no longer a target once the box unmounts', () => {
      const { unmount } = renderBox(undefined);
      fireEvent.focus(screen.getByTestId(`${TEST_ID}-pick`));
      unmount();
      expect(insertIntoActiveDataReferenceTarget('{{ consts.tags }}')).toBe(false);
    });
  });
});
