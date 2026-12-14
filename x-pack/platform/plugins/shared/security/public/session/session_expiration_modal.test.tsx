/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, render } from '@testing-library/react';
import React from 'react';
import { BehaviorSubject, of } from 'rxjs';

import { I18nProvider } from '@kbn/i18n-react';

import { SessionExpirationModal } from './session_expiration_modal';
import type { SessionState } from './session_timeout';
import { SESSION_GRACE_PERIOD_MS } from '../../common/constants';

describe('SessionExpirationModal', () => {
  it('renders modal when session state is available', () => {
    const sessionState$ = of<SessionState>({
      lastExtensionTime: Date.now(),
      expiresInMs: 60 * 1000,
      canBeExtended: true,
    });
    const onExtend = jest.fn();
    const onClose = jest.fn();

    const { getByTestId } = render(
      <I18nProvider>
        <SessionExpirationModal
          sessionState$={sessionState$}
          onExtend={onExtend}
          onClose={onClose}
        />
      </I18nProvider>
    );

    const extendButton = getByTestId('session-expiration-extend-button');

    expect(extendButton).toHaveTextContent('Stay logged in');
    expect(extendButton).toHaveFocus();
  });

  it('renders null when session state is not available', () => {
    const sessionState$ = of(null);
    const onExtend = jest.fn();
    const onClose = jest.fn();

    const { container } = render(
      <I18nProvider>
        <SessionExpirationModal
          // @ts-expect-error - we want to test the null case
          sessionState$={sessionState$}
          onExtend={onExtend}
          onClose={onClose}
        />
      </I18nProvider>
    );

    expect(container.firstChild).toBeNull();
  });

  it('renders null when expiresInMs is not available', () => {
    const sessionState$ = of<SessionState>({
      lastExtensionTime: Date.now(),
      expiresInMs: null,
      canBeExtended: true,
    });
    const onExtend = jest.fn();
    const onClose = jest.fn();

    const { container } = render(
      <I18nProvider>
        <SessionExpirationModal
          sessionState$={sessionState$}
          onExtend={onExtend}
          onClose={onClose}
        />
      </I18nProvider>
    );

    expect(container.firstChild).toBeNull();
  });

  it('has proper accessibility attributes', () => {
    const sessionState$ = of<SessionState>({
      lastExtensionTime: Date.now(),
      expiresInMs: 60 * 1000,
      canBeExtended: true,
    });
    const onExtend = jest.fn();
    const onClose = jest.fn();

    const { queryByRole, getByText } = render(
      <I18nProvider>
        <SessionExpirationModal
          sessionState$={sessionState$}
          onExtend={onExtend}
          onClose={onClose}
        />
      </I18nProvider>
    );

    const modal = queryByRole('dialog');
    expect(modal).toHaveAttribute('aria-labelledby', 'session-expiration-modal-title');
    expect(getByText('Session timeout')).toHaveAttribute('id', 'session-expiration-modal-title');
  });

  it('announces the warning and reminders from inside the modal', () => {
    jest.useFakeTimers();
    try {
      const sessionState$ = of<SessionState>({
        lastExtensionTime: Date.now(),
        expiresInMs: 2 * 60 * 1000 + SESSION_GRACE_PERIOD_MS,
        canBeExtended: true,
      });

      const { getByRole, getByTestId } = render(
        <I18nProvider>
          <SessionExpirationModal
            sessionState$={sessionState$}
            onExtend={jest.fn()}
            onClose={jest.fn()}
          />
        </I18nProvider>
      );

      const announcement = getByTestId('session-expiration-modal-announcement');
      expect(getByRole('dialog')).toContainElement(announcement);

      act(() => {
        jest.advanceTimersByTime(499);
      });
      expect(announcement).toHaveTextContent('');

      act(() => {
        jest.advanceTimersByTime(101);
      });
      expect(announcement).toHaveTextContent(
        'Session timeout. You will be logged out in 2 minutes. Select "Stay logged in" to keep working.'
      );

      act(() => {
        jest.advanceTimersByTime(10 * 1000);
      });
      expect(announcement).toHaveTextContent('');

      act(() => {
        jest.advanceTimersByTime(50 * 1000 - 600);
      });
      expect(announcement).toHaveTextContent(
        'Session timeout. You will be logged out in 1 minute. Select "Stay logged in" to keep working.'
      );

      act(() => {
        jest.advanceTimersByTime(45 * 1000);
      });
      expect(announcement).toHaveTextContent(
        'Session timeout. You will be logged out in 15 seconds. Select "Stay logged in" to keep working.'
      );
    } finally {
      jest.useRealTimers();
    }
  });

  describe('announcement', () => {
    const renderModal = (sessionState$: SessionState | BehaviorSubject<SessionState>) =>
      render(
        <I18nProvider>
          <SessionExpirationModal
            sessionState$={
              sessionState$ instanceof BehaviorSubject ? sessionState$ : of(sessionState$)
            }
            onExtend={jest.fn()}
            onClose={jest.fn()}
          />
        </I18nProvider>
      );

    const advanceBy = (ms: number) =>
      act(() => {
        jest.advanceTimersByTime(ms);
      });

    const visibilityStateMock = jest.spyOn(document, 'visibilityState', 'get');

    beforeEach(() => {
      jest.useFakeTimers();
      visibilityStateMock.mockReturnValue('visible');
    });

    afterEach(() => {
      jest.useRealTimers();
      visibilityStateMock.mockReset();
    });

    it('announces the time actually left when the session state is stale', () => {
      const { getByTestId } = renderModal({
        lastExtensionTime: Date.now() - 25 * 60 * 1000,
        expiresInMs: 30 * 60 * 1000 + SESSION_GRACE_PERIOD_MS,
        canBeExtended: true,
      });

      advanceBy(600);
      expect(getByTestId('session-expiration-modal-announcement')).toHaveTextContent(
        'Session timeout. You will be logged out in 5 minutes.'
      );
    });

    it('does not announce again when the session state is refreshed', () => {
      const sessionState$ = new BehaviorSubject<SessionState>({
        lastExtensionTime: Date.now(),
        expiresInMs: 3 * 60 * 1000 + SESSION_GRACE_PERIOD_MS,
        canBeExtended: true,
      });
      const { getByTestId } = renderModal(sessionState$);
      const announcement = getByTestId('session-expiration-modal-announcement');

      advanceBy(600);
      expect(announcement).toHaveTextContent('logged out in 3 minutes');

      advanceBy(10 * 1000);
      expect(announcement).toHaveTextContent('');

      act(() => {
        sessionState$.next({
          lastExtensionTime: Date.now(),
          expiresInMs: 2 * 60 * 1000 + 30 * 1000 + SESSION_GRACE_PERIOD_MS,
          canBeExtended: true,
        });
      });
      advanceBy(1000);
      expect(announcement).toHaveTextContent('');
    });

    it('announces again when a hidden tab becomes visible', () => {
      visibilityStateMock.mockReturnValue('hidden');
      const { getByTestId } = renderModal({
        lastExtensionTime: Date.now(),
        expiresInMs: 3 * 60 * 1000 + SESSION_GRACE_PERIOD_MS,
        canBeExtended: true,
      });
      const announcement = getByTestId('session-expiration-modal-announcement');

      advanceBy(30 * 1000);
      expect(announcement).toHaveTextContent('');

      visibilityStateMock.mockReturnValue('visible');
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      advanceBy(600);
      expect(announcement).toHaveTextContent(
        'Session timeout. You will be logged out in 2 minutes. Select "Stay logged in" to keep working.'
      );
    });
  });
});
