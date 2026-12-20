/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { FlyoutHeaderInfoBlocks } from './flyout_header_info_blocks';
import { FlyoutHeaderBlock } from './flyout_header_block';

describe('<FlyoutHeaderInfoBlocks />', () => {
  it('renders each title above its value', () => {
    const { getByText, getByTestId } = render(
      <FlyoutHeaderInfoBlocks
        data-test-subj="blocks"
        items={[
          { id: 'status', title: 'Status', value: <span>{'Open'}</span> },
          { id: 'alerts', title: 'Alerts', value: <span>{'11'}</span> },
        ]}
      />
    );

    expect(getByTestId('blocks')).toBeInTheDocument();
    expect(getByText('Status')).toBeInTheDocument();
    expect(getByText('Open')).toBeInTheDocument();
    expect(getByText('Alerts')).toBeInTheDocument();
    expect(getByText('11')).toBeInTheDocument();
  });

  it('renders a FlyoutHeaderBlock value without its own title or panel', () => {
    const { getAllByText } = render(
      <FlyoutHeaderInfoBlocks
        items={[
          {
            id: 'status',
            title: 'Status',
            value: <FlyoutHeaderBlock title={<span>{'Status'}</span>}>{'Open'}</FlyoutHeaderBlock>,
          },
        ]}
      />
    );

    // Only the title drawn by the grid; the block's own title is not rendered.
    expect(getAllByText('Status')).toHaveLength(1);
  });
});
