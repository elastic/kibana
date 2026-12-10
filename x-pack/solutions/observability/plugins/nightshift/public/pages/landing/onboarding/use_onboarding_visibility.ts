/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useState } from 'react';
import useLocalStorage from 'react-use/lib/useLocalStorage';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import { useKibana } from '../../../hooks/use_kibana';
import { useFetchLatestInvestigation } from './use_fetch_latest_investigation';

/** Per space: the base path carries the space prefix (`/s/<space id>`). */
const getDismissedStorageKey = (basePath: string): string =>
  `nightshift.onboarding.dismissed:${basePath || 'default'}`;

/** Keeps the trial investigation's status fresh while onboarding shows it. */
const TRIAL_INVESTIGATION_REFETCH_INTERVAL_MS = 5_000;

export interface OnboardingVisibility {
  /** True until it is known whether the space still onboards. */
  isLoading: boolean;
  showOnboarding: boolean;
  /** The space's most recent investigation: the trial investigation of steps 2 and 3. */
  latestInvestigation?: InvestigationSummary;
  /** "Skip this step": hides onboarding in this space and browser (local storage). */
  dismiss: () => void;
}

/**
 * Onboarding has no state of its own: it is done once the space has an investigation.
 *
 * An active session stays open after the trial investigation starts, until the page calls
 * `dismiss` (starting one, or "Skip this step", finishes onboarding). Return visits with an
 * investigation skip onboarding.
 */
export const useOnboardingVisibility = ({
  isEnabled,
  forceOnboarding,
}: {
  /** Investigations are available and the user can manage Nightshift. */
  isEnabled: boolean;
  /** `?onboarding=1` */
  forceOnboarding: boolean;
}): OnboardingVisibility => {
  const { http } = useKibana().services;
  const [isDismissed = false, setIsDismissed] = useLocalStorage<boolean>(
    getDismissedStorageKey(http.basePath.get()),
    false
  );

  const [sessionOpen, setSessionOpen] = useState(false);

  // Keep polling the investigations while onboarding is on screen. Without a session, an
  // existing investigation means onboarding will not open, so stop polling.
  const shouldPollTrial = (latest?: InvestigationSummary): boolean =>
    forceOnboarding || (sessionOpen && !isDismissed) || (!isDismissed && latest == null);
  const investigations = useFetchLatestInvestigation({
    enabled: isEnabled,
    refetchInterval: (latest) =>
      isEnabled && shouldPollTrial(latest) ? TRIAL_INVESTIGATION_REFETCH_INTERVAL_MS : false,
  });
  const { latestInvestigation } = investigations;
  const hasInvestigation = latestInvestigation != null;

  const isLoading = isEnabled && investigations.isInitialLoading;

  // Latch once the lookup has settled (not on a cached result being refetched) on a space with no
  // investigation, so starting the trial investigation does not tear the page down first.
  useEffect(() => {
    if (
      forceOnboarding ||
      (!isDismissed && !isLoading && !investigations.isFetching && !hasInvestigation)
    ) {
      setSessionOpen(true);
    }
  }, [forceOnboarding, isDismissed, isLoading, hasInvestigation, investigations.isFetching]);
  useEffect(() => {
    if (isDismissed) setSessionOpen(false);
  }, [isDismissed]);

  const isDone = hasInvestigation || investigations.error != null;

  const dismiss = useCallback(() => setIsDismissed(true), [setIsDismissed]);

  return {
    isLoading,
    showOnboarding:
      isEnabled &&
      (forceOnboarding || (sessionOpen && !isDismissed) || (!isDismissed && !isLoading && !isDone)),
    latestInvestigation,
    dismiss,
  };
};
