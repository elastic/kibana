/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NeedsAttentionList, type AttentionItem } from './needs_attention_list';

const item = (key: string, kind: AttentionItem['kind'], severity: string): AttentionItem => ({
  key,
  kind,
  severity,
  name: `Name ${key}`,
  detail: 'Claude Code',
  onOpen: jest.fn(),
});
const items = [
  item('one', 'alert', 'critical'),
  item('two', 'alert', 'high'),
  item('three', 'alert', 'medium'),
  item('four', 'alert', 'medium'),
  item('five', 'alert', 'medium'),
  item('policy', 'finding', 'medium'),
];

const renderList = (list = items) =>
  render(
    <EuiProvider>
      <NeedsAttentionList items={list} />
    </EuiProvider>
  );
const names = () => screen.getAllByTestId('aiNeedsAttentionName').map((node) => node.textContent);

describe('NeedsAttentionList', () => {
  it('says how many of each kind there are and shows three rows with the policy finding among them', () => {
    renderList();
    expect(screen.getByRole('heading', { name: /Needs attention/ })).toHaveTextContent(
      '5 alerts · 1 policy finding'
    );
    expect(names()).toEqual(['Name one', 'Name two', 'Name policy']);
    expect(screen.getAllByTestId('aiNeedsAttentionRow')[2]).toHaveTextContent(
      'Policy finding · Claude Code'
    );
  });

  it('leaves the kind with none out of the counts', () => {
    renderList([item('only', 'finding', 'low')]);
    expect(screen.getByTestId('aiNeedsAttentionCounts')).toHaveTextContent('1 policy finding');
  });

  it('puts "Show 3 more" last, and keeps it last and focused as "Show fewer" when opened', async () => {
    const user = userEvent.setup();
    renderList();
    const button = screen.getByRole('button', { name: 'Show 3 more' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    const list = screen.getByTestId('aiNeedsAttention');
    expect(list.lastElementChild).toContainElement(button);

    await user.tab();
    await user.tab();
    await user.tab();
    await user.tab();
    expect(button).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(button).toHaveTextContent('Show fewer');
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(button).toHaveFocus();
    expect(names()).toEqual([
      'Name one',
      'Name two',
      'Name policy',
      'Name three',
      'Name four',
      'Name five',
    ]);
    expect(list.lastElementChild).toContainElement(button);

    await user.keyboard(' ');
    expect(button).toHaveTextContent('Show 3 more');
    expect(names()).toHaveLength(3);
  });

  it('has no button with three rows or fewer', () => {
    renderList(items.slice(0, 3));
    expect(screen.queryByTestId('aiNeedsAttentionMore')).not.toBeInTheDocument();
  });

  it('opens a row from its name, and a row with nothing to open has a plain name', () => {
    const list = [
      item('one', 'alert', 'high'),
      { ...item('plain', 'finding', 'low'), onOpen: undefined },
    ];
    renderList(list);
    fireEvent.click(screen.getByRole('button', { name: 'Name one' }));
    expect(list[0].onOpen).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Name plain' })).not.toBeInTheDocument();
    expect(screen.getByText('Name plain')).toBeInTheDocument();
  });
});
