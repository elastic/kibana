/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { useFetchAutomations } from '../../../data/automations/use_automations';
import { useFetchLatestInvestigation } from './use_fetch_latest_investigation';
import { useOnboardingVisibility } from './use_onboarding_visibility';

jest.mock('../../../data/automations/use_automations');
jest.mock('./use_fetch_latest_investigation');
jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { http: { basePath: { get: () => '/s/team-a' } } } }),
}));

const mockUseFetchAutomations = useFetchAutomations as jest.Mock;
const mockUseFetchLatestInvestigation = useFetchLatestInvestigation as jest.Mock;

const investigation = { id: 'inv-1', in_progress: true };

const setup = ({
  automations = [],
  investigations = [],
  isEnabled = true,
  canUseAutomations = true,
  forceOnboarding = false,
}: {
  automations?: unknown[];
  investigations?: unknown[];
  isEnabled?: boolean;
  canUseAutomations?: boolean;
  forceOnboarding?: boolean;
} = {}) => {
  mockUseFetchAutomations.mockReturnValue({
    data: { automations },
    isInitialLoading: false,
    isError: false,
  });
  mockUseFetchLatestInvestigation.mockReturnValue({
    latestInvestigation: investigations[0],
    isInitialLoading: false,
    error: null,
  });
  return renderHook(() =>
    useOnboardingVisibility({ isEnabled, canUseAutomations, forceOnboarding })
  );
};

describe('useOnboardingVisibility', () => {
  beforeEach(() => window.localStorage.clear());

  it('onboards a space without automations and investigations', () => {
    const { result } = setup();
    expect(result.current.showOnboarding).toBe(true);
    expect(result.current.latestInvestigation).toBeUndefined();
  });

  it('is done once the space has an investigation, even without automations', () => {
    const { result } = setup({ investigations: [investigation] });
    expect(result.current.showOnboarding).toBe(false);
    expect(result.current.latestInvestigation).toBe(investigation);
  });

  it('keeps an active session open after the trial investigation appears', () => {
    const { result, rerender } = setup();
    expect(result.current.showOnboarding).toBe(true);

    mockUseFetchLatestInvestigation.mockReturnValue({
      latestInvestigation: investigation,
      isInitialLoading: false,
      error: null,
    });
    rerender();

    expect(result.current.showOnboarding).toBe(true);
    expect(result.current.latestInvestigation).toBe(investigation);
    act(() => result.current.dismiss());
    expect(result.current.showOnboarding).toBe(false);
  });

  it('is done once the space has an automation', () => {
    const { result } = setup({ automations: [{ id: 'a-1' }] });
    expect(result.current.showOnboarding).toBe(false);
  });

  it('keeps an active session open after the first automation is created', () => {
    const { result, rerender } = setup();
    expect(result.current.showOnboarding).toBe(true);

    mockUseFetchAutomations.mockReturnValue({
      data: { automations: [{ id: 'a-1' }] },
      isInitialLoading: false,
      isError: false,
    });
    rerender();

    expect(result.current.showOnboarding).toBe(true);
    act(() => result.current.dismiss());
    expect(result.current.showOnboarding).toBe(false);
  });

  it('does not open a session when the automations lookup fails', () => {
    mockUseFetchAutomations.mockReturnValue({
      data: undefined,
      isInitialLoading: false,
      isError: true,
    });
    mockUseFetchLatestInvestigation.mockReturnValue({
      latestInvestigation: undefined,
      isInitialLoading: false,
      error: null,
    });
    const { result } = renderHook(() =>
      useOnboardingVisibility({
        isEnabled: true,
        canUseAutomations: true,
        forceOnboarding: false,
      })
    );
    expect(result.current.showOnboarding).toBe(false);
  });

  it('waits for the investigation lookup before deciding, and skips onboarding if one exists', () => {
    mockUseFetchAutomations.mockReturnValue({
      data: { automations: [] },
      isInitialLoading: false,
      isError: false,
    });
    mockUseFetchLatestInvestigation.mockReturnValue({
      latestInvestigation: undefined,
      isInitialLoading: true,
      error: null,
    });
    const { result, rerender } = renderHook(() =>
      useOnboardingVisibility({
        isEnabled: true,
        canUseAutomations: true,
        forceOnboarding: false,
      })
    );
    expect(result.current.isLoading).toBe(true);
    expect(result.current.showOnboarding).toBe(false);

    mockUseFetchLatestInvestigation.mockReturnValue({
      latestInvestigation: investigation,
      isInitialLoading: false,
      error: null,
    });
    rerender();

    expect(result.current.isLoading).toBe(false);
    expect(result.current.showOnboarding).toBe(false);
    expect(result.current.latestInvestigation).toBe(investigation);
  });

  it('does not open a session from a cached empty result while it is refetched', () => {
    mockUseFetchAutomations.mockReturnValue({
      data: { automations: [] },
      isInitialLoading: false,
      isError: false,
    });
    mockUseFetchLatestInvestigation.mockReturnValue({
      latestInvestigation: undefined,
      isInitialLoading: false,
      isFetching: true,
      error: null,
    });
    const { result, rerender } = renderHook(() =>
      useOnboardingVisibility({ isEnabled: true, canUseAutomations: true, forceOnboarding: false })
    );

    mockUseFetchLatestInvestigation.mockReturnValue({
      latestInvestigation: investigation,
      isInitialLoading: false,
      isFetching: false,
      error: null,
    });
    rerender();

    expect(result.current.showOnboarding).toBe(false);
  });

  it('ignores cached automations once automations are not usable', () => {
    expect(
      setup({ canUseAutomations: false, automations: [{ id: 'a-1' }] }).result.current
        .showOnboarding
    ).toBe(true);
  });

  it('stops polling for the trial investigation when an existing one skips onboarding', () => {
    setup({ investigations: [investigation] });
    const [{ refetchInterval }] = mockUseFetchLatestInvestigation.mock.lastCall;

    expect(refetchInterval(investigation)).toBe(false);
    expect(refetchInterval(undefined)).toBe(5_000);
  });

  it('keeps polling for the trial investigation in an open session', () => {
    const { rerender } = setup();
    mockUseFetchLatestInvestigation.mockReturnValue({
      latestInvestigation: investigation,
      isInitialLoading: false,
      error: null,
    });
    rerender();
    const [{ refetchInterval }] = mockUseFetchLatestInvestigation.mock.lastCall;

    expect(refetchInterval(investigation)).toBe(5_000);
  });

  it('forces onboarding with an investigation', () => {
    const { result } = setup({ investigations: [investigation], forceOnboarding: true });
    expect(result.current.showOnboarding).toBe(true);
  });

  it('forces onboarding with an automation', () => {
    const { result } = setup({ automations: [{ id: 'a-1' }], forceOnboarding: true });
    expect(result.current.showOnboarding).toBe(true);
  });

  it('only counts investigations without automations', () => {
    expect(setup({ canUseAutomations: false }).result.current.showOnboarding).toBe(true);
    expect(
      setup({ canUseAutomations: false, investigations: [investigation] }).result.current
        .showOnboarding
    ).toBe(false);
  });

  it('remembers "I\'ll do it later" per space in local storage', () => {
    const { result } = setup();
    act(() => result.current.dismiss());
    expect(result.current.showOnboarding).toBe(false);
    expect(window.localStorage.getItem('nightshift.onboarding.dismissed:/s/team-a')).toBe('true');
    expect(setup().result.current.showOnboarding).toBe(false);
  });

  it('still forces onboarding with ?onboarding=1 after a dismiss', () => {
    window.localStorage.setItem('nightshift.onboarding.dismissed:/s/team-a', 'true');
    expect(setup({ forceOnboarding: true }).result.current.showOnboarding).toBe(true);
  });

  it('never onboards when disabled', () => {
    expect(setup({ isEnabled: false, forceOnboarding: true }).result.current.showOnboarding).toBe(
      false
    );
  });
});
