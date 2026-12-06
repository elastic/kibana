/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';
import { USER_SETTINGS_KEYS } from '../../../common/user_settings/keys';
import { useKibana } from '../lib/kibana';
import { useUserSetting } from './use_user_setting';

jest.mock('../lib/kibana');

const KEY = USER_SETTINGS_KEYS.FLYOUT_SELECTED_TAB;
const LEGACY_KEY = 'legacy.tab';

const createServices = ({ available = true, serverValue = '' } = {}) => {
  const value$ = new BehaviorSubject<unknown>(serverValue);
  const localStorageData = new Map<string, unknown>();
  return {
    value$,
    localStorageData,
    userStorage: {
      isAvailable: () => available,
      peek: jest.fn((_key: string, defaultValue: unknown) => value$.getValue() ?? defaultValue),
      get$: jest.fn(() => value$),
      get: jest.fn(async () => value$.getValue()),
      set: jest.fn(async (_key: string, value: unknown) => {
        value$.next(value);
        return value;
      }),
    },
    storage: {
      get: (key: string) => localStorageData.get(key) ?? null,
      set: (key: string, value: unknown) => localStorageData.set(key, value),
      remove: (key: string) => localStorageData.delete(key),
    },
    http: { basePath: { get: () => '' }, put: jest.fn() },
  };
};

const mockServices = (services: ReturnType<typeof createServices>) => {
  const { userStorage, storage, http } = services;
  jest.mocked(useKibana).mockReturnValue({
    services: { userStorage, storage, http },
  } as unknown as ReturnType<typeof useKibana>);
};

describe('useUserSetting', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('returns the server value', () => {
    const services = createServices({ serverValue: 'tab-a' });
    mockServices(services);

    const { result } = renderHook(() => useUserSetting(KEY, ''));

    expect(result.current[0]).toBe('tab-a');
  });

  it('shows a new value immediately and saves it after the debounce', async () => {
    const services = createServices();
    mockServices(services);
    const { result } = renderHook(() => useUserSetting(KEY, ''));

    act(() => result.current[1]('tab-b'));

    expect(result.current[0]).toBe('tab-b');
    expect(services.userStorage.set).not.toHaveBeenCalled();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(1000);
    });
    expect(services.userStorage.set).toHaveBeenCalledWith(KEY, 'tab-b');
  });

  it('keeps showing the pending value after the server value changes underneath', () => {
    const services = createServices({ serverValue: 'tab-a' });
    mockServices(services);
    const { result } = renderHook(() => useUserSetting(KEY, ''));

    act(() => result.current[1]('tab-b'));
    act(() => services.value$.next('tab-a'));

    expect(result.current[0]).toBe('tab-b');
  });

  it('accepts an updater function that receives the latest value', () => {
    const services = createServices({ serverValue: 'a' });
    mockServices(services);
    const { result } = renderHook(() => useUserSetting(KEY, ''));

    act(() => result.current[1]((previous) => `${previous}b`));
    act(() => result.current[1]((previous) => `${previous}c`));

    expect(result.current[0]).toBe('abc');
  });

  describe('without a user profile', () => {
    it('stores the value in localStorage only', () => {
      const services = createServices({ available: false });
      mockServices(services);
      const { result } = renderHook(() => useUserSetting(KEY, 'default'));

      expect(result.current[0]).toBe('default');
      act(() => result.current[1]('tab-b'));

      expect(result.current[0]).toBe('tab-b');
      expect(services.userStorage.set).not.toHaveBeenCalled();
    });
  });

  describe('legacy localStorage value', () => {
    it('is returned until the server has a value', () => {
      const services = createServices();
      services.localStorageData.set(LEGACY_KEY, 'legacy-tab');
      mockServices(services);

      const { result } = renderHook(() =>
        useUserSetting(KEY, '', { legacyLocalStorageKey: LEGACY_KEY })
      );

      expect(result.current[0]).toBe('legacy-tab');
    });

    it('is imported, and removed only after the server confirmed it', async () => {
      const services = createServices();
      services.localStorageData.set(LEGACY_KEY, 'legacy-tab');
      mockServices(services);
      renderHook(() => useUserSetting(KEY, '', { legacyLocalStorageKey: LEGACY_KEY }));

      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(services.userStorage.set).not.toHaveBeenCalled();
      expect(services.localStorageData.has(LEGACY_KEY)).toBe(true);

      await act(async () => {
        await jest.advanceTimersByTimeAsync(1000);
      });
      expect(services.userStorage.set).toHaveBeenCalledWith(KEY, 'legacy-tab');
      expect(services.localStorageData.has(LEGACY_KEY)).toBe(false);
    });

    it('is kept when `keepLegacyKey` is set', async () => {
      const services = createServices();
      services.localStorageData.set(LEGACY_KEY, 'legacy-tab');
      mockServices(services);
      renderHook(() =>
        useUserSetting(KEY, '', { legacyLocalStorageKey: LEGACY_KEY, keepLegacyKey: true })
      );

      await act(async () => {
        await jest.advanceTimersByTimeAsync(2000);
      });

      expect(services.userStorage.set).toHaveBeenCalledWith(KEY, 'legacy-tab');
      expect(services.localStorageData.has(LEGACY_KEY)).toBe(true);
    });

    it('is removed once the server has a value, even if the import was saved by a previous page', async () => {
      const services = createServices({ serverValue: 'legacy-tab' });
      services.localStorageData.set(LEGACY_KEY, 'legacy-tab');
      mockServices(services);

      renderHook(() => useUserSetting(KEY, '', { legacyLocalStorageKey: LEGACY_KEY }));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });

      expect(services.localStorageData.has(LEGACY_KEY)).toBe(false);
    });

    it('is ignored when the server already has a value', async () => {
      const services = createServices({ serverValue: 'server-tab' });
      services.localStorageData.set(LEGACY_KEY, 'legacy-tab');
      mockServices(services);

      const { result } = renderHook(() =>
        useUserSetting(KEY, '', { legacyLocalStorageKey: LEGACY_KEY })
      );
      await act(async () => {
        await jest.advanceTimersByTimeAsync(2000);
      });

      expect(result.current[0]).toBe('server-tab');
      expect(services.userStorage.set).not.toHaveBeenCalled();
    });
  });
});
