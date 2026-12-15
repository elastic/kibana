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
import { getMeta, setMeta } from '@kbn/connector-specs/src/connector_spec_ui';
import { LaunchLinkTextWidget } from './launch_link_text_widget';

const meta = { getMeta, setMeta };

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <IntlProvider locale="en">{children}</IntlProvider>
);

const TestFormWrapper = ({ children }: { children: React.ReactNode }) => {
  const { form } = useForm();
  return <Form form={form}>{children}</Form>;
};

const renderWidget = (schema: z.ZodString, disabled = false) =>
  render(
    <TestFormWrapper>
      <LaunchLinkTextWidget
        meta={meta}
        formConfig={{ disabled }}
        path="secrets.roleArn"
        schema={schema}
        fieldProps={{
          label: 'Role ARN',
          euiFieldProps: { 'data-test-subj': 'generator-field-secrets-roleArn' },
        }}
        fieldConfig={{ validations: [{ validator: () => undefined }] }}
      />
    </TestFormWrapper>,
    { wrapper }
  );

describe('LaunchLinkTextWidget', () => {
  it('renders a link button that opens launchUrl in a new tab, above the text field', () => {
    renderWidget(
      z.string().meta({
        launchUrl: 'https://console.aws.amazon.com/cloudformation/home#/stacks/quickcreate?x=1',
        launchLabel: 'Launch CloudFormation',
      })
    );

    const button = screen.getByTestId('generator-launch-link-secrets-roleArn');
    expect(button).toHaveTextContent('Launch CloudFormation');
    expect(button).toHaveAttribute(
      'href',
      'https://console.aws.amazon.com/cloudformation/home#/stacks/quickcreate?x=1'
    );
    expect(button).toHaveAttribute('target', '_blank');
    expect(button).toHaveAttribute('rel', expect.stringContaining('noopener'));
    expect(screen.getByText('Role ARN')).toBeInTheDocument();
    expect(screen.getByTestId('generator-field-secrets-roleArn')).toBeInTheDocument();
  });

  it('falls back to a default label when launchLabel is missing', () => {
    renderWidget(z.string().meta({ launchUrl: 'https://example.com/setup' }));
    expect(screen.getByTestId('generator-launch-link-secrets-roleArn')).toHaveTextContent(
      'Open setup page'
    );
  });

  it('renders only the text field when there is no launchUrl', () => {
    renderWidget(z.string().meta({ launchLabel: 'Launch CloudFormation' }));
    expect(screen.queryByTestId('generator-launch-link-secrets-roleArn')).not.toBeInTheDocument();
    expect(screen.getByTestId('generator-field-secrets-roleArn')).toBeInTheDocument();
  });

  it('disables the button when the form is disabled', () => {
    renderWidget(z.string().meta({ launchUrl: 'https://example.com/setup' }), true);
    expect(screen.getByTestId('generator-launch-link-secrets-roleArn')).toBeDisabled();
  });
});
