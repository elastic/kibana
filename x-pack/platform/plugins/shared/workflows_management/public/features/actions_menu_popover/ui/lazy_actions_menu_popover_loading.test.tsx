/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import type { ActionsMenuPopoverProps } from './actions_menu_popover';
import { ActionsMenuPopover } from './lazy_actions_menu_popover';

let mockLoadShouldFail = true;

// A throwing factory leaves the module unregistered, so the next load runs it again: the same as
// a chunk request that failed and is made again.
jest.mock('./actions_menu_popover', () => {
  if (mockLoadShouldFail) throw new Error('Loading chunk failed');
  return {
    ActionsMenuPopover: () => <div data-test-subj="loadedActionsMenu" />,
  };
});

const addDanger = jest.fn();

const popoverProps = (overrides: Partial<ActionsMenuPopoverProps> = {}) =>
  ({
    isOpen: true,
    closePopover: jest.fn(),
    onActionSelected: jest.fn(),
    ...overrides,
  }) as ActionsMenuPopoverProps;

const withServices = (props: ActionsMenuPopoverProps) => (
  <KibanaContextProvider services={{ notifications: { toasts: { addDanger } } }}>
    <ActionsMenuPopover {...props} />
  </KibanaContextProvider>
);

// The popover keeps its menu in module state, so these tests depend on each other: the first one
// is the first request for the menu, and it fails; the second one is the request that follows.
describe('lazy ActionsMenuPopover when the menu cannot be fetched', () => {
  let consoleError: jest.SpyInstance;

  beforeEach(() => {
    addDanger.mockClear();
    // React logs the error a boundary catches.
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  it('shows a loading indicator, then closes the popover and says so instead of breaking the page', async () => {
    const props = popoverProps();
    render(withServices(props));

    expect(screen.getByTestId('actionsMenuLoading')).toBeInTheDocument();

    await waitFor(() => expect(props.closePopover).toHaveBeenCalledTimes(1));
    expect(addDanger).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('actionsMenuLoading')).not.toBeInTheDocument();
    expect(screen.queryByTestId('loadedActionsMenu')).not.toBeInTheDocument();
  });

  it('asks for the menu again the next time it opens', async () => {
    mockLoadShouldFail = false;
    const props = popoverProps();
    render(withServices(props));

    expect(await screen.findByTestId('loadedActionsMenu')).toBeInTheDocument();
    expect(props.closePopover).not.toHaveBeenCalled();
    expect(addDanger).not.toHaveBeenCalled();
  });
});
