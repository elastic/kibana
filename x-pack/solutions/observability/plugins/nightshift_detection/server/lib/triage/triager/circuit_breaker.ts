/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Consecutive failed calls that open a space's circuit. */
export const CIRCUIT_FAILURE_THRESHOLD = 3;

/** How long an open circuit keeps a space on the template. */
export const CIRCUIT_OPEN_MS = 15 * 60_000;

/** Stops asking a failing triager. Kept in memory per node, so a restart closes it. */
export interface CircuitBreaker {
  isOpen(params: { spaceId: string; now: number }): boolean;
  recordSuccess(spaceId: string): void;
  recordFailure(params: { spaceId: string; now: number }): void;
}

interface SpaceCircuit {
  failures: number;
  openedAt?: number;
}

export const createCircuitBreaker = (): CircuitBreaker => {
  const circuits = new Map<string, SpaceCircuit>();

  return {
    isOpen: ({ spaceId, now }) => {
      const circuit = circuits.get(spaceId);
      if (circuit?.openedAt === undefined) {
        return false;
      }
      if (now - circuit.openedAt < CIRCUIT_OPEN_MS) {
        return true;
      }
      // Half open: the next call is a trial, and one more failure opens the circuit again.
      circuits.set(spaceId, { failures: CIRCUIT_FAILURE_THRESHOLD - 1 });
      return false;
    },
    recordSuccess: (spaceId) => {
      circuits.delete(spaceId);
    },
    recordFailure: ({ spaceId, now }) => {
      const failures = (circuits.get(spaceId)?.failures ?? 0) + 1;
      circuits.set(
        spaceId,
        failures >= CIRCUIT_FAILURE_THRESHOLD ? { failures, openedAt: now } : { failures }
      );
    },
  };
};
