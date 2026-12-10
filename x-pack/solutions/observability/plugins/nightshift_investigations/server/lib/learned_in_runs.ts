/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  displayLearnedInLabel,
  type LearnedInChange,
  type LearnedInRun,
  type ListLearnedInRunsResponse,
} from '../../common/learned_in';

export const DEFAULT_LEARNED_IN_RUNS_LIMIT = 20;
export const MAX_LEARNED_IN_RUNS_LIMIT = 100;

type Holder = { learned_in_changes?: LearnedInChange[] };

/**
 * The distinct runs that produced wiki entries, teams or services, with how many of each they
 * created or changed. Most recent first; `query` matches the label, any case.
 */
export const collectLearnedInRuns = ({
  pages,
  teams,
  services,
  query,
  limit = DEFAULT_LEARNED_IN_RUNS_LIMIT,
}: {
  pages: Holder[];
  teams: Holder[];
  services: Holder[];
  query?: string;
  limit?: number;
}): ListLearnedInRunsResponse => {
  const runs = new Map<string, LearnedInRun>();
  const count = (holders: Holder[], kind: keyof LearnedInRun['counts']) => {
    for (const holder of holders) {
      for (const change of holder.learned_in_changes ?? []) {
        const { change: what, ...learnedIn } = change;
        const run = runs.get(learnedIn.id) ?? {
          ...learnedIn,
          label: displayLearnedInLabel(learnedIn),
          count: 0,
          counts: { wiki: 0, teams: 0, services: 0 },
          created: 0,
        };
        // A conversation writes over time: the run shows its latest write and a fresh label.
        if (learnedIn.at > run.at) {
          run.at = learnedIn.at;
          run.label = displayLearnedInLabel(learnedIn);
          run.source = learnedIn.source ?? run.source;
        }
        run.count += 1;
        run.counts[kind] += 1;
        if (what === 'created') {
          run.created += 1;
        }
        runs.set(learnedIn.id, run);
      }
    }
  };
  count(pages, 'wiki');
  count(teams, 'teams');
  count(services, 'services');

  const needle = query?.trim().toLowerCase();
  const matched = [...runs.values()]
    .filter((run) => !needle || run.label.toLowerCase().includes(needle))
    .sort((a, b) => b.at.localeCompare(a.at));
  const capped = Math.min(Math.max(1, limit), MAX_LEARNED_IN_RUNS_LIMIT);
  return { runs: matched.slice(0, capped), total: matched.length };
};
