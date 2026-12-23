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
import type { JsonModelSchemaType } from '@kbn/workflows/spec/schema/common/json_model_schema';
import { z } from '@kbn/zod/v4';
import type { ResumeExecutionModalProps } from './resume_execution_modal';
import { ResumeExecutionModal } from './resume_execution_modal';

jest.mock('@kbn/code-editor', () => ({
  ...jest.requireActual('@kbn/code-editor'),
  CodeEditor: ({ value, onChange, dataTestSubj }: any) => (
    <textarea
      data-test-subj={dataTestSubj}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

const rawJsonSchema = {
  type: 'object',
  properties: {
    note: { type: 'string', title: 'Note' },
    urgent: { type: 'boolean', title: 'Urgent' },
  },
  required: ['note'],
} as JsonModelSchemaType;

const renderModal = (props: Partial<ResumeExecutionModalProps> = {}) => {
  const onSubmit = jest.fn();
  const { unmount } = render(
    <ResumeExecutionModal
      onClose={jest.fn()}
      onSubmit={onSubmit}
      initialcontextOverride={{
        stepContext: {},
        schema: z.object({ note: z.string(), urgent: z.boolean().optional() }),
        rawJsonSchema,
      }}
      form={{ ui: { note: { 'ui:widget': 'textarea' } } }}
      {...props}
    />,
    { wrapper: I18nProvider }
  );
  return { onSubmit, unmount };
};

const bodyBackground = (): string =>
  getComputedStyle(screen.getByTestId('workflowResumeBody')).backgroundColor;

describe('ResumeExecutionModal as a form', () => {
  it('draws the questions as a form, with the JSON editor one click away', async () => {
    renderModal();

    expect(await screen.findByLabelText('Note')).toBeInstanceOf(HTMLTextAreaElement);
    expect(screen.queryByTestId('workflow-resume-json-editor')).not.toBeInTheDocument();
    expect(screen.getByTestId('workflowResumeViewToggle')).toBeInTheDocument();
  });

  it('keeps the Form / JSON switch in the header, beside the title', async () => {
    renderModal();
    await screen.findByLabelText('Note');

    const toggle = screen.getByTestId('workflowResumeViewToggle');

    expect(screen.getByTestId('workflowResumeHeader')).toContainElement(toggle);
    expect(screen.getByTestId('workflowResumeBody')).not.toContainElement(toggle);
  });

  it('lays the form straight on the body, with no panel around it', async () => {
    renderModal();
    await screen.findByLabelText('Note');

    expect(screen.getByTestId('workflowResumeForm').firstElementChild?.tagName).toBe('FORM');
  });

  it('draws the form on a different background than the JSON editor', async () => {
    renderModal();
    await screen.findByLabelText('Note');
    const formBackground = bodyBackground();

    fireEvent.click(screen.getByTestId('workflowResumeViewJson'));

    expect(formBackground).not.toBe('');
    expect(bodyBackground()).not.toBe('');
    expect(bodyBackground()).not.toBe(formBackground);
  });

  it('sends the typed answers when the footer button is pressed', async () => {
    const { onSubmit } = renderModal();
    fireEvent.change(await screen.findByLabelText('Note'), { target: { value: 'Restarted it' } });

    fireEvent.click(screen.getByTestId('workflowSubmitResume'));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith({ stepInputs: { note: 'Restarted it' } });
  });

  it('sends false for a required yes/no left as it is, without a required error', async () => {
    const { onSubmit } = renderModal({
      initialcontextOverride: {
        stepContext: {},
        schema: z.object({ urgent: z.boolean() }),
        rawJsonSchema: {
          type: 'object',
          properties: { urgent: { type: 'boolean', title: 'Urgent' } },
          required: ['urgent'],
        } as JsonModelSchemaType,
      },
      form: { ui: { urgent: { 'ui:widget': 'toggle' } } },
    });
    await screen.findByLabelText('Urgent');

    fireEvent.click(screen.getByTestId('workflowSubmitResume'));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ stepInputs: { urgent: false } }));
    expect(screen.queryByText('This field is required')).not.toBeInTheDocument();
  });

  it('does not send an answer that leaves a required question empty, and says so', async () => {
    const { onSubmit } = renderModal();
    await screen.findByLabelText('Note');

    fireEvent.click(screen.getByTestId('workflowSubmitResume'));

    expect(await screen.findByText('This field is required')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('keeps the footer button enabled in the form while the answers are incomplete, but not in the JSON view', async () => {
    renderModal();
    await screen.findByLabelText('Note');

    // The form says what is missing when it is submitted; only the JSON view is gated on validity.
    expect(screen.getByTestId('workflowSubmitResume')).toBeEnabled();

    fireEvent.click(screen.getByTestId('workflowResumeViewJson'));

    expect(screen.getByTestId('workflowSubmitResume')).toBeDisabled();
  });

  it('carries the answer to the JSON editor and back', async () => {
    const { onSubmit } = renderModal();
    fireEvent.change(await screen.findByLabelText('Note'), { target: { value: 'First' } });

    fireEvent.click(screen.getByTestId('workflowResumeViewJson'));
    const editor = screen.getByTestId('workflow-resume-json-editor') as HTMLTextAreaElement;
    expect(JSON.parse(editor.value)).toEqual({ note: 'First' });

    fireEvent.change(editor, { target: { value: '{"note":"Second","urgent":true}' } });
    fireEvent.click(screen.getByTestId('workflowResumeViewForm'));

    expect(await screen.findByDisplayValue('Second')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('workflowSubmitResume'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit).toHaveBeenCalledWith({ stepInputs: { note: 'Second', urgent: true } });
  });

  it('keeps the JSON sample when the form was only looked at', () => {
    renderModal({
      initialcontextOverride: {
        stepContext: { inputs: { note: 'sample' } },
        schema: z.object({ note: z.string() }),
        rawJsonSchema,
      },
    });
    fireEvent.click(screen.getByTestId('workflowResumeViewJson'));

    const editor = screen.getByTestId('workflow-resume-json-editor') as HTMLTextAreaElement;
    expect(JSON.parse(editor.value)).toEqual({ inputs: { note: 'sample' } });
  });

  it('keeps the form view out of reach while the JSON is not an object', () => {
    renderModal();
    fireEvent.click(screen.getByTestId('workflowResumeViewJson'));

    fireEvent.change(screen.getByTestId('workflow-resume-json-editor'), {
      target: { value: '{bad json' },
    });

    expect(screen.getByTestId('workflowResumeViewForm')).toBeDisabled();
  });

  it('is the JSON editor when no form is asked for, as the manual run modal needs', () => {
    renderModal({ form: undefined });

    expect(screen.getByTestId('workflow-resume-json-editor')).toBeInTheDocument();
    expect(screen.queryByTestId('workflowResumeViewToggle')).not.toBeInTheDocument();
  });

  it('keeps the body of the JSON editor the same when no form is asked for', () => {
    const { unmount } = renderModal();
    fireEvent.click(screen.getByTestId('workflowResumeViewJson'));
    const jsonViewBackground = bodyBackground();
    unmount();

    renderModal({ form: undefined });

    expect(jsonViewBackground).not.toBe('');
    expect(bodyBackground()).toBe(jsonViewBackground);
  });
});
