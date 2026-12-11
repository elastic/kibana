/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { I18nProvider } from '@kbn/i18n-react';
import { InvestigationSearch } from './investigation_search';

jest.mock('../../data/ownership/use_ownership_api', () => ({
  useOwnershipTeams: () => ({
    data: { teams: [{ slug: 'commerce', name: 'Commerce' }] },
  }),
  useOwnershipServices: () => ({ data: { services: [{ name: 'cart' }] } }),
}));

const setup = (props: Partial<React.ComponentProps<typeof InvestigationSearch>> = {}) => {
  const onChange = jest.fn();
  render(
    <I18nProvider>
      <InvestigationSearch query="" filters={{}} onChange={onChange} {...props} />
    </I18nProvider>
  );
  const input = screen.getByTestId('nightshiftInvestigationsPageSearch');
  return { onChange, input };
};

describe('InvestigationSearch', () => {
  it('suggests keys as you type, then values for the key you pick', async () => {
    const { onChange, input } = setup();
    await userEvent.type(input, 'resp');
    fireEvent.mouseDown(await screen.findByTestId('nightshiftInvestigationSuggestion-responsible'));

    expect(input).toHaveValue('responsible:');
    fireEvent.mouseDown(
      await screen.findByTestId('nightshiftInvestigationSuggestion-responsible-commerce')
    );

    expect(onChange).toHaveBeenCalledWith({
      query: '',
      filters: { responsible: ['commerce'] },
    });
  });

  it('shows a filter as a badge that removes it', () => {
    const { onChange } = setup({ filters: { causal: ['cart'] } });

    fireEvent.click(screen.getByLabelText('Remove Causal service cart'));

    expect(onChange).toHaveBeenCalledWith({ query: '', filters: {} });
  });

  it('searches plain text when Enter is pressed', () => {
    const { onChange, input } = setup();
    fireEvent.change(input, { target: { value: 'timeout' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.submit(input.closest('form') ?? input);

    expect(onChange).toHaveBeenCalledWith({ query: 'timeout', filters: {} });
  });
});
