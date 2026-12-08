/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Team } from '@kbn/nightshift-investigations-plugin/common';

const REMEMBERED_TEAM_KEY = 'nightshift.home.team';

/** The team picked last time on Home, if the browser lets us read it. */
export const readRememberedTeam = (): string | undefined => {
  try {
    return window.localStorage.getItem(REMEMBERED_TEAM_KEY) || undefined;
  } catch {
    return undefined;
  }
};

/** Remembers the team (or forgets it with `undefined`); a browser that refuses is not an error. */
export const writeRememberedTeam = (slug: string | undefined): void => {
  try {
    if (slug) {
      window.localStorage.setItem(REMEMBERED_TEAM_KEY, slug);
    } else {
      window.localStorage.removeItem(REMEMBERED_TEAM_KEY);
    }
  } catch {
    // Remembering the team is a convenience.
  }
};

/**
 * What a team has waiting for a person: the services suggested as its own, and the values sources
 * reported that differ from what it has.
 */
export const countThingsToConfirm = (
  team: Pick<Team, 'services' | 'suggestions'> | undefined
): number =>
  team
    ? team.services.filter(({ status }) => status === 'suggested').length +
      (team.suggestions?.length ?? 0)
    : 0;
