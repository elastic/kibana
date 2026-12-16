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

  describe('how the box looks', () => {
    const useTokens = () => ({ theme: useEuiTheme().euiTheme, font: useEuiFontSize('s').fontSize });

    it('has the radius of the Fixed controls next to it', () => {
      const { result } = renderHook(useTokens, { wrapper: TestProvider });
      renderBox(undefined);
      expect(getComputedStyle(screen.getByTestId(TEST_ID)).borderRadius).toBe(
        result.current.theme.border.radius.control
      );
    });

    it('sets the placeholder and an expression typed in the same size as the Fixed controls', () => {
      const { result } = renderHook(useTokens, { wrapper: TestProvider });
      const placeholder = renderBox(undefined);
      expect(getComputedStyle(screen.getByText('Select data from an earlier step')).fontSize).toBe(
        result.current.font
      );
      placeholder.unmount();

      renderBox('{{ consts.name }} dd');
      expect(getComputedStyle(screen.getByTestId(TEST_ID)).fontSize).toBe(result.current.font);
    });
  });

  describe('what the box shows', () => {
    it('asks to select data while there is no value, with nothing to clear', () => {
      renderBox(undefined);
      expect(screen.getByText('Select data from an earlier step')).toBeInTheDocument();
      expect(screen.queryByTestId(`${TEST_ID}-clear`)).not.toBeInTheDocument();
    });

    it('does not show a typed value that was kept while the switch sits on Data', () => {
      renderBox('abc');
      expect(screen.getByText('Select data from an earlier step')).toBeInTheDocument();
      expect(screen.queryByText('abc')).not.toBeInTheDocument();
      expect(screen.queryByTestId(`${TEST_ID}-clear`)).not.toBeInTheDocument();
    });

    it('shows a whole reference as a chip carrying its catalog type', () => {
      renderBox('${{ consts.tags }}');
      const chip = screen.getByTestId(`${TEST_ID}-chip`);
      expect(chip).toHaveAccessibleName('Reference consts.tags, string[]');
      expect(chip).toHaveAttribute('data-tone', 'neutral');
      expect(screen.getByTestId(`${TEST_ID}-clear`)).toBeInTheDocument();
    });

    it('shows a reference the catalog does not know with an unknown type', () => {
      renderBox('${{ steps.other.output }}');
      expect(screen.getByTestId(`${TEST_ID}-chip`)).toHaveAccessibleName(
        'Reference steps.other.output, unknown'
      );
    });

    it('shows a reference followed by a trailing space as typed, not as empty', () => {
      renderBox('{{ consts.name }} ');
      expect(
        within(screen.getByTestId(TEST_ID)).getByTestId('workflowReferenceChip')
      ).toHaveAccessibleName('Reference consts.name, string');
      expect(screen.queryByText('Select data from an earlier step')).not.toBeInTheDocument();
      expect(screen.getByTestId(`${TEST_ID}-clear`)).toBeInTheDocument();
    });

    it('shows a reference surrounded by text as a chip with the text around it', () => {
      renderBox('prefix-{{ consts.name }}-suffix');
      const input = screen.getByTestId(TEST_ID);
      expect(within(input).getByTestId('workflowReferenceChip')).toBeInTheDocument();
      expect(input).toHaveTextContent('prefix-stringconsts.name-suffix');
      expect(screen.queryByTestId(`${TEST_ID}-expression`)).not.toBeInTheDocument();
    });

    it('shows a Liquid tag, which is not one whole reference, as typed', () => {
      renderBox('{% if consts.name %}x{% endif %}');
      expect(screen.getByTestId(TEST_ID)).toHaveTextContent('{% if consts.name %}x{% endif %}');
      expect(screen.queryByTestId(`${TEST_ID}-chip`)).not.toBeInTheDocument();
      expect(screen.getByTestId(`${TEST_ID}-clear`)).toBeInTheDocument();
    });
  });

  describe('a value with text around its reference', () => {
    const MIXED = '{{ consts.name }} dd';
    const type = (text: string) => {
      fireEvent.focusIn(screen.getByTestId(TEST_ID));
      fireEvent.change(screen.getByTestId(TEST_ID), { target: { value: text } });
    };

    it('is edited in place, like a text field', () => {
      const { onChange } = renderControlled(MIXED);
      type('{{ consts.name }} ddd');
      expect(onChange).toHaveBeenLastCalledWith('{{ consts.name }} ddd');
    });

    it('stays an editor while what is typed has no reference in it for a moment', () => {
      renderControlled(MIXED);
      type('{{ consts.name dd');
      expect(screen.getByTestId(TEST_ID).tagName).toBe('TEXTAREA');
      expect(screen.queryByText('Select data from an earlier step')).not.toBeInTheDocument();

      fireEvent.blur(screen.getByTestId(TEST_ID));
      expect(screen.getByText('Select data from an earlier step')).toBeInTheDocument();
    });

    it('shows the chip again, once the input is left, when one whole reference is left', () => {
      renderControlled(MIXED);
      type('{{ consts.name }}');
      expect(screen.getByTestId(TEST_ID).tagName).toBe('TEXTAREA');

      fireEvent.blur(screen.getByTestId(TEST_ID));
      expect(screen.getByTestId(`${TEST_ID}-chip`)).toBeInTheDocument();
    });

    it('is cleared by the clear control', () => {
      const { onChange } = renderControlled(MIXED);
      fireEvent.click(screen.getByTestId(`${TEST_ID}-clear`));
      expect(onChange).toHaveBeenLastCalledWith(undefined);
    });

    it('reports undefined, not an empty string, when the text is deleted', () => {
      const { onChange } = renderControlled(MIXED);
      type('');
      expect(onChange).toHaveBeenLastCalledWith(undefined);
    });

    it('offers the expanded editor only when asked to', () => {
      const onExpand = jest.fn();
      renderBox(MIXED, { onExpand });
      fireEvent.click(screen.getByTestId('workflowStepConfigDataReferenceExpand'));
      expect(onExpand).toHaveBeenCalledTimes(1);
    });

    it('takes a pick from the tree where the caret is, not in place of the value', () => {
      const { onChange } = renderControlled(MIXED);
      fireEvent.focusIn(screen.getByTestId(TEST_ID));
      const editor = screen.getByTestId(TEST_ID) as HTMLTextAreaElement;
      editor.setSelectionRange(0, 0);
      fireEvent.select(editor);

      act(() => {
        insertIntoActiveDataReferenceTarget('{{ consts.tags }}');
      });

      expect(onChange).toHaveBeenLastCalledWith('{{ consts.tags }}{{ consts.name }} dd');
    });

    it('reports blur', () => {
      const { onBlur } = renderBox(MIXED);
      fireEvent.focusIn(screen.getByTestId(TEST_ID));
      fireEvent.blur(screen.getByTestId(TEST_ID));
      expect(onBlur).toHaveBeenCalled();
    });
  });

  describe('keeping the type', () => {
    it('flags a text-form reference in a value-form box and fixes it in one click', () => {
      const { onChange } = renderBox('{{ consts.name }}', { form: 'value' });
      expect(screen.getByTestId(`${TEST_ID}-chip`)).toHaveAttribute('data-tone', 'warning');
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
      expect(screen.getByTestId(`${TEST_ID}-chip`)).toHaveAttribute('data-tone', 'neutral');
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
    it('clears the reference', () => {
      const { onChange } = renderBox('${{ consts.tags }}');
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

    it('opens the picker from the chip', async () => {
      renderBox('${{ consts.tags }}');
      await act(async () => {
        fireEvent.click(screen.getByTestId(`${TEST_ID}-chip`));
      });
      expect(screen.getByTestId(`${TEST_ID}-pick`)).toHaveAttribute('aria-pressed', 'true');
    });

    it('reports blur', () => {
      const { onBlur } = renderBox(undefined);
      fireEvent.blur(screen.getByTestId(TEST_ID));
      expect(onBlur).toHaveBeenCalled();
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
      insertIntoActiveDataReferenceTarget('${{ consts.tags }}');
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
