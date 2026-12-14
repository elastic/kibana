/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { act, render } from '@testing-library/react';
import React from 'react';
import { BehaviorSubject, of } from 'rxjs';

import { coreMock } from '@kbn/core/public/mocks';
import { I18nProvider } from '@kbn/i18n-react';

import { createSessionExpirationToast, SessionExpirationToast } from './session_expiration_toast';
import type { SessionState } from './session_timeout';
import { SESSION_GRACE_PERIOD_MS } from '../../common/constants';

describe('createSessionExpirationToast', () => {
  it('creates a toast', () => {
    const coreStart = coreMock.createStart();
    const sessionState$ = of<SessionState>({
      lastExtensionTime: Date.now(),
      expiresInMs: 60 * 1000,
      canBeExtended: true,
    });
    const onClose = jest.fn();
    const toast = createSessionExpirationToast(
      coreStart,
      sessionState$,
      onClose,
      coreStart.notifications.screenReader.notify
    );

    expect(toast).toEqual(
      expect.objectContaining({
        color: 'warning',
        iconType: 'clock',
        onClose: expect.any(Function),
        text: expect.any(Function),
        title: expect.any(String),
        toastLifeTimeMs: 2147483647,
      })
    );
  });
});

describe('SessionExpirationToast', () => {
  it('renders session expiration time in minutes when >= 60s remaining', () => {
    const sessionState$ = of<SessionState>({
      lastExtensionTime: Date.now(),
      expiresInMs: 60 * 2000,
      canBeExtended: true,
    });

    const { getByText } = render(
      <I18nProvider>
        <SessionExpirationToast sessionState$={sessionState$} notifyScreenReader={jest.fn()} />
      </I18nProvider>
    );
    getByText(/You will be logged out in [0-9]+ minutes/);
  });

  it('renders session expiration time in seconds when < 60s remaining', () => {
    const sessionState$ = of<SessionState>({
      lastExtensionTime: Date.now(),
      expiresInMs: 60 * 900,
      canBeExtended: true,
    });

    const { getByText } = render(
      <I18nProvider>
        <SessionExpirationToast sessionState$={sessionState$} notifyScreenReader={jest.fn()} />
      </I18nProvider>
    );
    getByText(/You will be logged out in [0-9]+ seconds/);
  });

  it('announces a reminder 60 and 15 seconds before logout', () => {
    jest.useFakeTimers();
    try {
      const notifyScreenReader = jest.fn();
      const sessionState$ = of<SessionState>({
        lastExtensionTime: Date.now(),
        expiresInMs: 2 * 60 * 1000 + SESSION_GRACE_PERIOD_MS,
        canBeExtended: false,
      });

      render(
        <I18nProvider>
          <SessionExpirationToast
            sessionState$={sessionState$}
            notifyScreenReader={notifyScreenReader}
          />
        </I18nProvider>
      );

      act(() => {
        jest.advanceTimersByTime(60 * 1000 - 1);
      });
      expect(notifyScreenReader).not.toHaveBeenCalled();

      act(() => {
        jest.advanceTimersByTime(1);
      });
      expect(notifyScreenReader).toHaveBeenCalledTimes(1);
      expect(notifyScreenReader).toHaveBeenLastCalledWith(
        'Session timeout. You will be logged out in 1 minute. Please save your work and log in again.',
        { key: 'sessionExpirationReminder' }
      );

      act(() => {
        jest.advanceTimersByTime(45 * 1000);
      });
      expect(notifyScreenReader).toHaveBeenCalledTimes(2);
      expect(notifyScreenReader).toHaveBeenLastCalledWith(
        'Session timeout. You will be logged out in 15 seconds. Please save your work and log in again.',
        { key: 'sessionExpirationReminder' }
      );
    } finally {
      jest.useRealTimers();
    }
  });

  describe('when the tab visibility changes', () => {
    const visibilityStateMock = jest.spyOn(document, 'visibilityState', 'get');

    const setVisibility = (visibilityState: DocumentVisibilityState) => {
      visibilityStateMock.mockReturnValue(visibilityState);
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
    };

    const advanceBySeconds = (seconds: number) =>
      act(() => {
        jest.advanceTimersByTime(seconds * 1000);
      });

    const renderToast = (sessionState$: BehaviorSubject<SessionState>) => {
      const notifyScreenReader = jest.fn();
      render(
        <I18nProvider>
          <SessionExpirationToast
            sessionState$={sessionState$}
            notifyScreenReader={notifyScreenReader}
          />
        </I18nProvider>
      );
      return notifyScreenReader;
    };

    beforeEach(() => {
      jest.useFakeTimers();
      visibilityStateMock.mockReturnValue('visible');
    });

    afterEach(() => {
      jest.useRealTimers();
      visibilityStateMock.mockReset();
    });

    it('does not announce the warning when it appears, since core announces the toast', () => {
      const notifyScreenReader = renderToast(
        new BehaviorSubject<SessionState>({
          lastExtensionTime: Date.now(),
          expiresInMs: 3 * 60 * 1000 + SESSION_GRACE_PERIOD_MS,
          canBeExtended: false,
        })
      );

      advanceBySeconds(30);
      expect(notifyScreenReader).not.toHaveBeenCalled();
    });

    it('announces the time actually left when a hidden tab becomes visible', () => {
      visibilityStateMock.mockReturnValue('hidden');
      const notifyScreenReader = renderToast(
        new BehaviorSubject<SessionState>({
          lastExtensionTime: Date.now(),
          expiresInMs: 70 * 1000 + SESSION_GRACE_PERIOD_MS,
          canBeExtended: false,
        })
      );

      // The 60 and 15 second reminders are due while the tab is hidden
      advanceBySeconds(60);
      notifyScreenReader.mockClear();

      setVisibility('visible');
      advanceBySeconds(0.5);
      expect(notifyScreenReader).toHaveBeenCalledTimes(1);
      expect(notifyScreenReader).toHaveBeenLastCalledWith(
        'Session timeout. You will be logged out in 10 seconds. Please save your work and log in again.',
        { key: 'sessionExpirationReminder' }
      );
    });

    it('does not announce while the tab is hidden', () => {
      const notifyScreenReader = renderToast(
        new BehaviorSubject<SessionState>({
          lastExtensionTime: Date.now(),
          expiresInMs: 3 * 60 * 1000 + SESSION_GRACE_PERIOD_MS,
          canBeExtended: false,
        })
      );

      setVisibility('hidden');
      advanceBySeconds(30);
      expect(notifyScreenReader).not.toHaveBeenCalled();
    });
  });
});
