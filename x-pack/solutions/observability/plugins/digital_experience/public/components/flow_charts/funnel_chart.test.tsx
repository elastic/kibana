/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { FunnelChart } from './funnel_chart';

const stages = [
  { id: 'home', label: 'Home', value: 100 },
  { id: 'cart', label: 'Cart', value: 40 },
  { id: 'pay', label: 'Pay', value: 10 },
];

describe('FunnelChart', () => {
  it('renders a stage per entry with its count and share of the first', () => {
    render(<FunnelChart stages={stages} />);
    expect(screen.getByLabelText(/^Home: 100/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Cart: 40, 40% of the first stage, 40% of the previous stage, 60 lost/)).toBeInTheDocument();
    expect(screen.getByText('40 • 40%')).toBeInTheDocument();
  });

  it('shows what is lost between stages', () => {
    render(<FunnelChart stages={stages} />);
    expect(screen.getByTestId('flowChartsFunnelDropOff-cart')).toHaveTextContent('60 lost (60%), 40% continue');
    expect(screen.queryByTestId('flowChartsFunnelDropOff-home')).not.toBeInTheDocument();
  });

  it('uses the formatters it is given', () => {
    render(
      <FunnelChart stages={stages} formatValue={(value) => `#${value}`} formatPercent={(share) => `${share}x`} />
    );
    expect(screen.getByText('#40 • 0.4x')).toBeInTheDocument();
  });

  it('calls onStageClick with the stage id on click and on Enter or Space', () => {
    const onStageClick = jest.fn();
    render(<FunnelChart stages={stages} onStageClick={onStageClick} />);
    const cart = screen.getByRole('button', { name: /^Cart:/ });
    fireEvent.click(cart);
    fireEvent.keyDown(cart, { key: 'Enter' });
    fireEvent.keyDown(cart, { key: ' ' });
    fireEvent.keyDown(cart, { key: 'a' });
    expect(onStageClick.mock.calls).toEqual([['cart'], ['cart'], ['cart']]);
  });

  it('makes every stage keyboard focusable, with or without a click handler', () => {
    const { unmount } = render(<FunnelChart stages={stages} />);
    screen.getAllByRole('group').forEach((stage) => expect(stage).toHaveAttribute('tabindex', '0'));
    unmount();
    render(<FunnelChart stages={stages} onStageClick={jest.fn()} />);
    screen.getAllByRole('button').forEach((stage) => expect(stage).toHaveAttribute('tabindex', '0'));
  });

  it('renders the actions of each stage from the slot, with the stage figures', () => {
    render(
      <FunnelChart
        stages={stages}
        renderStageActions={({ id, dropOff }) => <span>{`actions ${id} ${dropOff}`}</span>}
      />
    );
    expect(screen.getByText('actions pay 30')).toBeInTheDocument();
    expect(screen.getByText('actions home 0')).toBeInTheDocument();
  });

  it('renders nothing for no stages', () => {
    render(<FunnelChart stages={[]} data-test-subj="empty" />);
    expect(screen.getByTestId('empty')).toBeEmptyDOMElement();
  });
});
