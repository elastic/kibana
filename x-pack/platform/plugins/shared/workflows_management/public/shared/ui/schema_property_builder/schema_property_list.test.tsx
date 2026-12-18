/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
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
});
