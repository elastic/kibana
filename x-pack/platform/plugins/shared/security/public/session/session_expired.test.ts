/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { applicationServiceMock } from '@kbn/core/public/mocks';

import { SessionExpired } from './session_expired';
import { LogoutReason } from '../../common/types';

describe('#logout', () => {
  const application = applicationServiceMock.createStartContract();
  const mockGetItem = jest.fn().mockReturnValue(null);
  const CURRENT_URL = '/foo/bar?baz=quz#quuz';
  const LOGOUT_URL = '/logout';
  const TENANT = '/some-basepath';

  beforeAll(() => {
    Object.defineProperty(window, 'sessionStorage', {
      value: {
        getItem: mockGetItem,
      },
      writable: true,
    });
  });

  beforeEach(() => {
    Object.defineProperty(window, 'location', {
      value: {
        pathname: CURRENT_URL,
        search: '',
        hash: '',
      },
      configurable: true,
    });
    application.navigateToUrl.mockClear();
    mockGetItem.mockReset();
  });

  afterAll(() => {
    delete (window as any).sessionStorage;
  });

  it(`redirects user to the logout URL with 'msg' and 'next' parameters`, async () => {
    const sessionExpired = new SessionExpired(application, LOGOUT_URL, TENANT);
    sessionExpired.logout(LogoutReason.SESSION_EXPIRED);

    const next = `&next=${encodeURIComponent(CURRENT_URL)}`;
    await expect(application.navigateToUrl).toHaveBeenCalledWith(
      `${LOGOUT_URL}?msg=SESSION_EXPIRED${next}`,
      { forceRedirect: true, skipAppLeave: true }
    );
  });

  it(`redirects user to the logout URL with custom reason 'msg'`, async () => {
    const sessionExpired = new SessionExpired(application, LOGOUT_URL, TENANT);
    sessionExpired.logout(LogoutReason.AUTHENTICATION_ERROR);

    const next = `&next=${encodeURIComponent(CURRENT_URL)}`;
    await expect(application.navigateToUrl).toHaveBeenCalledWith(
      `${LOGOUT_URL}?msg=AUTHENTICATION_ERROR${next}`,
      { forceRedirect: true, skipAppLeave: true }
    );
  });

  it(`redirects user to the logout URL with 'msg=SESSION_IDLE_TIMEOUT'`, async () => {
    const sessionExpired = new SessionExpired(application, LOGOUT_URL, TENANT);
    sessionExpired.logout(LogoutReason.SESSION_IDLE_TIMEOUT);

    const next = `&next=${encodeURIComponent(CURRENT_URL)}`;
    await expect(application.navigateToUrl).toHaveBeenCalledWith(
      `${LOGOUT_URL}?msg=SESSION_IDLE_TIMEOUT${next}`,
      { forceRedirect: true, skipAppLeave: true }
    );
  });

  it(`redirects user to the logout URL with 'msg=SESSION_LIFESPAN_TIMEOUT'`, async () => {
    const sessionExpired = new SessionExpired(application, LOGOUT_URL, TENANT);
    sessionExpired.logout(LogoutReason.SESSION_LIFESPAN_TIMEOUT);

    const next = `&next=${encodeURIComponent(CURRENT_URL)}`;
    await expect(application.navigateToUrl).toHaveBeenCalledWith(
      `${LOGOUT_URL}?msg=SESSION_LIFESPAN_TIMEOUT${next}`,
      { forceRedirect: true, skipAppLeave: true }
    );
  });

  describe('when called more than once', () => {
    const next = `&next=${encodeURIComponent(CURRENT_URL)}`;
    const redirectOptions = { forceRedirect: true, skipAppLeave: true };

    it('redirects only once for the same reason', () => {
      const sessionExpired = new SessionExpired(application, LOGOUT_URL, TENANT);
      sessionExpired.logout(LogoutReason.AUTHENTICATION_ERROR);
      sessionExpired.logout(LogoutReason.AUTHENTICATION_ERROR);

      expect(application.navigateToUrl).toHaveBeenCalledTimes(1);
    });

    it('keeps a session expiration reason when a generic reason follows', () => {
      const sessionExpired = new SessionExpired(application, LOGOUT_URL, TENANT);
      sessionExpired.logout(LogoutReason.SESSION_EXPIRED);
      sessionExpired.logout(LogoutReason.AUTHENTICATION_ERROR);

      expect(application.navigateToUrl).toHaveBeenCalledTimes(1);
      expect(application.navigateToUrl).toHaveBeenCalledWith(
        `${LOGOUT_URL}?msg=SESSION_EXPIRED${next}`,
        redirectOptions
      );
    });

    it('keeps the first specific reason when another specific reason follows', () => {
      const sessionExpired = new SessionExpired(application, LOGOUT_URL, TENANT);
      sessionExpired.logout(LogoutReason.SESSION_EXPIRED);
      sessionExpired.logout(LogoutReason.CONCURRENCY_LIMIT);

      expect(application.navigateToUrl).toHaveBeenCalledTimes(1);
      expect(application.navigateToUrl).toHaveBeenCalledWith(
        `${LOGOUT_URL}?msg=SESSION_EXPIRED${next}`,
        redirectOptions
      );
    });

    describe('when the page is still open after the redirect', () => {
      beforeEach(() => jest.useFakeTimers());
      afterEach(() => jest.useRealTimers());

      it('redirects again with the specific reason', () => {
        const sessionExpired = new SessionExpired(application, LOGOUT_URL, TENANT);
        sessionExpired.logout(LogoutReason.SESSION_EXPIRED);

        jest.advanceTimersByTime(9_999);
        sessionExpired.logout(LogoutReason.AUTHENTICATION_ERROR);
        expect(application.navigateToUrl).toHaveBeenCalledTimes(1);

        jest.advanceTimersByTime(1);
        sessionExpired.logout(LogoutReason.AUTHENTICATION_ERROR);
        expect(application.navigateToUrl).toHaveBeenCalledTimes(2);
        expect(application.navigateToUrl).toHaveBeenLastCalledWith(
          `${LOGOUT_URL}?msg=SESSION_EXPIRED${next}`,
          redirectOptions
        );
      });

      it('redirects again with a generic reason', () => {
        const sessionExpired = new SessionExpired(application, LOGOUT_URL, TENANT);
        sessionExpired.logout(LogoutReason.AUTHENTICATION_ERROR);

        jest.advanceTimersByTime(10_000);
        sessionExpired.logout(LogoutReason.AUTHENTICATION_ERROR);
        expect(application.navigateToUrl).toHaveBeenCalledTimes(2);
        expect(application.navigateToUrl).toHaveBeenLastCalledWith(
          `${LOGOUT_URL}?msg=AUTHENTICATION_ERROR${next}`,
          redirectOptions
        );
      });

      it('replaces a generic reason with a specific one', () => {
        const sessionExpired = new SessionExpired(application, LOGOUT_URL, TENANT);
        sessionExpired.logout(LogoutReason.AUTHENTICATION_ERROR);

        jest.advanceTimersByTime(10_000);
        sessionExpired.logout(LogoutReason.SESSION_IDLE_TIMEOUT);
        expect(application.navigateToUrl).toHaveBeenCalledTimes(2);
        expect(application.navigateToUrl).toHaveBeenLastCalledWith(
          `${LOGOUT_URL}?msg=SESSION_IDLE_TIMEOUT${next}`,
          redirectOptions
        );
      });

      it('waits the full timeout after a generic reason is replaced', () => {
        const sessionExpired = new SessionExpired(application, LOGOUT_URL, TENANT);
        sessionExpired.logout(LogoutReason.AUTHENTICATION_ERROR);

        jest.advanceTimersByTime(5_000);
        sessionExpired.logout(LogoutReason.SESSION_EXPIRED);

        jest.advanceTimersByTime(5_000);
        sessionExpired.logout(LogoutReason.AUTHENTICATION_ERROR);
        expect(application.navigateToUrl).toHaveBeenCalledTimes(2);
      });
    });

    it.each([
      LogoutReason.SESSION_EXPIRED,
      LogoutReason.SESSION_IDLE_TIMEOUT,
      LogoutReason.SESSION_LIFESPAN_TIMEOUT,
      LogoutReason.CONCURRENCY_LIMIT,
    ])('replaces a generic reason with %s', (reason) => {
      const sessionExpired = new SessionExpired(application, LOGOUT_URL, TENANT);
      sessionExpired.logout(LogoutReason.AUTHENTICATION_ERROR);
      sessionExpired.logout(reason);

      expect(application.navigateToUrl).toHaveBeenCalledTimes(2);
      expect(application.navigateToUrl).toHaveBeenLastCalledWith(
        `${LOGOUT_URL}?msg=${reason}${next}`,
        redirectOptions
      );
    });
  });

  it(`adds 'provider' parameter when sessionStorage contains the provider name for this tenant`, async () => {
    const providerName = 'basic';
    mockGetItem.mockReturnValueOnce(providerName);

    const sessionExpired = new SessionExpired(application, LOGOUT_URL, TENANT);
    sessionExpired.logout(LogoutReason.SESSION_EXPIRED);

    expect(mockGetItem).toHaveBeenCalledTimes(1);
    expect(mockGetItem).toHaveBeenCalledWith(`${TENANT}/session_provider`);

    const next = `&next=${encodeURIComponent(CURRENT_URL)}`;
    const provider = `&provider=${providerName}`;
    await expect(application.navigateToUrl).toHaveBeenCalledWith(
      `${LOGOUT_URL}?msg=SESSION_EXPIRED${next}${provider}`,
      { forceRedirect: true, skipAppLeave: true }
    );
  });
});
