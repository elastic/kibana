/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Form, useForm } from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib';

import { renderWithTestingProviders } from '../../common/mock';
import { ObservableValueField } from './builder';

const TestForm: React.FC<{ typeKey: string; typeLabel?: string }> = ({ typeKey, typeLabel }) => {
  const { form } = useForm({ defaultValue: { value: '' }, options: { stripEmptyFields: false } });

  return (
    <Form form={form}>
      <ObservableValueField typeKey={typeKey} typeLabel={typeLabel} />
      <button type="button" onClick={() => form.submit()}>
        {'submit'}
      </button>
    </Form>
  );
};

describe('ObservableValueField', () => {
  it('names a custom type in the error of an invalid value', async () => {
    renderWithTestingProviders(<TestForm typeKey="employee-id" typeLabel="Employee ID" />);

    await userEvent.type(screen.getByTestId('observable-value-field'), 'bad value!');
    await userEvent.click(screen.getByText('submit'));

    expect(
      await screen.findByText("This value doesn't match the expected format for Employee ID.")
    ).toBeInTheDocument();
  });
});
