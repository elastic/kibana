/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render, screen } from '@testing-library/react';
import React from 'react';
import { SeenInLogos, SEEN_IN_MAX_LOGOS, orderSeenIn, sourceOptionsFor } from './seen_in_sources';

const resolve = (id: string) => ({
  id,
  name: id === 'elasticsearch' ? 'Elasticsearch data' : id,
  icon: 'plugs',
});

describe('seen in sources', () => {
  it('puts Elasticsearch data first', () => {
    expect(
      orderSeenIn([{ source: 'pd' }, { source: 'elasticsearch' }, { source: 'rootly' }]).map(
        ({ source }) => source
      )
    ).toEqual(['elasticsearch', 'pd', 'rootly']);
  });

  it('shows up to four logos and then +N', () => {
    const seenIn = ['elasticsearch', 'pd', 'rootly', 'github', 'slack', 'other'].map((source) => ({
      source,
    }));
    render(<SeenInLogos seenIn={seenIn} resolve={resolve} testSubject="seen" />);
    expect(screen.getByTestId('seen-elasticsearch')).toBeInTheDocument();
    expect(screen.queryByTestId('seen-slack')).not.toBeInTheDocument();
    expect(screen.getByTestId('seen-more')).toHaveTextContent(
      `+${seenIn.length - SEEN_IN_MAX_LOGOS}`
    );
  });

  it('counts rows per source with Elasticsearch data first', () => {
    const options = sourceOptionsFor(
      [{ sourceIds: ['pd'] }, { sourceIds: ['pd', 'elasticsearch'] }, { sourceIds: ['pd'] }],
      resolve
    );
    expect(options.map(({ value, count }) => [value, count])).toEqual([
      ['elasticsearch', 1],
      ['pd', 3],
    ]);
  });
});
