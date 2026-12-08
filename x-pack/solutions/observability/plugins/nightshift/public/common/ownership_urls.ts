/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Paths inside the Nightshift app for teams and services, so every link to them agrees. */

export const TEAMS_PATH = '/teams';
export const SERVICES_PATH = '/services';
/** The query parameter that opens the service flyout, over the Services list or a team page. */
export const SERVICE_FLYOUT_PARAM = 'service';
/** The query parameter that opens a team's flyout over the Teams list. */
export const TEAM_FLYOUT_PARAM = 'team';
/** A second object opened from inside the first, beside it: `team:<id>`, `service:<id>`, `entry:<id>`. */
export const CHILD_FLYOUT_PARAM = 'child';

/** A team opens as a flyout over the Teams list; the old `/teams/<id>` still lands there. */
export const teamPath = (slug: string): string =>
  `${TEAMS_PATH}?${TEAM_FLYOUT_PARAM}=${encodeURIComponent(slug)}`;

export const servicePath = (service: string): string =>
  `${SERVICES_PATH}?${SERVICE_FLYOUT_PARAM}=${encodeURIComponent(service)}`;

/** The wiki narrowed to a team or a service, and optionally to one type of entry. */
export const wikiFilterPath = (
  filter: { team: string } | { service: string },
  type?: string,
  group?: string
): string => {
  const params = new URLSearchParams();
  if ('team' in filter) {
    params.set('teamFilter', filter.team);
  } else {
    params.set('svc', filter.service);
  }
  if (type) {
    params.set('type', type);
  }
  if (group) {
    params.set('group', group);
  }
  return `/knowledge/wiki?${params.toString()}`;
};
