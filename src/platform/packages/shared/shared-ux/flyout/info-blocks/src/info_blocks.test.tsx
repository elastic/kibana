/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { InfoBlocks, resolveMaxColumns } from './info_blocks.component';

describe('InfoBlocks', () => {
  it('renders each block title and node value', () => {
    render(
      <InfoBlocks
        items={[
          { title: 'Owner', value: <span>Platform</span> },
          { title: 'Throughput', value: '1.2k tpm' },
        ]}
      />
    );

    expect(screen.getByText('Owner')).toBeInTheDocument();
    expect(screen.getByText('Platform')).toBeInTheDocument();
    expect(screen.getByText('Throughput')).toBeInTheDocument();
    expect(screen.getByText('1.2k tpm')).toBeInTheDocument();
  });

  it('shows a question icon after the title only when the block has a title tooltip', () => {
    render(
      <InfoBlocks
        items={[
          { title: 'Responsible', titleTooltip: 'The team that acts on it.', value: 'Kibana' },
          { title: 'Status', value: 'Open' },
        ]}
      />
    );

    const icons = screen.getAllByTestId('infoBlockTitleTooltip');
    expect(icons).toHaveLength(1);
  });

  it('keeps the title text visible beside the question icon', () => {
    render(
      <InfoBlocks
        items={[
          { title: 'Responsible', titleTooltip: 'The team that acts on it.', value: 'Kibana' },
        ]}
      />
    );

    // The label must be real text in the DOM, not a truncation placeholder that measures to zero.
    expect(screen.getByText('Responsible')).toBeInTheDocument();
  });

  it('puts six blocks in three columns, two rows', () => {
    expect(resolveMaxColumns(6)).toBe(3);
  });

  it('renders one block element per item', () => {
    render(
      <InfoBlocks
        items={[
          { title: 'A', value: '1' },
          { title: 'B', value: '2' },
          { title: 'C', value: '3' },
        ]}
      />
    );

    expect(screen.getAllByTestId('infoBlock')).toHaveLength(3);
  });

  it('associates each title with its value as a definition list', () => {
    render(
      <InfoBlocks
        items={[
          { title: 'Owner', value: 'Platform' },
          { title: 'Throughput', value: '1.2k tpm' },
        ]}
      />
    );

    expect(screen.getAllByRole('term')).toHaveLength(2);
    expect(screen.getAllByRole('definition')).toHaveLength(2);

    // `term` and `definition` take no name from content, so the pairing a screen reader reads out
    // is carried by adjacency alone.
    const term = screen.getByText('Owner').closest('dt');
    expect(term).not.toBeNull();
    expect(term!.nextElementSibling?.tagName).toBe('DD');
    expect(term!.nextElementSibling).toHaveTextContent('Platform');
  });

  it('wraps each pair in a single element, the only grouping a definition list allows', () => {
    render(
      <InfoBlocks
        items={[
          { title: 'A', value: '1' },
          { title: 'B', value: '2' },
        ]}
      />
    );

    const list = screen.getByTestId('infoBlocks').querySelector('dl');
    expect(list).not.toBeNull();

    const groups = Array.from(list!.children);
    expect(groups).toHaveLength(2);
    for (const group of groups) {
      expect(group.tagName).toBe('DIV');
      expect(group.querySelectorAll(':scope > dt')).toHaveLength(1);
      expect(group.querySelectorAll(':scope > dd')).toHaveLength(1);
    }
  });

  it('keeps the full string value available in the value element', () => {
    const resource = 'etcd-cspm-control-plane-8fO2b-1a2b3c4d5e6f7g8h9i0j-kube-system';
    render(<InfoBlocks items={[{ title: 'Resource', value: resource }]} />);

    // Truncation itself is visual, so it can only be asserted where text can be measured.
    expect(screen.getByTestId('infoBlockValue')).toHaveTextContent(resource);
  });

  it('honors a custom data-test-subj on the container', () => {
    render(<InfoBlocks data-test-subj="myBlocks" items={[{ title: 'A', value: '1' }]} />);
    expect(screen.getByTestId('myBlocks')).toBeInTheDocument();
  });

  it('honors a custom data-test-subj on an item', () => {
    render(
      <InfoBlocks items={[{ title: 'Owner', value: 'Platform', 'data-test-subj': 'ownerBlock' }]} />
    );

    expect(screen.getByTestId('ownerBlock')).toBeInTheDocument();
  });
});

describe('resolveMaxColumns', () => {
  it.each([
    [15, 4],
    [14, 3],
    [13, 3],
    [12, 4],
    [11, 4],
    [10, 4],
    [9, 3],
    [8, 4],
    [7, 4],
    [6, 3],
    [5, 3],
    [4, 4],
    [3, 3],
    [2, 2],
    [1, 2],
  ])('resolves %i items to %i columns', (itemCount, expected) => {
    expect(resolveMaxColumns(itemCount)).toBe(expected);
  });

  it('fits small sets on a single row', () => {
    for (const itemCount of [2, 3]) {
      expect(resolveMaxColumns(itemCount)).toBe(itemCount);
    }
  });

  it('never chooses fewer than three columns beyond the single-row sets', () => {
    for (let itemCount = 4; itemCount <= 100; itemCount++) {
      expect(resolveMaxColumns(itemCount)).toBeGreaterThanOrEqual(3);
    }
  });

  it('leaves at most one empty cell except where three columns cannot avoid two', () => {
    // Past the single-row sets, two gaps are unavoidable above two columns at n ≡ 1 or 10 (mod 12).
    const unavoidable = (itemCount: number) => itemCount % 12 === 1 || itemCount % 12 === 10;

    for (let itemCount = 1; itemCount <= 100; itemCount++) {
      const columns = resolveMaxColumns(itemCount);
      const emptyCells = (columns - (itemCount % columns)) % columns;
      expect(emptyCells).toBeLessThanOrEqual(itemCount > 3 && unavoidable(itemCount) ? 2 : 1);
    }
  });

  it('never picks a cap that another would beat on gaps', () => {
    const gaps = (itemCount: number, columns: number) =>
      (columns - (itemCount % columns)) % columns;

    for (let itemCount = 4; itemCount <= 100; itemCount++) {
      const columns = resolveMaxColumns(itemCount);
      // A wider cap is worth one extra gap, but never more than that.
      const alternative = columns === 4 ? 3 : 4;
      expect(gaps(itemCount, columns)).toBeLessThanOrEqual(gaps(itemCount, alternative) + 1);
    }
  });
});
