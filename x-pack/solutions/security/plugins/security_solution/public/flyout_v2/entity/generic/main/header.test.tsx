/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import type { EntityEcs } from '@kbn/securitysolution-ecs/src/entity';
import { TestProviders } from '../../../../common/mock';
import type { GenericEntityRecord } from '../../../../asset_inventory/types/generic_entity_record';
import { GenericEntityFlyoutHeader } from './header';

jest.mock('./header_data_cards', () => ({
  HeaderDataCards: () => <div data-test-subj="header-data-cards" />,
}));
jest.mock('../../../../common/components/formatted_date', () => ({
  PreferenceFormattedDate: ({ value }: { value: Date }) => (
    <span data-test-subj="header-timestamp">{value.toISOString()}</span>
  ),
}));

const entity = { id: 'entity-id', name: 'entity-name', type: 'host' } as EntityEcs;

const renderHeader = (timestamp: unknown) =>
  render(
    <TestProviders>
      <GenericEntityFlyoutHeader
        entity={entity}
        source={{ entity, '@timestamp': timestamp } as unknown as GenericEntityRecord}
      />
    </TestProviders>
  );

describe('GenericEntityFlyoutHeader', () => {
  it('renders the @timestamp when it is a string (as it comes from the ES _source)', () => {
    renderHeader('2026-01-02T03:04:05.000Z');

    expect(screen.getByTestId('header-timestamp')).toHaveTextContent('2026-01-02T03:04:05.000Z');
  });

  it('renders the @timestamp when it is a Date', () => {
    renderHeader(new Date('2026-01-02T03:04:05.000Z'));

    expect(screen.getByTestId('header-timestamp')).toHaveTextContent('2026-01-02T03:04:05.000Z');
  });

  it('does not render the @timestamp when it is missing or invalid', () => {
    const { unmount } = renderHeader(undefined);
    expect(screen.queryByTestId('header-timestamp')).not.toBeInTheDocument();
    unmount();

    renderHeader('not-a-date');
    expect(screen.queryByTestId('header-timestamp')).not.toBeInTheDocument();
  });
});
