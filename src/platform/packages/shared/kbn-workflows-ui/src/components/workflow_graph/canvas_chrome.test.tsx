/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactFlowProvider } from '@xyflow/react';
import React from 'react';
import { CanvasMinimap } from './canvas_chrome';

const renderMinimap = () =>
  render(
    <ReactFlowProvider>
      <CanvasMinimap nodeColor={() => '#000'} />
    </ReactFlowProvider>
  );

describe('CanvasMinimap', () => {
  it('keeps keyboard focus on the toggle when it collapses and expands', async () => {
    const user = userEvent.setup();
    renderMinimap();

    await user.tab();
    expect(screen.getByTestId('workflowCanvas-collapse-minimap')).toHaveFocus();
    await user.keyboard('{Enter}');

    const expand = screen.getByTestId('workflowCanvas-expand-minimap');
    expect(expand).toHaveFocus();

    await user.keyboard('{Enter}');

    expect(screen.getByTestId('workflowCanvas-collapse-minimap')).toHaveFocus();
  });
});
