/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { MessageFilterPill } from './message_filter_pill';

const renderPill = (value: string, isRegex: boolean) =>
  render(
    <I18nProvider>
      <MessageFilterPill
        value={value}
        isRegex={isRegex}
        onChange={jest.fn()}
        emptyLabel="Any message"
        containsPlaceholder="Contains"
        regexPlaceholder="Regex"
        testSubject="filter"
      />
    </I18nProvider>
  );

describe('MessageFilterPill', () => {
  it.each([
    ['an invalid regex', 'Document count is (\\d+', 'Not a valid regular expression.'],
    ['a lookahead, which RE2 does not support', '^(?!HIGH)', 'Not a valid regular expression.'],
    ['a regex that compiles too large', '.{999}.{999}', 'Regular expression is too large.'],
  ])('shows an inline error for %s', async (_name, value, error) => {
    renderPill(value, true);

    expect(screen.getByTestId('filter')).toHaveAttribute('aria-invalid', 'true');
    fireEvent.click(screen.getByTestId('filter'));
    expect(await screen.findByText(new RegExp(error.replace('.', '\\.')))).toBeInTheDocument();
  });

  it.each([
    ['a valid regex', '^CRITICAL:', true],
    ['the same text as a substring filter', 'Document count is (\\d+', false],
  ])('shows no error for %s', async (_name, value, isRegex) => {
    renderPill(value, isRegex);

    expect(screen.getByTestId('filter')).toHaveAttribute('aria-invalid', 'false');
    fireEvent.click(screen.getByTestId('filter'));
    await screen.findByTestId('filterInput');
    expect(screen.queryByText(/regular expression/i)).toBeNull();
  });
});
