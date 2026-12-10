/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setTimeout as delay } from 'timers/promises';
import { NIGHTSHIFT_ENABLED_FLAG } from '@kbn/nightshift-shared';
import type { KbnClient, ScoutLogger } from '@kbn/scout-oblt';
import { measurePerformanceAsync } from '@kbn/scout-oblt';
import { timeoutSignal } from '@kbn/std';
import type { SignificantEventsAvailabilityResponse } from '../../../../common';
import { COMMON_API_HEADERS } from '../fixtures/constants';

const AVAILABILITY_PATH = '/internal/significant_events/availability';
const AVAILABILITY_TIMEOUT_MS = 30_000;
const AVAILABILITY_POLL_INTERVAL_MS = 1_000;
// Core's dynamic config poll is 10s plus a 5s margin. A flag override only applies on the node that
// served the PUT; the others converge on their next poll. The availability read can hit the
// updated node first, so this window, not the read, is the convergence guarantee.
const FLAG_PROPAGATION_WINDOW_MS = 15_000;

// Matches global.setup.ts: a runtime flag override takes ~10s to reach every Cloud node.
const RESUME_PROPAGATION_TIMEOUT_MS = 30_000;
const RESUME_RETRY_INTERVAL_MS = 1_000;

export interface SignificantEventsTestApiService {
  runSignificantEventsDiscovery: () => Promise<{ executionId: string }>;
  cancelSignificantEventsDiscovery: () => Promise<{ executionId: string | null }>;
  getSignificantEventsDiscoveryStatus: () => Promise<{
    status: string;
    executionId: string | null;
  }>;
  enableSignificantEvents: () => Promise<void>;
  disableSignificantEvents: () => Promise<void>;
  resumeSignificantEvents: (params?: { spaceId?: string }) => Promise<void>;
}

export function getSignificantEventsTestApiService({
  kbnClient,
  log,
}: {
  kbnClient: KbnClient;
  log: ScoutLogger;
}): SignificantEventsTestApiService {
  // Suites should rely on global.setup.ts / global.teardown.ts for the default availability
  // override. These helpers are only for intentional mid-test toggles (e.g. asserting a 403 when
  // the flag is off) — do not wrap an entire describe in enable/disable, since that races with
  // sibling suites if Playwright ever runs with workers > 1. Enabling waits until the flag is
  // observably on and the propagation window has elapsed, so the restore does not race nodes still
  // serving the old value; disabling is PUT-only because callers poll for the resulting 403.
  const setAvailability = async (enabled: boolean) => {
    await kbnClient.request({
      path: '/internal/core/_settings',
      method: 'PUT',
      headers: COMMON_API_HEADERS,
      body: {
        'feature_flags.overrides': {
          [NIGHTSHIFT_ENABLED_FLAG]: enabled,
        },
      },
    });
    if (!enabled) {
      return;
    }
    const putCompletedAt = Date.now();
    const deadline = putCompletedAt + AVAILABILITY_TIMEOUT_MS;
    let lastResponse: SignificantEventsAvailabilityResponse | undefined;
    let lastError: unknown;
    while (true) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        throw new Error(
          `Significant events did not report available: true within ${AVAILABILITY_TIMEOUT_MS}ms of enabling the feature flag. Last availability response: ${JSON.stringify(
            lastResponse
          )}`,
          { cause: lastError }
        );
      }
      const signal = timeoutSignal(remainingMs);
      try {
        const { data, status } = await kbnClient.request<SignificantEventsAvailabilityResponse>({
          path: AVAILABILITY_PATH,
          method: 'GET',
          headers: COMMON_API_HEADERS,
          // A 404 means the plugin is unloaded for this deployment, so there is nothing to wait for.
          ignoreErrors: [404],
          retries: 0,
          signal,
        });
        if (status === 404) {
          return;
        }
        lastResponse = data;
        if (data.available) {
          break;
        }
      } catch (error) {
        lastError = error;
        // Each request has its own deadline and retries are disabled. Continue polling through
        // transient request failures until the shared availability deadline expires.
      } finally {
        signal.dispose();
      }
      await delay(AVAILABILITY_POLL_INTERVAL_MS);
    }
    const remainingMs = putCompletedAt + FLAG_PROPAGATION_WINDOW_MS - Date.now();
    if (remainingMs > 0) {
      await delay(remainingMs);
    }
  };

  return {
    async enableSignificantEvents() {
      await measurePerformanceAsync(
        log,
        'significantEventsTestApi.enableSignificantEvents',
        async () => {
          await setAvailability(true);
        }
      );
    },

    async disableSignificantEvents() {
      await measurePerformanceAsync(
        log,
        'significantEventsTestApi.disableSignificantEvents',
        async () => {
          await setAvailability(false);
        }
      );
    },

    // Turning the flag off pauses Significant Events in every space and turning it back on does
    // not resume, so suites that flip the flag resume here to leave the space running.
    // Resume is gated by the flag; enabling already waits out propagation, so the retry only
    // covers a node that is still lagging.
    async resumeSignificantEvents({ spaceId }: { spaceId?: string } = {}) {
      await measurePerformanceAsync(
        log,
        'significantEventsTestApi.resumeSignificantEvents',
        async () => {
          const deadline = Date.now() + RESUME_PROPAGATION_TIMEOUT_MS;
          let lastError: unknown;
          while (true) {
            const remainingMs = deadline - Date.now();
            if (remainingMs <= 0) {
              throw new Error(
                `Resume still rejected (403) or failing ${RESUME_PROPAGATION_TIMEOUT_MS}ms after enabling the flag`,
                { cause: lastError }
              );
            }
            const signal = timeoutSignal(remainingMs);
            try {
              const { status } = await kbnClient.request({
                method: 'POST',
                path: `${
                  spaceId ? `/s/${spaceId}` : ''
                }/internal/significant_events/maintenance/_resume`,
                headers: COMMON_API_HEADERS,
                // A space that no longer exists answers 404 and has nothing to resume.
                ignoreErrors: [403, 404],
                retries: 0,
                signal,
              });
              if (status !== 403) {
                return;
              }
            } catch (error) {
              lastError = error;
              // Each request has its own deadline and retries are disabled. Continue polling
              // through transient request failures until the shared deadline expires.
            } finally {
              signal.dispose();
            }
            await delay(RESUME_RETRY_INTERVAL_MS);
          }
        }
      );
    },

    async runSignificantEventsDiscovery() {
      return measurePerformanceAsync(
        log,
        'significantEventsTestApi.runSignificantEventsDiscovery',
        async () => {
          const response = await kbnClient.request({
            method: 'POST',
            path: '/internal/streams/significant_events/discovery/_execute',
            body: { action: 'trigger' },
          });
          return response.data as { executionId: string };
        }
      );
    },

    async cancelSignificantEventsDiscovery() {
      return measurePerformanceAsync(
        log,
        'significantEventsTestApi.cancelSignificantEventsDiscovery',
        async () => {
          const response = await kbnClient.request({
            method: 'POST',
            path: '/internal/streams/significant_events/discovery/_execute',
            body: { action: 'cancel' },
          });
          return response.data as { executionId: string | null };
        }
      );
    },

    async getSignificantEventsDiscoveryStatus() {
      return measurePerformanceAsync(
        log,
        'significantEventsTestApi.getSignificantEventsDiscoveryStatus',
        async () => {
          const response = await kbnClient.request({
            method: 'GET',
            path: '/internal/streams/significant_events/discovery/_status',
          });
          return response.data as { status: string; executionId: string | null };
        }
      );
    },
  };
}
