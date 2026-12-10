/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { TestProviders } from '../../../../common/mock';
import { useGenericEntityCriticality } from './hooks/use_generic_entity_criticality';
import { HeaderDataCards } from './header_data_cards';

jest.mock('./hooks/use_generic_entity_criticality');

const mockReset = jest.fn();

const mockAssignState = (assignAssetCriticality: { isError: boolean; error?: unknown }) =>
  jest.mocked(useGenericEntityCriticality).mockReturnValue({
    assignAssetCriticality: { ...assignAssetCriticality, reset: mockReset },
  } as unknown as ReturnType<typeof useGenericEntityCriticality>);

const renderCards = (props: { id?: string; type?: string; subType?: string } = {}) =>
  render(
    <TestProviders>
      <HeaderDataCards id="entity-1" type="container" subType="pod" {...props} />
    </TestProviders>
  );

describe('<HeaderDataCards />', () => {
  beforeEach(() => jest.clearAllMocks());

  it('reads the criticality state of the entity', () => {
    mockAssignState({ isError: false });
    renderCards();

    expect(useGenericEntityCriticality).toHaveBeenCalledWith({
      idField: 'entity.id',
      idValue: 'entity-1',
    });
  });

  it('renders the ID, Type and Sub Type cards', () => {
    mockAssignState({ isError: false });
    renderCards();

    const cards = screen.getAllByTestId('responsive-data-card');
    expect(cards).toHaveLength(3);
    expect(cards[0]).toHaveTextContent('ID');
    expect(cards[0]).toHaveTextContent('entity-1');
    expect(screen.getByRole('button', { name: 'Copy ID' })).toBeInTheDocument();
    expect(cards[1]).toHaveTextContent('Type');
    expect(cards[1]).toHaveTextContent('container');
    expect(cards[2]).toHaveTextContent('Sub Type');
    expect(cards[2]).toHaveTextContent('pod');
  });

  it('renders empty descriptions when type and sub type are missing', () => {
    mockAssignState({ isError: false });
    renderCards({ type: undefined, subType: undefined });

    const cards = screen.getAllByTestId('responsive-data-card');
    expect(cards[1]).toHaveTextContent(/^Type$/);
    expect(cards[2]).toHaveTextContent(/^Sub Type$/);
  });

  it('does not render the error callout when assigning criticality did not fail', () => {
    mockAssignState({ isError: false });
    renderCards();

    expect(
      screen.queryByText('We could not assign the selected criticality')
    ).not.toBeInTheDocument();
  });

  it('renders the error message returned by the API when assigning criticality failed', () => {
    mockAssignState({ isError: true, error: { body: { message: 'Invalid criticality level' } } });
    renderCards();

    expect(screen.getByText('We could not assign the selected criticality')).toBeInTheDocument();
    expect(screen.getByText('Invalid criticality level')).toBeInTheDocument();
  });

  it('renders a generic error message when the API error has no message', () => {
    mockAssignState({ isError: true, error: new Error('boom') });
    renderCards();

    expect(
      screen.getByText('Something went wrong during validation. Please try again.')
    ).toBeInTheDocument();
  });

  it('resets the mutation when the error callout is dismissed', () => {
    mockAssignState({ isError: true, error: new Error('boom') });
    renderCards();

    fireEvent.click(screen.getByRole('button', { name: /dismiss/i }));

    expect(mockReset).toHaveBeenCalledTimes(1);
  });
});
