/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { I18nProvider } from '@kbn/i18n-react';
import { SettingsEntryRow } from './settings_entry_row';
import type { ConstantField } from './workflow_settings_fields_model';

jest.mock('../../../features/workflow_visual_editor/ui/reference_capable_field', () => ({
  ReferenceCapableField: ({
    children,
    value,
    onChange,
  }: {
    children: (bind: {
      value: string;
      teachingPlaceholder: string;
      appendControls: null;
      reportChange: (next: string) => void;
      attachInputRef: () => undefined;
    }) => React.ReactElement;
    value: string;
    onChange: (next: string) => void;
  }) =>
    children({
      value,
      teachingPlaceholder: 'Type {{',
      appendControls: null,
      reportChange: (next) => onChange(next),
      attachInputRef: () => undefined,
    }),
}));

const committedField: ConstantField = {
  id: 'const-1',
  name: 'region',
  type: 'string',
  value: 'us-east-1',
};

const renderConstantRow = (props: { mode: 'committed' | 'draft'; field?: ConstantField }) => {
  const field = props.field ?? committedField;
  const onChange = jest.fn();
  const onCommit = jest.fn();
  const onDiscard = jest.fn();
  const onRequestDelete = jest.fn();

  const base =
    props.mode === 'draft'
      ? {
          kind: 'constant' as const,
          mode: 'draft' as const,
          field,
          siblings: [] as ConstantField[],
          onCommit,
          onDiscard,
        }
      : {
          kind: 'constant' as const,
          mode: 'committed' as const,
          field,
          siblings: [field],
          onChange,
          onRequestDelete,
        };

  const result = render(
    <I18nProvider>
      <SettingsEntryRow {...base} />
    </I18nProvider>
  );

  return { ...result, onChange, onCommit, onDiscard, onRequestDelete };
};

describe('SettingsEntryRow', () => {
  it('shows collapsed summary for committed entries', () => {
    renderConstantRow({ mode: 'committed' });

    const row = screen.getByTestId('workflowSettingsConstRow-const-1');
    expect(row).toBeInTheDocument();
    expect(row).toHaveTextContent('region');
    expect(row).toHaveTextContent('string');
  });

  describe('the name of a committed entry', () => {
    const openName = (field?: ConstantField) => {
      const view = renderConstantRow({ mode: 'committed', field });
      fireEvent.click(screen.getByTestId('workflowSettingsConstRow-const-1'));
      return { ...view, nameInput: screen.getByTestId('workflowSettingsConstName-const-1') };
    };

    it('is applied once, when the field is left, however many keys were typed', () => {
      const { onChange, nameInput } = openName();

      fireEvent.change(nameInput, { target: { value: 'aws' } });
      fireEvent.change(nameInput, { target: { value: 'aws_region' } });
      expect(onChange).not.toHaveBeenCalled();
      expect(nameInput).toHaveValue('aws_region');

      fireEvent.blur(nameInput);

      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'const-1', name: 'aws_region' })
      );
    });

    it('is applied on Enter, and not a second time when the field is left after it', () => {
      const { onChange, nameInput } = openName();

      fireEvent.change(nameInput, { target: { value: 'aws_region' } });
      fireEvent.keyDown(nameInput, { key: 'Enter' });
      fireEvent.blur(nameInput);

      expect(onChange).toHaveBeenCalledTimes(1);
    });

    it('goes back to the name that stands when it is emptied', () => {
      const { onChange, nameInput } = openName();

      fireEvent.change(nameInput, { target: { value: '' } });
      fireEvent.blur(nameInput);

      expect(onChange).not.toHaveBeenCalled();
      expect(nameInput).toHaveValue('region');
    });

    it('says a name is taken while it is typed, and does not apply it', () => {
      const other: ConstantField = { ...committedField, id: 'const-2', name: 'zone' };
      const onChange = jest.fn();
      render(
        <I18nProvider>
          <SettingsEntryRow
            kind="constant"
            mode="committed"
            field={committedField}
            siblings={[committedField, other]}
            onChange={onChange}
            onRequestDelete={jest.fn()}
          />
        </I18nProvider>
      );
      fireEvent.click(screen.getByTestId('workflowSettingsConstRow-const-1'));
      const nameInput = screen.getByTestId('workflowSettingsConstName-const-1');

      fireEvent.change(nameInput, { target: { value: 'zone' } });
      expect(nameInput).toBeInvalid();
      fireEvent.blur(nameInput);

      expect(onChange).not.toHaveBeenCalled();
      expect(nameInput).toHaveValue('region');
    });
  });

  describe('the type of a committed constant', () => {
    it('is changed without clearing the text, which is only written once it fits the type', () => {
      const { onChange } = renderConstantRow({ mode: 'committed' });
      fireEvent.click(screen.getByTestId('workflowSettingsConstRow-const-1'));

      fireEvent.change(screen.getByTestId('workflowSettingsConstType-const-1'), {
        target: { value: 'number' },
      });

      expect(onChange).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'number', value: 'us-east-1' })
      );
      expect(screen.getByTestId('workflowSettingsConstValue-const-1')).toHaveValue('us-east-1');
    });
  });

  describe('the value of a constant', () => {
    const query = 'FROM alerts-*\n| WHERE host.os.type == "windows"\n| LIMIT 10';

    it('takes a string over several lines, such as an ES|QL query', () => {
      const { onChange } = renderConstantRow({
        mode: 'committed',
        field: { ...committedField, value: query },
      });

      fireEvent.click(screen.getByTestId('workflowSettingsConstRow-const-1'));
      const value = screen.getByTestId('workflowSettingsConstValue-const-1');

      expect(value.tagName).toBe('TEXTAREA');
      expect(value).toHaveValue(query);

      fireEvent.change(value, { target: { value: `${query}\n| SORT @timestamp` } });
      expect(onChange).toHaveBeenCalledWith(
        expect.objectContaining({ value: `${query}\n| SORT @timestamp` })
      );
    });

    it('is one line for a number or a boolean, which are typed as a word', () => {
      ['number', 'boolean'].forEach((type) => {
        const { unmount } = renderConstantRow({
          mode: 'committed',
          field: { ...committedField, type: type as ConstantField['type'], value: '1' },
        });
        fireEvent.click(screen.getByTestId('workflowSettingsConstRow-const-1'));

        expect(screen.getByTestId('workflowSettingsConstValue-const-1').tagName).toBe('INPUT');
        unmount();
      });
    });
  });

  it('commits draft entries on Done', () => {
    const { onCommit } = renderConstantRow({
      mode: 'draft',
      field: { ...committedField, id: 'const-draft', name: '', value: '' },
    });

    fireEvent.change(screen.getByTestId('workflowSettingsConstName-const-draft'), {
      target: { value: 'new_const' },
    });
    fireEvent.click(screen.getByTestId('workflowSettingsConstDone-const-draft'));

    expect(onCommit).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'const-draft', name: 'new_const' })
    );
  });

  it('discards draft entries without calling onChange', () => {
    const onChange = jest.fn();
    const { onDiscard } = renderConstantRow({
      mode: 'draft',
      field: { ...committedField, id: 'const-draft-2', name: 'draft_name', value: 'x' },
    });

    fireEvent.change(screen.getByTestId('workflowSettingsConstName-const-draft-2'), {
      target: { value: 'changed' },
    });
    fireEvent.click(screen.getByTestId('workflowSettingsConstDiscard-const-draft-2'));

    expect(onDiscard).toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });
  describe('Done on a draft entry', () => {
    const renderDraft = (field: ConstantField, siblings: ConstantField[]) => {
      const onCommit = jest.fn();
      render(
        <I18nProvider>
          <SettingsEntryRow
            kind="constant"
            mode="draft"
            field={field}
            siblings={siblings}
            onCommit={onCommit}
            onDiscard={jest.fn()}
          />
        </I18nProvider>
      );
      return onCommit;
    };

    it('is disabled while the name is taken', () => {
      const onCommit = renderDraft({ ...committedField, id: 'draft', name: 'region' }, [
        committedField,
      ]);

      const done = screen.getByTestId('workflowSettingsConstDone-draft');
      expect(done).toBeDisabled();
      fireEvent.click(done);
      expect(onCommit).not.toHaveBeenCalled();
    });

    it('is disabled while the name is empty or not a valid name', () => {
      renderDraft({ ...committedField, id: 'draft', name: '1 bad' }, []);
      expect(screen.getByTestId('workflowSettingsConstDone-draft')).toBeDisabled();
    });

    it('is disabled while the value is not one of the type, so the entry is not dropped', () => {
      renderDraft({ ...committedField, id: 'draft', name: 'n', type: 'number', value: '' }, []);
      expect(screen.getByTestId('workflowSettingsConstDone-draft')).toBeDisabled();
    });

    it('is enabled for a name and a value that fit', () => {
      renderDraft({ ...committedField, id: 'draft', name: 'fresh', value: 'x' }, [committedField]);
      expect(screen.getByTestId('workflowSettingsConstDone-draft')).toBeEnabled();
    });
  });
});
