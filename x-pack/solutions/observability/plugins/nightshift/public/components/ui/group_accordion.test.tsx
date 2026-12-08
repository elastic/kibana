/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { GroupCard, type GroupBreakdownItem } from './group_accordion';

const item = (key: string, count: number, onClick?: () => void): GroupBreakdownItem => ({
  key,
  icon: 'document',
  label: `${count} ${key}`,
  count,
  onClick,
  testSubject: `item-${key}`,
});

const renderCard = (props: Partial<React.ComponentProps<typeof GroupCard>> = {}) =>
  render(
    <EuiProvider>
      <GroupCard
        id="g"
        testSubject="grp"
        value="calm"
        isOpen={false}
        onToggle={jest.fn()}
        label="Calm"
        count={3}
        filterLabel="Filter to Calm"
        {...props}
      >
        <div data-test-subj="rows">rows</div>
      </GroupCard>
    </EuiProvider>
  );

describe('GroupCard', () => {
  it('shows the name and count pill, and draws the rows only while open', () => {
    const { rerender } = renderCard();
    expect(screen.getByTestId('grpFilter-calm')).toHaveTextContent('Calm');
    expect(screen.getByTestId('grpFilter-calm')).toHaveTextContent('3');
    expect(screen.queryByTestId('rows')).not.toBeInTheDocument();
    rerender(<div />);
    renderCard({ isOpen: true });
    expect(screen.getByTestId('rows')).toBeInTheDocument();
  });

  it('shows a quiet breakdown: an icon and a number, full wording on the item, zero hidden', () => {
    const onClick = jest.fn();
    renderCard({ items: [item('postmortems', 35, onClick), item('runbooks', 0)] });
    const first = screen.getByTestId('item-postmortems');
    expect(first).toHaveTextContent('35');
    expect(first).toHaveAttribute('aria-label', '35 postmortems');
    expect(screen.queryByTestId('item-runbooks')).not.toBeInTheDocument();
    fireEvent.click(first);
    expect(onClick).toHaveBeenCalled();
  });

  it('keeps four items and puts the rest in a muted +N', () => {
    renderCard({ items: ['a', 'b', 'c', 'd', 'e', 'f'].map((key) => item(key, 1)) });
    expect(screen.queryByTestId('item-e')).not.toBeInTheDocument();
    expect(screen.getByTestId('grpMore-items-calm')).toHaveTextContent('+2');
  });

  it('has an Open entry icon only when asked', () => {
    const onOpen = jest.fn();
    renderCard({ onOpenEntry: onOpen, openEntryLabel: 'Open team: Calm' });
    fireEvent.click(screen.getByTestId('grpOpen-calm'));
    expect(onOpen).toHaveBeenCalled();
  });

  it('offers Show N more after ten rows', () => {
    const onShowMore = jest.fn();
    renderCard({ isOpen: true, total: 14, onShowMore });
    expect(screen.getByTestId('grpMore-calm')).toHaveTextContent('Show 4 more');
    fireEvent.click(screen.getByTestId('grpMore-calm'));
    expect(onShowMore).toHaveBeenCalled();
  });
});
