/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { I18nProvider } from '@kbn/i18n-react';
import type { PageInputs } from '@kbn/workflows/spec/schema/triggers/page_trigger_schema';
import { WorkflowForm } from './lazy_workflow_form';
import type { WorkflowFormProps } from './workflow_form';

const schema = {
  properties: {
    severity: { type: 'string', title: 'Severity', enum: ['low', 'high'] },
    notes: { type: 'string', title: 'Analyst notes' },
  },
  required: ['severity'],
} as PageInputs;

const renderForm = (props: Partial<WorkflowFormProps> = {}) => {
  const onChange = jest.fn();
  const onSubmit = jest.fn();
  render(
    <I18nProvider>
      <WorkflowForm
        schema={schema}
        formData={{}}
        onChange={onChange}
        onSubmit={onSubmit}
        {...props}
      />
    </I18nProvider>
  );
  return { onChange, onSubmit };
};

describe('WorkflowForm', () => {
  it('draws one field per question, with the required mark', async () => {
    renderForm();

    expect(await screen.findByText('Severity')).toBeInTheDocument();
    expect(screen.getByText('Analyst notes')).toBeInTheDocument();
    expect(screen.getByText('Required')).toBeInTheDocument();
  });

  it('uses the ui hint to pick the widget', async () => {
    renderForm({ ui: { notes: { 'ui:widget': 'textarea' } } });

    expect(await screen.findByLabelText('Analyst notes')).toBeInstanceOf(HTMLTextAreaElement);
  });

  it('reports the typed value', async () => {
    const { onChange } = renderForm({ ui: { notes: { 'ui:widget': 'textarea' } } });

    fireEvent.change(await screen.findByLabelText('Analyst notes'), {
      target: { value: 'same burst as Tuesday' },
    });

    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ notes: 'same burst as Tuesday' })
    );
  });

  it('does not submit while a required answer is missing, and says so under the field', async () => {
    const { onSubmit } = renderForm({ formId: 'answer-form' });
    await screen.findByText('Severity');

    fireEvent.submit(document.getElementById('answer-form') as HTMLFormElement);

    expect(onSubmit).not.toHaveBeenCalled();
    expect(await screen.findByText('This field is required')).toBeInTheDocument();
  });

  it('submits the validated values', async () => {
    const { onSubmit } = renderForm({ formData: { severity: 'high' }, formId: 'answer-form' });
    await screen.findByText('Severity');

    fireEvent.submit(document.getElementById('answer-form') as HTMLFormElement);

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ severity: 'high' }))
    );
  });

  it('shows a disabled submit button in a preview', async () => {
    renderForm({ isPreview: true });

    expect(await screen.findByRole('button', { name: 'Submit' })).toBeDisabled();
  });

  it('shows an enabled submit button by default', async () => {
    renderForm();

    expect(await screen.findByRole('button', { name: 'Submit' })).toBeEnabled();
  });

  it('hides its own submit button for a host that renders its own', async () => {
    renderForm({ hideSubmit: true });
    await screen.findByText('Severity');

    expect(screen.queryByRole('button', { name: 'Submit' })).not.toBeInTheDocument();
  });
});
