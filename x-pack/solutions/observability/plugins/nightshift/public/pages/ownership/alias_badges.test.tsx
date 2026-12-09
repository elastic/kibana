/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { AliasBadges, aliasViews } from './alias_badges';

describe('aliasViews', () => {
  it('shows an importer alias as just its name, keeps the source, and lists a name once', () => {
    expect(
      aliasViews(['Rootly: Capacity SRE', 'Capacity SRE', 'Checkout Squad', 'capacity sre'])
    ).toEqual([{ name: 'Capacity SRE', source: 'Rootly' }, { name: 'Checkout Squad' }]);
  });
});

describe('AliasBadges', () => {
  it('renders one small tag per name, without the source prefix', () => {
    render(
      <EuiProvider>
        <AliasBadges aliases={['Rootly: Capacity SRE', 'Checkout Squad']} />
      </EuiProvider>
    );
    const tags = screen.getAllByTestId('nightshiftAliasBadge').map((tag) => tag.textContent);
    expect(tags).toEqual(['Capacity SRE', 'Checkout Squad']);
  });
});
