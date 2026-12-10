/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { RejectedSection } from './rejected_section';

describe('RejectedSection', () => {
  it('renders nothing when nothing was rejected', () => {
    const { container } = render(
      <RejectedSection items={[]} canManage onRestore={jest.fn()} testSubject="x" />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('lists the count and restores an item', () => {
    const onRestore = jest.fn();
    render(
      <RejectedSection
        items={[{ key: 'cart', name: 'cart' }]}
        canManage
        onRestore={onRestore}
        testSubject="x"
      />
    );
    expect(screen.getByText('Rejected (1)')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('xRestore-cart'));
    expect(onRestore).toHaveBeenCalledWith({ key: 'cart', name: 'cart' });
  });
});
