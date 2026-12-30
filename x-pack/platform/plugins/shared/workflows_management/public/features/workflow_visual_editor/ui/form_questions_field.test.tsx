/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { I18nProvider } from '@kbn/i18n-react';
import { FormQuestionsField } from './form_questions_field';

const schemaOf = (...names: string[]) => ({
  type: 'object',
  properties: Object.fromEntries(names.map((name) => [name, { type: 'string', title: name }])),
});

const renderField = (schema: unknown, onChange = jest.fn()) => {
  const view = (nextSchema: unknown) => (
    <I18nProvider>
      <FormQuestionsField
        label="Questions"
        schema={nextSchema}
        ui={undefined}
        onChange={onChange}
        onEditJson={jest.fn()}
        data-test-subj="field"
      />
    </I18nProvider>
  );
  const { rerender } = render(view(schema));
  return { onChange, rerender: (nextSchema: unknown) => rerender(view(nextSchema)) };
};

const labels = () =>
  screen
    .queryAllByTestId(/^workflowFormQuestion-label-/)
    .map((label) => (label as HTMLInputElement).value);

describe('FormQuestionsField', () => {
  it('draws the questions again when the step changes under it, as on a reset or an edit in the YAML', () => {
    const { rerender } = renderField(schemaOf('a', 'b'));
    expect(labels()).toEqual(['a', 'b']);

    rerender(schemaOf('c'));

    expect(labels()).toEqual(['c']);
  });

  it('keeps the card being typed in when the step answers its own write', () => {
    const { rerender, onChange } = renderField(schemaOf('a'));
    const label = screen.getByTestId(/^workflowFormQuestion-label-/);

    fireEvent.change(label, { target: { value: 'Reason' } });
    const written = onChange.mock.calls.at(-1)?.[0];
    // The step takes the write and hands it back, as the YAML does.
    rerender(JSON.parse(JSON.stringify(written.schema)));

    expect(screen.getByTestId(/^workflowFormQuestion-label-/)).toBe(label);
    expect(screen.getByTestId(/^workflowFormQuestion-label-/)).toHaveValue('Reason');
  });
});
