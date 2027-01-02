/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReportSpec } from '../fixtures/report_documents';

/** Comma-separated chain keys, e.g. `linux-curl`. Unset runs the full sweep. */
export const HUNT_WATCH_CHAINS_ENV = 'HUNT_WATCH_CHAINS';

/**
 * Limits the sweep to the reports of the named chains, for a cheap check on one
 * model. The decoys belong to no chain, so a limited sweep leaves them out. The
 * seeded environment stays complete either way. An unknown key throws: running
 * everything, or nothing, after a typo would cost money or prove nothing.
 */
export const selectChains = <T extends Pick<ReportSpec, 'chain'>>(
  specs: T[],
  requested: string | undefined
): { specs: T[]; chains: string[] | null } => {
  const chains = [
    ...new Set(
      (requested ?? '')
        .split(',')
        .map((key) => key.trim())
        .filter((key) => key !== '')
    ),
  ];
  if (chains.length === 0) return { specs, chains: null };

  const known = [...new Set(specs.flatMap(({ chain }) => (chain ? [chain] : [])))];
  const unknown = chains.filter((key) => !known.includes(key));
  if (unknown.length > 0) {
    throw new Error(
      `${HUNT_WATCH_CHAINS_ENV} names unknown chains: ${unknown.join(', ')}. Known: ${known.join(
        ', '
      )}`
    );
  }
  return { specs: specs.filter(({ chain }) => chain && chains.includes(chain)), chains };
};
