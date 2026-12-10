/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import type { ESQLValue } from '@kbn/entity-inventory-plugin/common';
import { BADGE_CELL_VALUE_TEST_SUBJ, BadgeCell } from './badge_cell';
import { NO_VALUE_LABEL } from './translations';

const getBadgeTexts = () =>
  screen.queryAllByTestId(BADGE_CELL_VALUE_TEST_SUBJ).map(({ textContent }) => textContent);

describe('BadgeCell', () => {
  it('renders a string as one badge with that text', () => {
    render(<BadgeCell value="prod-cluster-0" />);

    expect(getBadgeTexts()).toEqual(['prod-cluster-0']);
  });

  it.each<[ESQLValue, string]>([
    [42, String(42)],
    [true, String(true)],
  ])('renders %p as a badge with its text', (value, expectedText) => {
    render(<BadgeCell value={value} />);

    expect(getBadgeTexts()).toEqual([expectedText]);
  });

  it('renders one badge per present array item, in order', () => {
    render(<BadgeCell value={['b-cluster', null, 'a-cluster', 7]} />);

    expect(getBadgeTexts()).toEqual(['b-cluster', 'a-cluster', String(7)]);
  });

  it.each<[string, ESQLValue | undefined]>([
    ['null', null],
    ['undefined', undefined],
    ['an empty array', []],
    ['an array of null', [null]],
  ])('renders the placeholder and no badge for %s', (_description, value) => {
    render(<BadgeCell value={value} />);

    expect(getBadgeTexts()).toEqual([]);
    expect(screen.getByText(NO_VALUE_LABEL)).toBeInTheDocument();
  });

  it('gives each badge a title equal to its text', () => {
    render(<BadgeCell value={['prod-cluster-0', 'prod-cluster-1']} />);

    screen.getAllByTestId(BADGE_CELL_VALUE_TEST_SUBJ).forEach((badge) => {
      expect(badge).toHaveAttribute('title', badge.textContent);
    });
  });
});
