/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@kbn/i18n-react';
import { CanvasToolbar } from './canvas_toolbar';
import type { CanvasToolbarProps } from './canvas_toolbar';

const renderToolbar = (props: Partial<CanvasToolbarProps> = {}) =>
  render(
    <I18nProvider>
      <CanvasToolbar
        onUndo={jest.fn()}
        onRedo={jest.fn()}
        onAddSource={jest.fn()}
        onAddDestination={jest.fn()}
        canUndo
        canRedo
        canAdd
        {...props}
      />
    </I18nProvider>
  );

describe('CanvasToolbar', () => {
  it('opens the chat from Build with AI', async () => {
    const onBuildWithAi = jest.fn();
    renderToolbar({ onBuildWithAi });

    await userEvent.click(screen.getByTestId('streamsCanvasBuildWithAi'));

    expect(onBuildWithAi).toHaveBeenCalledTimes(1);
  });

  it('has no Build with AI when the chat is unavailable', () => {
    renderToolbar();

    expect(screen.getByTestId('streamsCanvasAddSource')).toBeInTheDocument();
    expect(screen.queryByTestId('streamsCanvasBuildWithAi')).not.toBeInTheDocument();
  });

  it('disables Build with AI while the Map saves', () => {
    renderToolbar({ onBuildWithAi: jest.fn(), canAdd: false });

    expect(screen.getByTestId('streamsCanvasBuildWithAi')).toBeDisabled();
  });
});
