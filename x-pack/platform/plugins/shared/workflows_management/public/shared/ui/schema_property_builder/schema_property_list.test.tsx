/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { applyAnswerType, createEmptyQuestion } from './form_definition_model';
import { SchemaPropertyList } from './schema_property_list';
import { createEmptySchemaProperty } from './schema_property_model';
import { TestProvider } from '../../mocks/test_providers';

const nested = createEmptySchemaProperty({ id: 'child', name: 'city' });
const address = createEmptySchemaProperty({
  id: 'address',
  name: 'address',
  type: 'object',
  properties: [nested],
});

const renderList = (props: Partial<React.ComponentProps<typeof SchemaPropertyList>> = {}) =>
  render(
    <TestProvider>
      <SchemaPropertyList properties={[address]} onChange={jest.fn()} {...props} />
    </TestProvider>
  );

describe('SchemaPropertyList', () => {
  describe('when editable', () => {
    it('offers add and remove controls and enabled inputs', () => {
      renderList();

      expect(screen.getByTestId('schemaProperty-add')).toBeEnabled();
      expect(screen.getByTestId('schemaProperty-remove-address')).toBeEnabled();
      expect(screen.getByTestId('schemaProperty-name-address')).toBeEnabled();
      expect(screen.getByTestId('schemaProperty-type-address')).toBeEnabled();
    });
  });

  describe('when read-only', () => {
    it('shows the properties but no way to add or remove one', () => {
      renderList({ readOnly: true });

      expect(screen.getByTestId('schemaProperty-name-address')).toHaveValue('address');
      expect(screen.queryByTestId('schemaProperty-add')).not.toBeInTheDocument();
      expect(screen.queryByTestId('schemaProperty-remove-address')).not.toBeInTheDocument();
    });

    it('disables every input, including those of a nested object', () => {
      renderList({ readOnly: true });

      expect(screen.getByTestId('schemaProperty-name-address')).toBeDisabled();
      expect(screen.getByTestId('schemaProperty-type-address')).toBeDisabled();
      expect(screen.getByTestId('schemaProperty-description-address')).toBeDisabled();
      expect(screen.getByTestId('schemaProperty-props-name-child')).toBeDisabled();
    });

    it('hides the nested list controls too', () => {
      renderList({ readOnly: true });

      expect(screen.queryByTestId('schemaProperty-props-add')).not.toBeInTheDocument();
      expect(screen.queryByTestId('schemaProperty-props-remove-child')).not.toBeInTheDocument();
    });

    it('offers no add control on an empty list', () => {
      renderList({ readOnly: true, properties: [] });

      expect(screen.getByTestId('schemaProperty-empty')).toBeInTheDocument();
      expect(screen.queryByTestId('schemaProperty-add')).not.toBeInTheDocument();
    });
  });

  it('drops the union of item types a legacy array input had once an item type is chosen', async () => {
    const onChange = jest.fn();
    const ids = createEmptySchemaProperty({
      id: 'ids',
      name: 'ids',
      type: 'array',
      itemType: 'string',
      itemSchema: { anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }] },
    });
    renderList({ properties: [ids], onChange });

    await userEvent.selectOptions(screen.getByTestId('schemaProperty-itemType-ids'), 'number');

    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'ids', itemType: 'number', itemSchema: undefined }),
    ]);
  });

  describe('required and default', () => {
    const host = createEmptySchemaProperty({ id: 'host', name: 'host' });

    it('toggles required without touching the default', async () => {
      const onChange = jest.fn();
      renderList({
        properties: [{ ...host, hasDefault: true, defaultValue: 'a' }],
        onChange,
      });

      await userEvent.click(screen.getByTestId('schemaProperty-required-host'));

      expect(onChange).toHaveBeenCalledWith([
        expect.objectContaining({ required: true, hasDefault: true, defaultValue: 'a' }),
      ]);
    });

    it('explains Required in an info icon, and a click on it does not toggle the checkbox', async () => {
      const onChange = jest.fn();
      renderList({ properties: [host], onChange });

      expect(screen.queryByText(/the caller must provide/i)).not.toBeInTheDocument();
      await userEvent.click(screen.getByTestId('schemaProperty-requiredInfo-host'));

      expect(onChange).not.toHaveBeenCalled();
    });

    it('offers no default text until the default is enabled, and enabling starts it empty', async () => {
      const onChange = jest.fn();
      renderList({ properties: [host], onChange });

      expect(screen.queryByTestId('schemaProperty-default-host')).not.toBeInTheDocument();
      await userEvent.click(screen.getByTestId('schemaProperty-hasDefault-host'));

      expect(onChange).toHaveBeenCalledWith([
        expect.objectContaining({ hasDefault: true, defaultValue: '' }),
      ]);
    });

    it('hides the default text when the default is disabled, but keeps the text in the field', async () => {
      const onChange = jest.fn();
      renderList({ properties: [{ ...host, hasDefault: true, defaultValue: 'a' }], onChange });

      await userEvent.click(screen.getByTestId('schemaProperty-hasDefault-host'));

      expect(onChange).toHaveBeenCalledWith([
        expect.objectContaining({ hasDefault: false, defaultValue: 'a' }),
      ]);
    });

    it('takes a default over several lines, such as an ES|QL query', async () => {
      const onChange = jest.fn();
      const query = 'FROM a\n| WHERE b\n| LIMIT 1';
      renderList({ properties: [{ ...host, hasDefault: true, defaultValue: query }], onChange });

      const textbox = screen.getByTestId('schemaProperty-default-host');

      expect(textbox.tagName).toBe('TEXTAREA');
      expect(textbox).toHaveValue(query);
      expect(textbox).toHaveAttribute('rows', '3');
    });

    it('edits the default text once enabled', async () => {
      const onChange = jest.fn();
      renderList({ properties: [{ ...host, hasDefault: true }], onChange });

      await userEvent.type(screen.getByTestId('schemaProperty-default-host'), 'x');

      expect(onChange).toHaveBeenCalledWith([expect.objectContaining({ defaultValue: 'x' })]);
    });
  });

  it('still offers add on an empty editable list', () => {
    renderList({ properties: [] });

    expect(screen.getByTestId('schemaProperty-add')).toBeInTheDocument();
  });
  describe('adding a property', () => {
    it('names it after the first unused number, not after the length of the list', async () => {
      const onChange = jest.fn();
      renderList({
        properties: [createEmptySchemaProperty({ id: 'b', name: 'input_2' })],
        onChange,
      });

      await userEvent.click(screen.getByTestId('schemaProperty-add'));

      const next = onChange.mock.calls.at(-1)?.[0] as Array<{ name: string }>;
      expect(next.map((property) => property.name)).toEqual(['input_2', 'input_1']);
    });
  });

  describe('renaming a property', () => {
    const host = createEmptySchemaProperty({ id: 'host', name: 'host' });

    it('is applied as it is typed when no step refers to it', () => {
      const onChange = jest.fn();
      renderList({ properties: [host], onChange, findReferencingSteps: () => [] });

      fireEvent.change(screen.getByTestId('schemaProperty-name-host'), {
        target: { value: 'hostname' },
      });

      expect(onChange).toHaveBeenLastCalledWith([expect.objectContaining({ name: 'hostname' })]);
    });

    it('asks once, when the name is left, if a step refers to it, not on every key', () => {
      const onChange = jest.fn();
      renderList({ properties: [host], onChange, findReferencingSteps: () => ['notify'] });
      const name = screen.getByTestId('schemaProperty-name-host');

      fireEvent.change(name, { target: { value: 'hostn' } });
      fireEvent.change(name, { target: { value: 'hostname' } });
      expect(screen.queryByText('Rename input?')).not.toBeInTheDocument();
      expect(onChange).not.toHaveBeenCalled();

      fireEvent.blur(name);
      expect(screen.getAllByText('Rename input?')).toHaveLength(1);
    });
  });

  describe('allowed values', () => {
    const StatefulList = ({ onChange }: { onChange: jest.Mock }) => {
      const [properties, setProperties] = React.useState([
        createEmptySchemaProperty({ id: 'env', name: 'env' }),
      ]);
      return (
        <TestProvider>
          <SchemaPropertyList
            properties={properties}
            onChange={(next) => {
              onChange(next);
              setProperties([...next]);
            }}
          />
        </TestProvider>
      );
    };

    it('keeps the comma and the space while the next value is being typed', async () => {
      const onChange = jest.fn();
      render(<StatefulList onChange={onChange} />);
      const input = screen.getByTestId('schemaProperty-allowed-env');

      await userEvent.type(input, 'dev, ');
      expect(input).toHaveValue('dev, ');

      await userEvent.type(input, 'prod');
      expect(input).toHaveValue('dev, prod');
      expect(onChange).toHaveBeenLastCalledWith([
        expect.objectContaining({ allowedValues: ['dev', 'prod'] }),
      ]);
    });

    it('shows the values as a clean list once the field is left', async () => {
      render(<StatefulList onChange={jest.fn()} />);
      const input = screen.getByTestId('schemaProperty-allowed-env');

      await userEvent.type(input, 'dev,   prod,');
      await userEvent.tab();

      expect(input).toHaveValue('dev, prod');
    });

    it('shows the values the property gets from outside, such as after a type change', async () => {
      const { rerender } = render(
        <TestProvider>
          <SchemaPropertyList
            properties={[
              createEmptySchemaProperty({ id: 'env', name: 'env', allowedValues: ['a'] }),
            ]}
            onChange={jest.fn()}
          />
        </TestProvider>
      );
      expect(screen.getByTestId('schemaProperty-allowed-env')).toHaveValue('a');

      rerender(
        <TestProvider>
          <SchemaPropertyList
            properties={[
              createEmptySchemaProperty({ id: 'env', name: 'env', allowedValues: ['x', 'y'] }),
            ]}
            onChange={jest.fn()}
          />
        </TestProvider>
      );
      expect(screen.getByTestId('schemaProperty-allowed-env')).toHaveValue('x, y');
    });
  });

  describe('in form mode', () => {
    const host = createEmptyQuestion({ id: 'host', name: 'host', title: 'Host' });

    const renderForm = (onChange = jest.fn(), properties = [host]) => {
      render(
        <TestProvider>
          <SchemaPropertyList mode="form" properties={properties} onChange={onChange} />
        </TestProvider>
      );
      return onChange;
    };

    it('shows the label and the answer type, not the schema type', () => {
      renderForm();

      expect(screen.getByTestId('schemaProperty-label-host')).toHaveValue('Host');
      expect(screen.getByTestId('schemaProperty-answer-host')).toHaveValue('short_text');
      expect(screen.queryByTestId('schemaProperty-type-host')).not.toBeInTheDocument();
      expect(screen.queryByTestId('schemaProperty-hasDefault-host')).not.toBeInTheDocument();
    });

    it('names a new question as it is labelled', async () => {
      const onChange = renderForm(jest.fn(), [
        createEmptyQuestion({ id: 'q', name: 'question_1' }),
      ]);
      // The name stands in for a label that was never written, so the first label renames it.
      fireEvent.change(screen.getByTestId('schemaProperty-label-q'), {
        target: { value: 'Which host?' },
      });

      expect(onChange).toHaveBeenCalledWith([
        expect.objectContaining({ title: 'Which host?', name: 'which_host' }),
      ]);
    });

    it('gives a label with no Latin letters or digits a placeholder name, so the question is kept', () => {
      const onChange = renderForm(jest.fn(), [
        createEmptyQuestion({ id: 'q', name: 'question_1' }),
        createEmptyQuestion({ id: 'r', name: 'question_2' }),
      ]);
      fireEvent.change(screen.getByTestId('schemaProperty-label-q'), {
        target: { value: '日本語' },
      });

      expect(onChange).toHaveBeenCalledWith([
        expect.objectContaining({ title: '日本語', name: 'question_1' }),
        expect.objectContaining({ id: 'r' }),
      ]);
    });

    it('keeps the name of an answer that steps read when the label changes', () => {
      const findReferencingSteps = jest.fn(() => ['notify']);
      const onChange = jest.fn();
      render(
        <TestProvider>
          <SchemaPropertyList
            mode="form"
            properties={[
              createEmptyQuestion({ id: 'q', name: 'which_host', title: 'Which host?' }),
            ]}
            onChange={onChange}
            findReferencingSteps={findReferencingSteps}
          />
        </TestProvider>
      );
      fireEvent.change(screen.getByTestId('schemaProperty-label-q'), {
        target: { value: 'Which hosts?' },
      });

      expect(findReferencingSteps).toHaveBeenCalledWith('which_host');
      expect(onChange).toHaveBeenCalledWith([
        expect.objectContaining({ title: 'Which hosts?', name: 'which_host' }),
      ]);
    });

    it('keeps a name that was edited by hand when the label changes', () => {
      const onChange = renderForm(jest.fn(), [
        createEmptyQuestion({ id: 'q', name: 'target', title: 'Host' }),
      ]);
      fireEvent.change(screen.getByTestId('schemaProperty-label-q'), {
        target: { value: 'Which host?' },
      });

      expect(onChange).toHaveBeenCalledWith([
        expect.objectContaining({ title: 'Which host?', name: 'target' }),
      ]);
    });

    it('changing the answer to Yes / No writes a boolean with a toggle', async () => {
      const onChange = renderForm();
      await userEvent.selectOptions(screen.getByTestId('schemaProperty-answer-host'), 'yes_no');

      expect(onChange).toHaveBeenCalledWith([
        expect.objectContaining({ type: 'boolean', ui: { 'ui:widget': 'toggle' } }),
      ]);
    });

    it('asks for choices and how to show them on a single choice', () => {
      renderForm(jest.fn(), [applyAnswerType(host, 'single_choice')]);

      expect(screen.getByTestId('schemaProperty-choices-host')).toHaveTextContent('Option 1');
      expect(screen.getByTestId('schemaProperty-choices-host')).toHaveTextContent('Option 2');
      expect(screen.getByTestId('schemaProperty-showAs-host')).toBeInTheDocument();
    });

    it('adds a choice from what is typed, and picks the default among the choices', async () => {
      const onChange = renderForm(jest.fn(), [applyAnswerType(host, 'single_choice')]);

      await userEvent.type(
        within(screen.getByTestId('schemaProperty-choices-host')).getByRole('combobox'),
        'Option 3{Enter}'
      );
      expect(onChange).toHaveBeenLastCalledWith([
        expect.objectContaining({ allowedValues: ['Option 1', 'Option 2', 'Option 3'] }),
      ]);

      await userEvent.selectOptions(screen.getByTestId('schemaProperty-default-host'), 'Option 2');
      expect(onChange).toHaveBeenLastCalledWith([
        expect.objectContaining({ hasDefault: true, defaultValue: 'Option 2' }),
      ]);
    });

    it('shows the answer name as a field, and keeps the help text behind a button', async () => {
      renderForm();

      expect(screen.getByTestId('schemaProperty-name-host')).toHaveValue('host');

      expect(screen.queryByTestId('schemaProperty-description-host')).not.toBeInTheDocument();
      await userEvent.click(screen.getByTestId('schemaProperty-addDescription-host'));
      expect(screen.getByTestId('schemaProperty-description-host')).toBeInTheDocument();
    });

    it('starts every question closed, except one that has no label yet', () => {
      const second = createEmptyQuestion({ id: 'port', name: 'port', title: 'Port' });
      const unlabelled = createEmptyQuestion({ id: 'new', name: 'new', title: '' });
      renderForm(jest.fn(), [host, second, unlabelled]);

      const isOpen = (id: string) =>
        within(screen.getByTestId(`schemaProperty-row-${id}`))
          .queryAllByRole('button', { expanded: true })
          .some((button) => button.classList.contains('euiAccordion__button'));
      expect(isOpen('host')).toBe(false);
      expect(isOpen('port')).toBe(false);
      expect(isOpen('new')).toBe(true);
    });

    it('takes the help text away again, and clears what was typed in it', async () => {
      const onChange = renderForm(jest.fn(), [{ ...host, description: 'Be brief' }]);
      expect(screen.getByTestId('schemaProperty-description-host')).toHaveValue('Be brief');

      await userEvent.click(screen.getByTestId('schemaProperty-removeDescription-host'));

      expect(onChange).toHaveBeenLastCalledWith([expect.objectContaining({ description: '' })]);
    });

    it('removes the help text with an icon button that is named for what it removes', () => {
      renderForm(jest.fn(), [{ ...host, description: 'Be brief' }]);

      const remove = screen.getByRole('button', { name: 'Remove help text' });

      expect(remove).toHaveAttribute('data-test-subj', 'schemaProperty-removeDescription-host');
      expect(remove).not.toHaveTextContent('Remove help text');
    });

    it('puts the remove button next to the help text input, not in the label row', () => {
      renderForm(jest.fn(), [{ ...host, description: 'Be brief' }]);

      const remove = screen.getByTestId('schemaProperty-removeDescription-host');
      const input = screen.getByTestId('schemaProperty-description-host');
      const label = screen.getByText('Help text');

      expect(label).not.toContainElement(remove);
      expect(label.parentElement).not.toContainElement(remove);
      // They share a row (the flex group), one item each.
      const rowOf = (element: HTMLElement) =>
        element.closest('[class*="euiFlexItem"]')?.parentElement;
      expect(rowOf(remove)).toBeTruthy();
      expect(rowOf(remove)).toBe(rowOf(input));
      // The label still names the input, not the row around it.
      expect(screen.getByLabelText('Help text')).toBe(input);
    });

    it('goes back to the button when the help text of a question that had none is removed', async () => {
      renderForm();
      await userEvent.click(screen.getByTestId('schemaProperty-addDescription-host'));
      await userEvent.click(screen.getByTestId('schemaProperty-removeDescription-host'));

      expect(screen.queryByTestId('schemaProperty-description-host')).not.toBeInTheDocument();
      expect(screen.getByTestId('schemaProperty-addDescription-host')).toBeInTheDocument();
    });

    describe('when steps read an answer', () => {
      const renderReferenced = () => {
        const onChange = jest.fn();
        render(
          <TestProvider>
            <SchemaPropertyList
              mode="form"
              properties={[{ ...host, name: 'which_host', title: 'Which host?' }]}
              onChange={onChange}
              findReferencingSteps={() => ['echo']}
            />
          </TestProvider>
        );
        return onChange;
      };

      it('asks about deleting the question by its label', () => {
        const onChange = renderReferenced();

        fireEvent.click(screen.getByTestId('schemaProperty-remove-host'));

        expect(screen.getByText('Delete question “Which host?”?')).toBeInTheDocument();
        expect(screen.getByRole('alertdialog')).toHaveTextContent(
          'Its answer is used by: echo. Deleting it may break those steps.'
        );
        expect(onChange).not.toHaveBeenCalled();
      });

      it('asks about renaming the answer, and names it', () => {
        renderReferenced();
        const name = screen.getByTestId('schemaProperty-name-host');

        fireEvent.change(name, { target: { value: 'target' } });
        fireEvent.blur(name);

        expect(screen.getByText('Rename question?')).toBeInTheDocument();
        expect(screen.getByRole('alertdialog')).toHaveTextContent(
          'Its answer “which_host” is used by: echo. Update those steps after renaming.'
        );
      });
    });

    describe('steps that read the columns of a group', () => {
      const city = createEmptyQuestion({ id: 'city', name: 'city', title: 'City' });
      const contact = {
        ...applyAnswerType(
          createEmptyQuestion({ id: 'contact', name: 'contact', title: 'Contact' }),
          'group'
        ),
        properties: [city],
      };

      const renderGroup = (findReferencingSteps: (name: string) => string[]) => {
        const onChange = jest.fn();
        render(
          <TestProvider>
            <SchemaPropertyList
              mode="form"
              properties={[contact]}
              onChange={onChange}
              findReferencingSteps={findReferencingSteps}
            />
          </TestProvider>
        );
        fireEvent.change(screen.getByTestId('schemaProperty-columns-label-city'), {
          target: { value: 'Town' },
        });
        return onChange;
      };

      const columnNamed = (name: string) => [
        expect.objectContaining({ properties: [expect.objectContaining({ name })] }),
      ];

      it('asks for the column by its path, and keeps its name when a step reads it', () => {
        const findReferencingSteps = jest.fn((name: string) =>
          name === 'contact.city' ? ['notify'] : []
        );
        const onChange = renderGroup(findReferencingSteps);

        expect(findReferencingSteps).toHaveBeenCalledWith('contact.city');
        expect(onChange).toHaveBeenLastCalledWith(columnNamed('city'));
      });

      it('lets the name follow the label of a column no step reads', () => {
        expect(renderGroup(() => [])).toHaveBeenLastCalledWith(columnNamed('town'));
      });

      it('does not look up the columns of a list: their rows have no plain path', () => {
        const findReferencingSteps = jest.fn(() => ['notify']);
        const onChange = jest.fn();
        render(
          <TestProvider>
            <SchemaPropertyList
              mode="form"
              properties={[{ ...applyAnswerType(contact, 'list'), itemProperties: [city] }]}
              onChange={onChange}
              findReferencingSteps={findReferencingSteps}
            />
          </TestProvider>
        );
        fireEvent.change(screen.getByTestId('schemaProperty-columns-label-city'), {
          target: { value: 'Town' },
        });

        expect(findReferencingSteps).not.toHaveBeenCalled();
      });
    });

    it('lists the columns of a list of records, and offers only plain answers there', () => {
      renderForm(jest.fn(), [
        {
          ...applyAnswerType(host, 'list'),
          itemProperties: [createEmptyQuestion({ id: 'sku', name: 'sku' })],
        },
      ]);

      const options = within(screen.getByTestId('schemaProperty-columns-answer-sku'))
        .getAllByRole('option')
        .map((option) => option.getAttribute('value'));
      expect(options).toEqual(['short_text', 'number', 'yes_no', 'single_choice', 'date']);
    });
  });
});
