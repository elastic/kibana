/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { z } from '@kbn/zod/v4';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import type { FormHook } from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib';
import { Form, useForm } from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib';
import { KeyValueWidget } from './key_value_widget';
import { getMeta, setMeta } from '../../schema_connector_metadata';

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <IntlProvider locale="en">{children}</IntlProvider>
);

const renderWidget = ({
  defaultValue,
  sensitive = true,
  disabled = false,
}: {
  defaultValue?: Record<string, string>;
  sensitive?: boolean;
  disabled?: boolean;
}) => {
  const schema = z.record(z.string(), z.string());
  setMeta(schema, { widget: 'keyValue', sensitive, label: 'Headers' });
  let formRef: FormHook | undefined;

  const TestForm = () => {
    const { form } = useForm({ defaultValue: defaultValue ? { headers: defaultValue } : {} });
    formRef = form;
    return (
      <Form form={form}>
        <KeyValueWidget
          meta={{ getMeta, setMeta }}
          formConfig={{ disabled }}
          path="headers"
          schema={schema}
          fieldProps={{ euiFieldProps: {} }}
          fieldConfig={{ label: 'Headers', validations: [{ validator: () => undefined }] }}
        />
      </Form>
    );
  };
  render(<TestForm />, { wrapper });
  return {
    getValue: () => formRef?.getFormData().headers,
    validate: () => formRef?.validate(),
  };
};

describe('KeyValueWidget', () => {
  it('writes the rows to the field as a record', async () => {
    const { getValue } = renderWidget({});

    await userEvent.click(screen.getByTestId('headers-add'));
    await userEvent.type(screen.getByTestId('headers-key-0'), 'X-Api-Key');
    await userEvent.type(screen.getByTestId('headers-value-0'), 'abc');
    await userEvent.click(screen.getByTestId('headers-add'));
    await userEvent.type(screen.getByTestId('headers-key-1'), 'X-Tenant');
    await userEvent.type(screen.getByTestId('headers-value-1'), 'acme');

    expect(getValue()).toEqual({ 'X-Api-Key': 'abc', 'X-Tenant': 'acme' });
  });

  it('starts from the existing record and removes a row', async () => {
    const { getValue } = renderWidget({ defaultValue: { a: '1', b: '2' } });

    expect(screen.getByTestId('headers-key-0')).toHaveValue('a');
    await userEvent.click(screen.getByTestId('headers-remove-0'));

    expect(getValue()).toEqual({ b: '2' });
  });

  it('flags a duplicate key and blocks saving', async () => {
    const { validate } = renderWidget({ defaultValue: { a: '1' } });

    await userEvent.click(screen.getByTestId('headers-add'));
    await userEvent.type(screen.getByTestId('headers-key-1'), 'a');

    expect(await screen.findAllByText('Keys must be unique')).not.toHaveLength(0);
    await act(async () => {
      expect(await validate()).toBe(false);
    });
  });

  it('masks values for a sensitive schema', () => {
    renderWidget({ defaultValue: { a: '1' }, sensitive: true });
    expect(screen.getByTestId('headers-value-0')).toHaveAttribute('type', 'password');
  });
});
