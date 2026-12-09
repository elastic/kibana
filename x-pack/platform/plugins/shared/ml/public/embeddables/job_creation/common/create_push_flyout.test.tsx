/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactElement } from 'react';
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import type { CoreStart } from '@kbn/core/public';
import type { SharePluginStart } from '@kbn/share-plugin/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { DashboardStart } from '@kbn/dashboard-plugin/public';
import type { FlyoutComponentProps } from './create_flyout';
import { createPushFlyout, type CreatePushFlyoutParams } from './create_push_flyout';

// The flyout's content is rendered here, as the overlay service would
jest.mock('@kbn/react-kibana-mount', () => ({
  toMountPoint: (element: ReactElement) => element,
}));
jest.mock('../../../application/util/get_services', () => ({
  getMlGlobalServices: () => ({}),
}));

const FlyoutComponent = ({ onClose }: FlyoutComponentProps) => (
  <button data-test-subj="closeFromContent" onClick={onClose}>
    Close
  </button>
);

const open = (size?: CreatePushFlyoutParams['size']) => {
  // As the overlay service's flyout, which settles onClose however it is closed
  let settleOnClose: () => void = () => {};
  const onClose = new Promise<void>((resolve) => {
    settleOnClose = resolve;
  });
  const close = jest.fn(() => settleOnClose());
  const openFlyout = jest.fn((content: ReactElement) => {
    render(content);
    return { close, onClose };
  });
  const coreStart = { overlays: { openFlyout } } as unknown as CoreStart;
  const closed = createPushFlyout({
    FlyoutComponent,
    coreStart,
    share: {} as SharePluginStart,
    data: { dataViews: {} } as DataPublicPluginStart,
    dashboardService: {} as DashboardStart,
    size,
    ariaLabelledBy: 'title-id',
    'data-test-subj': 'myFlyout',
  });
  return { openFlyout, close, closed, replace: settleOnClose };
};

describe('createPushFlyout', () => {
  it('opens a resizable push flyout which leaves the page usable', () => {
    const { openFlyout } = open();

    expect(openFlyout).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: 'push',
        resizable: true,
        ownFocus: false,
        'aria-labelledby': 'title-id',
        'data-test-subj': 'myFlyout',
      })
    );
  });

  it('opens at the width it is given, or 35% of the window by default', () => {
    expect(open(600).openFlyout).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ size: 600 })
    );
    expect(open().openFlyout).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ size: '35vw' })
    );
  });

  it('closes the flyout, and resolves, when its content closes it', async () => {
    const { close, closed } = open();

    fireEvent.click(screen.getByTestId('closeFromContent'));

    await expect(closed).resolves.toBeUndefined();
    expect(close).toHaveBeenCalled();
  });

  it('closes the flyout, and resolves, when the flyout is closed', async () => {
    const { openFlyout, close, closed } = open();
    const [[, { onClose }]] = openFlyout.mock.calls as unknown as Array<
      [ReactElement, { onClose: () => void }]
    >;

    onClose();

    await expect(closed).resolves.toBeUndefined();
    expect(close).toHaveBeenCalled();
  });

  it('resolves when another flyout replaces it', async () => {
    const { close, closed, replace } = open();

    replace();

    await expect(closed).resolves.toBeUndefined();
    expect(close).not.toHaveBeenCalled();
  });
});
