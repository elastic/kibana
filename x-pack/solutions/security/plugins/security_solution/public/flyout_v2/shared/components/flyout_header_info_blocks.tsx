/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC, ReactNode } from 'react';
import React, { memo, useMemo } from 'react';
import { useEuiTheme } from '@elastic/eui';
import { InfoBlocks } from '@kbn/flyout-info-blocks';
import { FlyoutHeaderBlockValueOnlyContext } from './flyout_header_block';

export interface FlyoutHeaderInfoBlock {
  id: string;
  title: ReactNode;
  value: ReactNode;
}

export interface FlyoutHeaderInfoBlocksProps {
  /**
   * The blocks to render: a title above a value, one column each, in a single bordered card.
   */
  items: FlyoutHeaderInfoBlock[];
  /**
   * Maximum number of columns before the blocks wrap onto another row.
   */
  maxColumns?: 1 | 2 | 3 | 4;
  ['data-test-subj']?: string;
}

/**
 * Gives every value the same height and centers it, so the card has the same padding above the
 * titles and below the values whichever control a value holds.
 */
const InfoValue: FC<{ children: ReactNode }> = ({ children }) => (
  <div css={{ minHeight: 32, display: 'flex', alignItems: 'center' }}>{children}</div>
);

/**
 * Summary card of the flyout headers (status, risk score or alerts count, assignees, notes).
 * The grid draws the card and the titles, so the `FlyoutHeaderBlock`s inside the values render
 * only their value.
 */
export const FlyoutHeaderInfoBlocks = memo(
  ({ items, maxColumns = 4, 'data-test-subj': dataTestSubj }: FlyoutHeaderInfoBlocksProps) => {
    const { euiTheme } = useEuiTheme();
    const wrappedItems = useMemo(
      () => items.map((item) => ({ ...item, value: <InfoValue>{item.value}</InfoValue> })),
      [items]
    );

    return (
      <FlyoutHeaderBlockValueOnlyContext.Provider value>
        <div
          // The column dividers start 16px from the top by default, below the 12px padding where
          // the titles start. Start them at the titles instead, so no text sits above a line.
          css={{ 'dl > *::before': { insetBlock: euiTheme.size.m } }}
        >
          <InfoBlocks maxColumns={maxColumns} data-test-subj={dataTestSubj} items={wrappedItems} />
        </div>
      </FlyoutHeaderBlockValueOnlyContext.Provider>
    );
  }
);

FlyoutHeaderInfoBlocks.displayName = 'FlyoutHeaderInfoBlocks';
