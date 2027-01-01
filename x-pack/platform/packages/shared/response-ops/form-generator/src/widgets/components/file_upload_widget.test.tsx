/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { z } from '@kbn/zod/v4';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { Form, useForm } from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib';
import { generateFormFields } from '../../form';

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <IntlProvider locale="en">{children}</IntlProvider>
);

const TestForm = ({ schema }: { schema: z.ZodObject<z.ZodRawShape> }) => {
  const { form } = useForm();
  return <Form form={form}>{generateFormFields({ schema })}</Form>;
};

describe('FileUploadWidget', () => {
  it('renders the Optional label for optional fields', () => {
    const schema = z.object({
      caCert: z.string().optional().meta({ widget: 'fileUpload', label: 'CA certificate' }),
    });

    render(<TestForm schema={schema} />, { wrapper });

    expect(screen.getByText('CA certificate')).toBeInTheDocument();
    expect(screen.getByText('Optional')).toBeInTheDocument();
  });

  it('does not render the Optional label for required fields', () => {
    const schema = z.object({
      caCert: z.string().meta({ widget: 'fileUpload', label: 'CA certificate' }),
    });

    render(<TestForm schema={schema} />, { wrapper });

    expect(screen.getByText('CA certificate')).toBeInTheDocument();
    expect(screen.queryByText('Optional')).not.toBeInTheDocument();
  });
});
