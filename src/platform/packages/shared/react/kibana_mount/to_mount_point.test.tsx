/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FC } from 'react';
import React, { useEffect } from 'react';
import ReactDOM from 'react-dom';
import { createRoot } from 'react-dom/client';
import { act } from '@testing-library/react';
import { of, BehaviorSubject } from 'rxjs';
import { useEuiTheme } from '@elastic/eui';
import type { UseEuiTheme } from '@elastic/eui';
import type { RenderingService } from '@kbn/core-rendering-browser';
import type { CoreTheme } from '@kbn/core-theme-browser';
import { toMountPoint } from './to_mount_point';
import { analyticsServiceMock } from '@kbn/core-analytics-browser-mocks';
import { userProfileServiceMock } from '@kbn/core-user-profile-browser-mocks';
import { i18nServiceMock } from '@kbn/core-i18n-browser-mocks';

jest.mock('react-dom/client', () => {
  const actual = jest.requireActual<typeof import('react-dom/client')>('react-dom/client');
  return {
    ...actual,
    createRoot: jest.fn(actual.createRoot),
  };
});

describe('toMountPoint', () => {
  let euiTheme: UseEuiTheme;
  const i18n = i18nServiceMock.createStartContract();
  const analytics = analyticsServiceMock.createAnalyticsServiceStart();
  const userProfile = userProfileServiceMock.createStart();

  const InnerComponent: FC = () => {
    const theme = useEuiTheme();
    useEffect(() => {
      euiTheme = theme;
    }, [theme]);
    return <div>foo</div>;
  };

  const flushPromises = async () => {
    await new Promise<void>(async (resolve, reject) => {
      try {
        setTimeout(() => resolve(), 20);
      } catch (error) {
        reject(error);
      }
    });
  };

  beforeEach(() => {
    jest.mocked(createRoot).mockClear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('exposes the euiTheme when `theme$` is provided', async () => {
    const theme = { theme$: of<CoreTheme>({ darkMode: true, name: 'borealis' }) };
    const mount = toMountPoint(<InnerComponent />, { theme, i18n, analytics, userProfile });

    const targetEl = document.createElement('div');
    mount(targetEl);

    await flushPromises();

    expect(euiTheme!.colorMode).toEqual('DARK');
  });

  it('propagates changes of the theme$ observable', async () => {
    const theme$ = new BehaviorSubject<CoreTheme>({ darkMode: true, name: 'borealis' });

    const mount = toMountPoint(<InnerComponent />, {
      theme: { theme$ },
      i18n,
      analytics,
      userProfile,
    });

    const targetEl = document.createElement('div');
    mount(targetEl);

    await flushPromises();

    expect(euiTheme!.colorMode).toEqual('DARK');

    await act(async () => {
      theme$.next({ darkMode: false, name: 'borealis' });
    });
    await flushPromises();

    expect(euiTheme!.colorMode).toEqual('LIGHT');
  });

  it('defaults to legacy ReactDOM.render and preserves __reactMount__ in non-production', () => {
    const legacyRenderSpy = jest.spyOn(ReactDOM, 'render');
    const legacyUnmountSpy = jest.spyOn(ReactDOM, 'unmountComponentAtNode');
    const rendering: RenderingService = {
      addContext: jest.fn((node) => <div data-test-context="preferred">{node}</div>),
    };
    const node = <span>legacy mount</span>;

    const mount = toMountPoint(node, rendering);
    expect((mount as { __reactMount__?: React.ReactNode }).__reactMount__).toBe(node);

    const targetEl = document.createElement('div');
    let unmount!: () => void;
    act(() => {
      unmount = mount(targetEl);
    });

    expect(createRoot).not.toHaveBeenCalled();
    expect(legacyRenderSpy).toHaveBeenCalledTimes(1);
    expect(targetEl.textContent).toBe('legacy mount');

    act(() => {
      unmount();
    });

    expect(legacyUnmountSpy).toHaveBeenCalledWith(targetEl);
    expect(targetEl.innerHTML).toBe('');
  });

  it('uses createRoot when { concurrent: true } with RenderingService and preserves __reactMount__', () => {
    const legacyRenderSpy = jest.spyOn(ReactDOM, 'render');
    const legacyUnmountSpy = jest.spyOn(ReactDOM, 'unmountComponentAtNode');
    const rendering: RenderingService = {
      addContext: jest.fn((node) => <div data-test-context="preferred">{node}</div>),
    };
    const onCleanup = jest.fn();
    const Content = () => {
      useEffect(() => onCleanup, []);
      return <span>concurrent preferred</span>;
    };
    const node = <Content />;

    const mount = toMountPoint(node, rendering, { concurrent: true });
    expect((mount as { __reactMount__?: React.ReactNode }).__reactMount__).toBe(node);

    const targetEl = document.createElement('div');
    let unmount!: () => void;
    act(() => {
      unmount = mount(targetEl);
    });

    expect(createRoot).toHaveBeenCalledWith(targetEl);
    expect(legacyRenderSpy).not.toHaveBeenCalled();
    expect(targetEl.querySelector('[data-test-context="preferred"]')?.textContent).toBe(
      'concurrent preferred'
    );

    act(() => {
      unmount();
    });

    expect(legacyUnmountSpy).not.toHaveBeenCalled();
    expect(onCleanup).toHaveBeenCalledTimes(1);
    expect(targetEl.innerHTML).toBe('');
  });

  it('uses createRoot when { concurrent: true } with deprecated params and preserves __reactMount__', () => {
    const legacyRenderSpy = jest.spyOn(ReactDOM, 'render');
    const legacyUnmountSpy = jest.spyOn(ReactDOM, 'unmountComponentAtNode');
    const theme = { theme$: of<CoreTheme>({ darkMode: true, name: 'borealis' }) };
    const onCleanup = jest.fn();
    const Content = () => {
      useEffect(() => onCleanup, []);
      return <span>concurrent deprecated</span>;
    };
    const node = <Content />;

    const mount = toMountPoint(node, { theme, i18n, analytics, userProfile }, { concurrent: true });
    expect((mount as { __reactMount__?: React.ReactNode }).__reactMount__).toBe(node);

    const targetEl = document.createElement('div');
    let unmount!: () => void;
    act(() => {
      unmount = mount(targetEl);
    });

    expect(createRoot).toHaveBeenCalledWith(targetEl);
    expect(legacyRenderSpy).not.toHaveBeenCalled();
    expect(targetEl.textContent).toBe('concurrent deprecated');

    act(() => {
      unmount();
    });

    expect(legacyUnmountSpy).not.toHaveBeenCalled();
    expect(onCleanup).toHaveBeenCalledTimes(1);
    expect(targetEl.innerHTML).toBe('');
  });
});
