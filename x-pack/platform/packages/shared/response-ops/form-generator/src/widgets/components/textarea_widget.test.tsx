/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { z } from '@kbn/zod/v4';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import type { FormHook } from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib';
import { Form, useForm } from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib';
import { TextareaWidget } from './textarea_widget';
import { getMeta, setMeta } from '@kbn/connector-specs/src/connector_spec_ui';

const meta = { getMeta, setMeta };

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <IntlProvider locale="en">{children}</IntlProvider>
);

const PEM = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n';

const renderWidget = (schema: z.ZodString) => {
  const forms: FormHook[] = [];
  const TestForm = () => {
    const { form } = useForm();
    forms.push(form);
    return (
      <Form form={form}>
        <TextareaWidget
          meta={meta}
          formConfig={{}}
          path="caCert"
          schema={schema}
          fieldProps={{ label: 'CA certificate', euiFieldProps: {} }}
          fieldConfig={{ validations: [{ validator: () => undefined }] }}
        />
      </Form>
    );
  };
  render(<TestForm />, { wrapper });
  return () => forms[forms.length - 1];
};

describe('TextareaWidget', () => {
  it('renders a textarea with the label', () => {
    renderWidget(z.string());

    expect(screen.getByText('CA certificate')).toBeDefined();
    expect(screen.getByRole('textbox').tagName).toBe('TEXTAREA');
  });

  it('keeps the line breaks of a pasted value', async () => {
    const getForm = renderWidget(z.string());

    fireEvent.change(screen.getByRole('textbox'), { target: { value: PEM } });

    expect(getForm().getFormData()).toEqual({ caCert: PEM });
  });

  it('uses the rows from the widget options', () => {
    renderWidget(z.string().meta({ widget: 'textarea', widgetOptions: { rows: 7 } }));

    expect(screen.getByRole('textbox').getAttribute('rows')).toBe('7');
  });
});
