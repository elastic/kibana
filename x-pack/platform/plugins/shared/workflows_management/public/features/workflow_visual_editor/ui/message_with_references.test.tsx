/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { I18nProvider } from '@kbn/i18n-react';
import { MessageWithReferences, splitMessage } from './message_with_references';

describe('splitMessage', () => {
  it('shortens a reference to its last name and a tag to its keyword', () => {
    const labels = splitMessage(
      'A {{ steps.a.output.function_arn }} B {% if x == 1 %}C{% else %}D{% endif %} {{ event.alerts[0]._id }}'
    ).flatMap((segment) => (segment.kind === 'text' ? [] : [segment.label]));

    expect(labels).toEqual(['function_arn', 'if', 'else', 'end if', '_id']);
  });

  it('drops filters from the label, and cuts an expression that is not a path', () => {
    const [filtered, computed] = splitMessage(
      "{{ steps.a.output.name | default: '(none)' }}{{ a | plus: 1 | minus: 2 }}{{ 'a long literal text here' }}"
    );
    expect(filtered).toMatchObject({ label: 'name' });
    expect(computed).toMatchObject({ label: 'a' });
    expect(splitMessage("{{ 'a long literal text here' }}")[0]).toMatchObject({
      label: "'a long literal te…",
    });
  });

  it('keeps the text around the templates, line breaks included', () => {
    expect(splitMessage('one\n{{ x }}\ntwo')).toEqual([
      { kind: 'text', text: 'one\n' },
      { kind: 'reference', raw: '{{ x }}', label: 'x' },
      { kind: 'text', text: '\ntwo' },
    ]);
  });
});

describe('MessageWithReferences', () => {
  it('shows the template as written when a chip is hovered', async () => {
    render(
      <I18nProvider>
        <MessageWithReferences message="Function: {{ steps.build.output.function_arn }}" />
      </I18nProvider>
    );

    const chip = screen.getByTestId('workflowFormPreviewMessageReference');
    expect(chip).toHaveTextContent('function_arn');
    expect(screen.queryByText('{{ steps.build.output.function_arn }}')).not.toBeInTheDocument();

    await userEvent.hover(chip);
    expect(await screen.findByText('{{ steps.build.output.function_arn }}')).toBeInTheDocument();
  });

  it('draws a Liquid tag as a logic chip', () => {
    render(
      <I18nProvider>
        <MessageWithReferences message="{% if a %}yes{% endif %}" />
      </I18nProvider>
    );

    expect(screen.getAllByTestId('workflowFormPreviewMessageLogic')).toHaveLength(2);
  });
});
