/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { useOwnershipApiActions } from '../../data/ownership/use_ownership_api';
import type { ReviewItem } from './ownership_model';
import { ToConfirmBlock, describeReviewItem } from './to_confirm';

jest.mock('../../data/ownership/use_ownership_api');

const mutation = () => ({ mutate: jest.fn() });
let actions: Record<string, { mutate: jest.Mock }>;

beforeEach(() => {
  actions = {
    acceptTeam: mutation(),
    dismissTeam: mutation(),
    acceptService: mutation(),
    dismissService: mutation(),
  };
  (useOwnershipApiActions as jest.Mock).mockReturnValue(actions);
});

const seen = '2026-12-01T00:00:00.000Z';
const items: ReviewItem[] = [
  {
    kind: 'field',
    key: 'field',
    entity: 'team',
    id: 'checkout',
    field: 'slack_channel',
    current: '#checkout-alerts',
    suggestion: {
      id: 's1',
      field: 'slack_channel',
      value: '#checkout-oncall',
      source: 'Rootly',
      evidence: 'Used in 3 investigations',
      seen_at: seen,
    },
  },
  {
    kind: 'owner_move',
    key: 'move',
    service: 'payments-api',
    from: 'Checkout',
    to: 'Payments',
    suggestion: { id: 's2', field: 'owner', value: 'Payments', source: 'Rootly', seen_at: seen },
  },
  {
    kind: 'new_service',
    key: 'service',
    service: 'checkout-worker',
    team: 'checkout',
    teamName: 'Checkout',
    source: 'PagerDuty',
  },
];

const renderBlock = (canManage = true) =>
  render(
    <EuiProvider>
      <ToConfirmBlock items={items} canManage={canManage} />
    </EuiProvider>
  );

describe('ToConfirmBlock', () => {
  it('lists each suggestion with where it came from', () => {
    renderBlock();
    expect(screen.getByText('To confirm (3)')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftToConfirmItem-field')).toHaveTextContent(
      'Slack #checkout-alerts → #checkout-oncall'
    );
    expect(screen.getByTestId('nightshiftToConfirmItem-field')).toHaveTextContent(
      'Rootly · Used in 3 investigations'
    );
    expect(screen.getByTestId('nightshiftToConfirmItem-move')).toHaveTextContent(
      'payments-api: owner Checkout → Payments'
    );
  });

  it('Update accepts a team field by its suggestion id; Keep current dismisses it', () => {
    renderBlock();
    const row = within(screen.getByTestId('nightshiftToConfirmItem-field'));
    fireEvent.click(row.getByText('Update'));
    fireEvent.click(row.getByText('Keep current'));
    expect(actions.acceptTeam.mutate).toHaveBeenCalledWith({ id: 'checkout', suggestion_id: 's1' });
    expect(actions.dismissTeam.mutate).toHaveBeenCalledWith({
      id: 'checkout',
      suggestion_id: 's1',
    });
  });

  it('Move accepts the owner suggestion on the service; Accept takes a suggested service', () => {
    renderBlock();
    fireEvent.click(within(screen.getByTestId('nightshiftToConfirmItem-move')).getByText('Move'));
    fireEvent.click(
      within(screen.getByTestId('nightshiftToConfirmItem-service')).getByText('Accept')
    );
    fireEvent.click(
      within(screen.getByTestId('nightshiftToConfirmItem-service')).getByText('Dismiss')
    );
    expect(actions.acceptService.mutate).toHaveBeenCalledWith({
      id: 'payments-api',
      suggestion_id: 's2',
    });
    expect(actions.acceptService.mutate).toHaveBeenCalledWith({
      id: 'checkout-worker',
      team: 'checkout',
    });
    expect(actions.dismissService.mutate).toHaveBeenCalledWith({
      id: 'checkout-worker',
      team: 'checkout',
    });
  });

  it('shows no buttons to someone who cannot change ownership', () => {
    renderBlock(false);
    expect(screen.queryByTestId('nightshiftToConfirmYes')).not.toBeInTheDocument();
  });

  it('renders nothing when there is nothing to confirm', () => {
    const { container } = render(
      <EuiProvider>
        <ToConfirmBlock items={[]} canManage />
      </EuiProvider>
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('names the owner rather than the service inside a service flyout', () => {
    expect(describeReviewItem(items[2], false)).toBe('Owner Checkout');
  });
});
