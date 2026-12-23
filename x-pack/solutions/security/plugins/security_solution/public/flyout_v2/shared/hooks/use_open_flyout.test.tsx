/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PropsWithChildren } from 'react';
import React from 'react';
import { renderHook } from '@testing-library/react';
import type { OverlaySystemFlyoutOpenOptions } from '@kbn/core-overlays-browser';
import { FlyoutSessionContextProvider } from '../../session_context';
import { useOpenFlyout } from './use_open_flyout';
import { useKibana } from '../../../common/lib/kibana';
import { useIsInSecurityApp } from '../../../common/hooks/is_in_security_app';
import { flyoutProviders } from '../components/flyout_provider';
import { FLYOUT_WIDTH_LOCAL_STORAGE } from '../constants/local_storage';
import {
  FlyoutV2EventTypes,
  FLYOUT_ORIGIN,
  FLYOUT_SURFACE,
  FLYOUT_TYPE,
  FLYOUT_TOOL,
  FLYOUT_SESSION_KIND,
} from '../../../common/lib/telemetry';

jest.mock('react-redux-v7', () => ({
  ...jest.requireActual('react-redux-v7'),
  useStore: jest.fn(() => ({})),
}));
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useHistory: jest.fn(() => ({})),
}));
jest.mock('../../../common/lib/kibana');
jest.mock('../../../common/hooks/is_in_security_app');
jest.mock('../components/flyout_provider', () => ({
  flyoutProviders: jest.fn(() => 'FLYOUT_CONTENT'),
}));

const mockOpenSystemFlyout = jest.fn();
const mockReportEvent = jest.fn();
const mockStorage = { get: jest.fn(), set: jest.fn() };

/** Builds a deferred `OverlayRef`-like value, letting the test resolve `onClose` on demand. */
const createOverlayRef = () => {
  let resolveClose: () => void = () => {};
  const onClose = new Promise<void>((resolve) => {
    resolveClose = resolve;
  });
  return {
    ref: { onClose, close: jest.fn(), setTitle: jest.fn() },
    resolveClose: () => resolveClose(),
  };
};

describe('useOpenFlyout', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useKibana as jest.Mock).mockReturnValue({
      services: {
        overlays: { openSystemFlyout: mockOpenSystemFlyout },
        telemetry: { reportEvent: mockReportEvent },
        storage: mockStorage,
      },
    });
    (useIsInSecurityApp as jest.Mock).mockReturnValue(true);
    // No persisted preference by default → falls back to 'overlay'.
    mockStorage.get.mockReturnValue(undefined);
  });

  it('opens the system flyout with the wrapped children and given properties', () => {
    mockOpenSystemFlyout.mockReturnValue(createOverlayRef().ref);

    const { result } = renderHook(() => useOpenFlyout());
    result.current(<div>{'content'}</div>, { size: 's', session: 'start' });

    expect(flyoutProviders).toHaveBeenCalledTimes(1);
    expect(mockOpenSystemFlyout).toHaveBeenCalledWith('FLYOUT_CONTENT', {
      size: 's',
      session: 'start',
      type: 'overlay',
      defaultSize: 's',
      onResize: expect.any(Function),
    });
  });

  it('injects the persisted push/overlay preference from storage', () => {
    mockStorage.get.mockImplementation((key: string) =>
      key === FLYOUT_WIDTH_LOCAL_STORAGE ? undefined : 'push'
    );
    mockOpenSystemFlyout.mockReturnValue(createOverlayRef().ref);

    const { result } = renderHook(() => useOpenFlyout());
    result.current(<div />, { size: 's', session: 'start' });

    expect(mockOpenSystemFlyout).toHaveBeenCalledWith(
      'FLYOUT_CONTENT',
      expect.objectContaining({ size: 's', session: 'start', type: 'push' })
    );
  });

  it('lets an explicit type override the persisted preference', () => {
    mockStorage.get.mockImplementation((key: string) =>
      key === FLYOUT_WIDTH_LOCAL_STORAGE ? undefined : 'push'
    );
    mockOpenSystemFlyout.mockReturnValue(createOverlayRef().ref);

    const { result } = renderHook(() => useOpenFlyout());
    result.current(<div />, { size: 's', session: 'start', type: 'overlay' });

    expect(mockOpenSystemFlyout).toHaveBeenCalledWith(
      'FLYOUT_CONTENT',
      expect.objectContaining({ size: 's', session: 'start', type: 'overlay' })
    );
  });

  it('restores the persisted main width and wires resize capture for main flyouts', () => {
    mockStorage.get.mockImplementation((key: string) =>
      key === FLYOUT_WIDTH_LOCAL_STORAGE ? 720 : undefined
    );
    mockOpenSystemFlyout.mockReturnValue(createOverlayRef().ref);

    const { result } = renderHook(() => useOpenFlyout());
    result.current(<div />, { size: 's', session: 'start' });

    expect(mockOpenSystemFlyout).toHaveBeenCalledWith(
      'FLYOUT_CONTENT',
      expect.objectContaining({ size: 720, defaultSize: 's', onResize: expect.any(Function) })
    );
  });

  it('opens at a pinned session size instead of the persisted Security width', () => {
    mockStorage.get.mockImplementation((key: string) =>
      key === FLYOUT_WIDTH_LOCAL_STORAGE ? 720 : undefined
    );
    mockOpenSystemFlyout.mockReturnValue(createOverlayRef().ref);

    const { result } = renderHook(() => useOpenFlyout(), {
      wrapper: ({ children }: PropsWithChildren) => (
        <FlyoutSessionContextProvider value={{ session: 'start', size: 640 }}>
          {children}
        </FlyoutSessionContextProvider>
      ),
    });
    result.current(<div />, { size: 's', session: 'start', maxWidth: 1200 });

    const properties = mockOpenSystemFlyout.mock.calls[0][1];
    expect(properties.size).toBe(640);
    expect(properties.maxWidth).toBe(false);
    expect(properties.defaultSize).toBe(640);
    expect(properties.onResize).toBeUndefined();
    expect(mockStorage.set).not.toHaveBeenCalled();

    const openedSession = (flyoutProviders as jest.Mock).mock.calls[0][0].children.props.value;
    expect(openedSession.size).toBeUndefined();
    expect(openedSession.type).toBeUndefined();
  });

  it('accepts a named EUI size as the pinned session size', () => {
    mockStorage.get.mockImplementation((key: string) =>
      key === FLYOUT_WIDTH_LOCAL_STORAGE ? 720 : undefined
    );
    mockOpenSystemFlyout.mockReturnValue(createOverlayRef().ref);
    const size: OverlaySystemFlyoutOpenOptions['size'] = 'm';

    const { result } = renderHook(() => useOpenFlyout(), {
      wrapper: ({ children }: PropsWithChildren) => (
        <FlyoutSessionContextProvider value={{ session: 'start', size }}>
          {children}
        </FlyoutSessionContextProvider>
      ),
    });
    result.current(<div />, { size: 's', session: 'start' });

    const properties = mockOpenSystemFlyout.mock.calls[0][1];
    expect(properties.size).toBe('m');
    expect(properties.defaultSize).toBe('m');
    expect(properties.maxWidth).toBe(false);
  });

  it('ignores a pinned session size for a child flyout', () => {
    mockStorage.get.mockImplementation((key: string) =>
      key === FLYOUT_WIDTH_LOCAL_STORAGE ? 720 : undefined
    );
    mockOpenSystemFlyout.mockReturnValue(createOverlayRef().ref);

    const { result } = renderHook(() => useOpenFlyout(), {
      wrapper: ({ children }: PropsWithChildren) => (
        <FlyoutSessionContextProvider value={{ session: 'start', size: 640 }}>
          {children}
        </FlyoutSessionContextProvider>
      ),
    });
    result.current(<div />, { size: 's', session: 'inherit' });

    const properties = mockOpenSystemFlyout.mock.calls[0][1];
    expect(properties.size).toBe('s');
    expect(properties.defaultSize).toBeUndefined();
    expect(properties.onResize).toBeUndefined();
    expect(properties.maxWidth).toBeUndefined();
  });

  it('keeps the caller size when width persistence is disabled', () => {
    mockStorage.get.mockImplementation((key: string) =>
      key === FLYOUT_WIDTH_LOCAL_STORAGE ? 720 : undefined
    );
    mockOpenSystemFlyout.mockReturnValue(createOverlayRef().ref);

    const { result } = renderHook(() => useOpenFlyout());
    result.current(
      <div />,
      { size: 's', session: 'start', maxWidth: false },
      undefined,
      undefined,
      {
        persistWidth: false,
      }
    );

    const properties = mockOpenSystemFlyout.mock.calls[0][1];
    expect(properties.size).toBe('s');
    expect(properties.maxWidth).toBe(false);
    expect(properties.defaultSize).toBeUndefined();
    expect(properties.onResize).toBeUndefined();
  });

  it('does not persist or restore a width for tool flyouts', () => {
    // A saved width exists, but tool flyouts must ignore it (they can open side-by-side).
    mockStorage.get.mockImplementation((key: string) =>
      key === FLYOUT_WIDTH_LOCAL_STORAGE ? 720 : undefined
    );
    mockOpenSystemFlyout.mockReturnValue(createOverlayRef().ref);

    const { result } = renderHook(() => useOpenFlyout());
    result.current(
      <div />,
      { size: 'm', session: 'start' },
      {
        surface: FLYOUT_SURFACE.TOOL,
        tool: FLYOUT_TOOL.ANALYZER,
        flyoutType: FLYOUT_TYPE.DOCUMENT,
        session: FLYOUT_SESSION_KIND.START,
      }
    );

    const properties = mockOpenSystemFlyout.mock.calls[0][1];
    expect(properties.size).toBe('m'); // keeps its named default, not the saved width
    expect(properties.defaultSize).toBeUndefined();
    expect(properties.onResize).toBeUndefined();
  });

  it('does not apply a numeric size or resize capture to child flyouts', () => {
    mockStorage.get.mockImplementation((key: string) =>
      key === FLYOUT_WIDTH_LOCAL_STORAGE ? 720 : undefined
    );
    mockOpenSystemFlyout.mockReturnValue(createOverlayRef().ref);

    const { result } = renderHook(() => useOpenFlyout());
    result.current(<div />, { size: 's', session: 'inherit' });

    const properties = mockOpenSystemFlyout.mock.calls[0][1];
    expect(properties.size).toBe('s');
    expect(properties.defaultSize).toBeUndefined();
    expect(properties.onResize).toBeUndefined();
  });

  it('opens a child flyout one size down when it would be size m, as EUI does not allow a parent and child both at m', () => {
    mockOpenSystemFlyout.mockReturnValue(createOverlayRef().ref);

    const { result } = renderHook(() => useOpenFlyout());
    result.current(<div />, { size: 'm', session: 'inherit' });

    expect(mockOpenSystemFlyout.mock.calls[0][1].size).toBe('s');
  });

  it('keeps size m for a main flyout', () => {
    mockOpenSystemFlyout.mockReturnValue(createOverlayRef().ref);

    const { result } = renderHook(() => useOpenFlyout());
    result.current(<div />, { size: 'm', session: 'start' });

    expect(mockOpenSystemFlyout.mock.calls[0][1].size).toBe('m');
  });

  it('persists the main width when the flyout reports a resize', () => {
    mockOpenSystemFlyout.mockReturnValue(createOverlayRef().ref);

    const { result } = renderHook(() => useOpenFlyout());
    result.current(<div />, { size: 's', session: 'start' });

    const { onResize } = mockOpenSystemFlyout.mock.calls[0][1];
    onResize(812);

    expect(mockStorage.set).toHaveBeenCalledWith(FLYOUT_WIDTH_LOCAL_STORAGE, 812);
  });

  it('composes with, rather than overwrites, a caller-supplied onResize', () => {
    mockOpenSystemFlyout.mockReturnValue(createOverlayRef().ref);
    const callerOnResize = jest.fn();

    const { result } = renderHook(() => useOpenFlyout());
    result.current(<div />, { size: 's', session: 'start', onResize: callerOnResize });

    const { onResize } = mockOpenSystemFlyout.mock.calls[0][1];
    onResize(812);

    // Width is still persisted, and the caller's own handler still fires.
    expect(mockStorage.set).toHaveBeenCalledWith(FLYOUT_WIDTH_LOCAL_STORAGE, 812);
    expect(callerOnResize).toHaveBeenCalledWith(812);
  });

  it('returns the OverlayRef from openSystemFlyout', () => {
    const { ref } = createOverlayRef();
    mockOpenSystemFlyout.mockReturnValue(ref);

    const { result } = renderHook(() => useOpenFlyout());
    const returned = result.current(<div />, { size: 's', session: 'start' });

    expect(returned).toBe(ref);
  });

  it('does not report telemetry when no meta is given', () => {
    mockOpenSystemFlyout.mockReturnValue(createOverlayRef().ref);

    const { result } = renderHook(() => useOpenFlyout());
    result.current(<div />, { size: 's', session: 'start' });

    expect(mockReportEvent).not.toHaveBeenCalled();
  });

  it('reports the opened event immediately when meta is given', () => {
    mockOpenSystemFlyout.mockReturnValue(createOverlayRef().ref);

    const { result } = renderHook(() => useOpenFlyout());
    result.current(
      <div />,
      { size: 's', session: 'start' },
      {
        surface: FLYOUT_SURFACE.FLYOUT,
        flyoutType: FLYOUT_TYPE.DOCUMENT,
        session: FLYOUT_SESSION_KIND.START,
        origin: FLYOUT_ORIGIN.ALERTS_TABLE,
      }
    );

    expect(mockReportEvent).toHaveBeenCalledWith(FlyoutV2EventTypes.FlyoutOpened, {
      surface: FLYOUT_SURFACE.FLYOUT,
      flyoutType: FLYOUT_TYPE.DOCUMENT,
      tool: undefined,
      session: FLYOUT_SESSION_KIND.START,
      origin: FLYOUT_ORIGIN.ALERTS_TABLE,
    });
  });

  it('reports the closed event with a numeric duration once the flyout closes', async () => {
    const { ref, resolveClose } = createOverlayRef();
    mockOpenSystemFlyout.mockReturnValue(ref);

    const { result } = renderHook(() => useOpenFlyout());
    result.current(
      <div />,
      { size: 'm', session: 'inherit' },
      {
        surface: FLYOUT_SURFACE.TOOL,
        tool: FLYOUT_TOOL.ANALYZER,
        flyoutType: FLYOUT_TYPE.DOCUMENT,
        session: FLYOUT_SESSION_KIND.INHERIT,
      }
    );

    resolveClose();
    await ref.onClose;
    // Let the `.then()` chained on `onClose` inside the hook flush.
    await Promise.resolve();

    const closedCall = mockReportEvent.mock.calls.find(
      ([eventType]) => eventType === FlyoutV2EventTypes.FlyoutClosed
    );
    expect(closedCall).toBeDefined();
    expect(closedCall?.[1]).toEqual(
      expect.objectContaining({
        flyoutType: FLYOUT_TYPE.DOCUMENT,
        tool: FLYOUT_TOOL.ANALYZER,
        session: FLYOUT_SESSION_KIND.INHERIT,
        durationMs: expect.any(Number),
      })
    );
  });
});
