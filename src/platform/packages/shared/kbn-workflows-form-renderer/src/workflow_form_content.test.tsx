/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { I18nProvider } from '@kbn/i18n-react';
import type {
  FormInputs,
  FormUiWidget,
} from '@kbn/workflows/spec/schema/triggers/form_trigger_schema';
import type { WorkflowFormProps } from './workflow_form_content';
import { WorkflowFormContent } from './workflow_form_content';

const schema = {
  properties: {
    severity: { type: 'string', title: 'Severity', enum: ['low', 'high'] },
    notes: { type: 'string', title: 'Analyst notes' },
  },
  required: ['severity'],
} as FormInputs;

const renderForm = (props: Partial<WorkflowFormProps> = {}) => {
  const onChange = jest.fn();
  const onSubmit = jest.fn();
  render(
    <I18nProvider>
      <WorkflowFormContent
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

describe('WorkflowFormContent', () => {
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

  it('redraws a choice when only its widget changes', async () => {
    const props: WorkflowFormProps = {
      schema,
      formData: {},
      onChange: jest.fn(),
      ui: { severity: { 'ui:widget': 'radio' } },
    };
    const { rerender } = render(
      <I18nProvider>
        <WorkflowFormContent {...props} />
      </I18nProvider>
    );
    expect(await screen.findAllByRole('radio')).toHaveLength(2);

    rerender(
      <I18nProvider>
        <WorkflowFormContent {...props} ui={undefined} />
      </I18nProvider>
    );

    await waitFor(() => expect(screen.queryAllByRole('radio')).toHaveLength(0));
  });

  describe('a layout hint that only swaps the widget', () => {
    const CHECKBOX = 'input[type=checkbox]:not([role=switch])';
    const cases = [
      {
        name: 'a boolean: checkbox, toggle and radio',
        property: { type: 'boolean', title: 'Flag' },
        steps: [
          { widget: undefined, selector: CHECKBOX },
          { widget: 'toggle', selector: '[role=switch]' },
          { widget: 'radio', selector: 'input[type=radio]' },
          { widget: undefined, selector: CHECKBOX },
        ],
      },
      {
        name: 'a number: arrows and slider',
        property: { type: 'number', title: 'Flag' },
        steps: [
          { widget: undefined, selector: 'input[type=number]' },
          { widget: 'range', selector: 'input[type=range]' },
          { widget: undefined, selector: 'input[type=number]' },
        ],
      },
      {
        name: 'a string: line and text area',
        property: { type: 'string', title: 'Flag' },
        steps: [
          { widget: undefined, selector: 'input[type=text]' },
          { widget: 'textarea', selector: 'textarea' },
          { widget: undefined, selector: 'input[type=text]' },
        ],
      },
      {
        name: 'a choice: dropdown and radio',
        property: { type: 'string', title: 'Flag', enum: ['a', 'b'] },
        steps: [
          { widget: undefined, selector: 'select' },
          { widget: 'radio', selector: 'input[type=radio]' },
          { widget: undefined, selector: 'select' },
        ],
      },
    ] as const;

    it.each(cases)('redraws $name', async ({ property, steps }) => {
      const inputs = { properties: { flag: property } } as FormInputs;
      const uiFor = (widget: FormUiWidget | undefined): WorkflowFormProps['ui'] =>
        widget === undefined ? undefined : { flag: { 'ui:widget': widget } };
      const draw = (widget: FormUiWidget | undefined) => (
        <I18nProvider>
          <WorkflowFormContent
            schema={inputs}
            ui={uiFor(widget)}
            formData={{}}
            onChange={jest.fn()}
          />
        </I18nProvider>
      );
      const [first, ...rest] = steps;
      const { container, rerender } = render(draw(first.widget));
      await waitFor(() => expect(container.querySelector(first.selector)).not.toBeNull());

      for (const { widget, selector } of rest) {
        rerender(draw(widget));
        await waitFor(() => expect(container.querySelector(selector)).not.toBeNull());
      }
    });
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

  it('bounds the arrows of a number with its minimum, maximum and step', async () => {
    renderForm({
      schema: {
        properties: {
          count: { type: 'integer', title: 'Count', minimum: 1, maximum: 9, multipleOf: 2 },
        },
      } as FormInputs,
    });

    const input = await screen.findByLabelText('Count');
    expect(input).toHaveAttribute('min', '1');
    expect(input).toHaveAttribute('max', '9');
    expect(input).toHaveAttribute('step', '2');
  });

  it('masks a password that may also be null', async () => {
    renderForm({
      schema: {
        properties: {
          token: { type: ['string', 'null'], format: 'password', title: 'Token' },
        },
      } as unknown as FormInputs,
    });

    expect(await screen.findByLabelText('Token')).toHaveAttribute('type', 'password');
  });

  describe('a list with a minimum number of items', () => {
    const labels = {
      properties: {
        labels: { type: 'array', title: 'Labels', minItems: 1, items: { type: 'string' } },
      },
    } as FormInputs;

    it('cannot remove an item at the minimum', async () => {
      renderForm({ schema: labels, formData: { labels: ['a'] } });
      await screen.findByText('Labels');

      expect(screen.queryByRole('button', { name: 'Remove item' })).not.toBeInTheDocument();
    });

    it('removes an item above the minimum', async () => {
      const { onChange } = renderForm({ schema: labels, formData: { labels: ['a', 'b'] } });
      await screen.findByText('Labels');

      fireEvent.click(screen.getAllByRole('button', { name: 'Remove item' })[0]);

      await waitFor(() => expect(onChange).toHaveBeenLastCalledWith({ labels: ['b'] }));
    });
  });
});
