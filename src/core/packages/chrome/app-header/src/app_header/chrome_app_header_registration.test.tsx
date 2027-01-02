/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render } from '@testing-library/react';
import { ChromeServiceProvider } from '@kbn/core-chrome-browser-context';
import { chromeServiceMock } from '@kbn/core-chrome-browser-mocks';
import type { AppHeaderStatusSummary, ChromeAppHeaderConfig } from '@kbn/core-chrome-browser';
import {
  ChromeAppHeaderRegistration,
  useChromeAppHeaderRegistration,
} from './chrome_app_header_registration';

const Registration = ({ config }: { config: ChromeAppHeaderConfig }) => {
  useChromeAppHeaderRegistration(config);
  return null;
};

describe('useChromeAppHeaderRegistration', () => {
  it('unregisters the previous config before registering an update', () => {
    const chrome = chromeServiceMock.createStartContract();
    chrome.getChromeStyle.mockReturnValue('project');

    const firstUnregister = jest.fn();
    const secondUnregister = jest.fn();
    chrome.appHeader.set.mockReturnValueOnce(firstUnregister).mockReturnValueOnce(secondUnregister);

    const { rerender, unmount } = render(
      <ChromeServiceProvider value={{ chrome }}>
        <Registration config={{ title: 'First' }} />
      </ChromeServiceProvider>
    );

    expect(firstUnregister).not.toHaveBeenCalled();

    rerender(
      <ChromeServiceProvider value={{ chrome }}>
        <Registration config={{ title: 'Second' }} />
      </ChromeServiceProvider>
    );

    expect(firstUnregister).toHaveBeenCalledTimes(1);
    expect(secondUnregister).not.toHaveBeenCalled();

    unmount();

    expect(secondUnregister).toHaveBeenCalledTimes(1);
  });

  it('registers metadata updates from component props', () => {
    const chrome = chromeServiceMock.createStartContract();
    chrome.getChromeStyle.mockReturnValue('project');
    chrome.appHeader.set.mockReturnValue(jest.fn());

    const { rerender } = render(
      <ChromeServiceProvider value={{ chrome }}>
        <ChromeAppHeaderRegistration metadata={[{ type: 'text', label: 'Created by: analyst' }]} />
      </ChromeServiceProvider>
    );

    rerender(
      <ChromeServiceProvider value={{ chrome }}>
        <ChromeAppHeaderRegistration metadata={[{ type: 'text', label: 'Updated by: analyst' }]} />
      </ChromeServiceProvider>
    );

    expect(chrome.appHeader.set).toHaveBeenLastCalledWith({
      title: undefined,
      back: undefined,
      tabs: undefined,
      badges: undefined,
      menu: undefined,
      favorite: undefined,
      share: undefined,
      experimentalDashboardAiAction: undefined,
      metadata: [{ type: 'text', label: 'Updated by: analyst' }],
      spacing: undefined,
    });
  });

  it('registers statusSummary from component props', () => {
    const chrome = chromeServiceMock.createStartContract();
    chrome.getChromeStyle.mockReturnValue('project');
    chrome.appHeader.set.mockReturnValue(jest.fn());
    const statusSummary: AppHeaderStatusSummary = {
      total: 220,
      popoverTitle: 'Agent status',
      statuses: [{ label: 'Healthy', count: 200, color: 'success' }],
    };

    render(
      <ChromeServiceProvider value={{ chrome }}>
        <ChromeAppHeaderRegistration statusSummary={statusSummary} />
      </ChromeServiceProvider>
    );

    expect(chrome.appHeader.set).toHaveBeenLastCalledWith({
      title: undefined,
      back: undefined,
      tabs: undefined,
      badges: undefined,
      menu: undefined,
      favorite: undefined,
      share: undefined,
      experimentalDashboardAiAction: undefined,
      statusSummary,
      spacing: undefined,
    });
  });

  it.each([
    ['description', { description: 'Policy description' }],
    ['metadata', { metadata: [{ type: 'text', label: 'Draft' }] }],
  ] as const)('registers %s instead of statusSummary when both are passed', (_, secondary) => {
    const chrome = chromeServiceMock.createStartContract();
    chrome.getChromeStyle.mockReturnValue('project');
    chrome.appHeader.set.mockReturnValue(jest.fn());
    // Invalid by type on purpose: covers JS consumers passing more than one secondary content.
    const props = {
      ...secondary,
      statusSummary: {
        total: 220,
        popoverTitle: 'Agent status',
        statuses: [{ label: 'Healthy', count: 200, color: 'success' }],
      },
    } as unknown as ChromeAppHeaderConfig;

    render(
      <ChromeServiceProvider value={{ chrome }}>
        <ChromeAppHeaderRegistration {...props} />
      </ChromeServiceProvider>
    );

    expect(chrome.appHeader.set).toHaveBeenLastCalledWith({
      title: undefined,
      back: undefined,
      tabs: undefined,
      badges: undefined,
      menu: undefined,
      favorite: undefined,
      share: undefined,
      experimentalDashboardAiAction: undefined,
      ...secondary,
      spacing: undefined,
    });
  });

  it('registers statusSummary when metadata is empty', () => {
    const chrome = chromeServiceMock.createStartContract();
    chrome.getChromeStyle.mockReturnValue('project');
    chrome.appHeader.set.mockReturnValue(jest.fn());
    const statusSummary: AppHeaderStatusSummary = {
      total: 220,
      popoverTitle: 'Agent status',
      statuses: [{ label: 'Healthy', count: 200, color: 'success' }],
    };
    // Invalid by type on purpose: an empty metadata array must not hide the status summary.
    const props = { metadata: [], statusSummary } as unknown as ChromeAppHeaderConfig;

    render(
      <ChromeServiceProvider value={{ chrome }}>
        <ChromeAppHeaderRegistration {...props} />
      </ChromeServiceProvider>
    );

    expect(chrome.appHeader.set).toHaveBeenLastCalledWith({
      title: undefined,
      back: undefined,
      tabs: undefined,
      badges: undefined,
      menu: undefined,
      favorite: undefined,
      share: undefined,
      experimentalDashboardAiAction: undefined,
      statusSummary,
      spacing: undefined,
    });
  });
});
