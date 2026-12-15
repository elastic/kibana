/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { CanvasContextMenu } from './canvas_context_menu';

type MenuProps = React.ComponentProps<typeof CanvasContextMenu>;

const renderMenu = (props: Partial<MenuProps> = {}) => {
  const handlers = {
    onTidyUp: jest.fn(),
    onReopen: jest.fn(),
    onClose: jest.fn(),
  };
  render(<CanvasContextMenu position={{ x: 10, y: 10 }} target="pane" {...handlers} {...props} />);
  return handlers;
};

describe('CanvasContextMenu', () => {
  it('offers to tidy up the canvas and nothing about a node', () => {
    const { onTidyUp } = renderMenu({ onExplainWithAi: jest.fn(), onEditWithAi: jest.fn() });

    fireEvent.click(screen.getByTestId('streamsCanvasContextMenuTidyUp'));

    expect(onTidyUp).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('streamsCanvasContextMenuExplainWithAi')).not.toBeInTheDocument();
    expect(screen.queryByTestId('streamsCanvasContextMenuEditWithAi')).not.toBeInTheDocument();
  });

  it('offers the AI actions on a node and no tidy up', () => {
    const onExplainWithAi = jest.fn();
    const onEditWithAi = jest.fn();
    renderMenu({ target: 'node', onExplainWithAi, onEditWithAi });

    fireEvent.click(screen.getByText('Explain with AI'));
    fireEvent.click(screen.getByText('Edit with AI'));

    expect(onExplainWithAi).toHaveBeenCalledTimes(1);
    expect(onEditWithAi).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('streamsCanvasContextMenuTidyUp')).not.toBeInTheDocument();
  });

  it('offers only the explanation on a Map that cannot be edited', () => {
    renderMenu({ target: 'node', onExplainWithAi: jest.fn() });

    expect(screen.getByTestId('streamsCanvasContextMenuExplainWithAi')).toBeInTheDocument();
    expect(screen.queryByTestId('streamsCanvasContextMenuEditWithAi')).not.toBeInTheDocument();
  });

  it('does not open on a node without an action', () => {
    renderMenu({ target: 'node' });

    expect(screen.queryByTestId('streamsCanvasContextMenu')).not.toBeInTheDocument();
  });

  it('does not render without a position', () => {
    renderMenu({ position: null });

    expect(screen.queryByTestId('streamsCanvasContextMenu')).not.toBeInTheDocument();
  });
});
