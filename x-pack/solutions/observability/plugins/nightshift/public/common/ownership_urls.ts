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
/** A wiki entry open as the main flyout over the Teams or Services list: the entry's node id. */
export const ENTRY_FLYOUT_PARAM = 'entry';
/**
 * The object the main flyout was reached from (`team:<id>`, `service:<id>`, `entry:<id>`), for the
 * "back" link at its top. Dropped when the flyout closes or opens from a list.
 */
export const FROM_FLYOUT_PARAM = 'from';
/**
 * Old links held a second object beside the first (`child=service:<id>`). It is only read now: the
 * child opens as the main flyout.
 */
export const LEGACY_CHILD_FLYOUT_PARAM = 'child';
/**
 * Which section of the main flyout to scroll to and focus: `suggestions` (a team's Services, with
 * its suggested rows) or `to-confirm` (the To confirm block). It makes a Review link shareable.
 */
export const FOCUS_FLYOUT_PARAM = 'focus';
export type FlyoutFocus = 'suggestions' | 'to-confirm';

export const parseFlyoutFocus = (value: string | null | undefined): FlyoutFocus | undefined =>
  value === 'suggestions' || value === 'to-confirm' ? value : undefined;

/** A team opens as a flyout over the Teams list; the old `/teams/<id>` still lands there. */
export const teamPath = (slug: string, focus?: FlyoutFocus): string =>
  `${TEAMS_PATH}?${TEAM_FLYOUT_PARAM}=${encodeURIComponent(slug)}${
    focus ? `&${FOCUS_FLYOUT_PARAM}=${focus}` : ''
  }`;

export const servicePath = (service: string, focus?: FlyoutFocus): string =>
  `${SERVICES_PATH}?${SERVICE_FLYOUT_PARAM}=${encodeURIComponent(service)}${
    focus ? `&${FOCUS_FLYOUT_PARAM}=${focus}` : ''
  }`;

/** Opens the Teams or Services page with the Add form open and the name filled in. */
export const createPath = (kind: 'team' | 'service', name = ''): string =>
  `${kind === 'team' ? TEAMS_PATH : SERVICES_PATH}?${new URLSearchParams({
    create: kind,
    ...(name.trim() ? { name: name.trim() } : {}),
  }).toString()}`;

/** The wiki narrowed to a team or a service, and optionally to one type of entry. */
export const wikiFilterPath = (
  filter: { team: string } | { service: string },
  type?: string,
  group?: string,
  options: {
    /** Open the graph view instead of the list. */
    graph?: boolean;
    /** Open the team's or service's own flyout on top of the wiki. */
    open?: boolean;
    /** Only what this source says (a source filter value such as `github`). */
    source?: string;
  } = {}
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
  if (options.source) {
    params.set('source', options.source);
  }
  if (options.graph) {
    params.set('view', 'explore');
  }
  if (options.open) {
    if ('team' in filter) {
      params.set('team', filter.team);
      params.set('node', `team:${filter.team}`);
    } else {
      params.set('service', filter.service);
      params.set(
        'node',
        `service:${filter.service
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')}`
      );
    }
  }
  return `/knowledge/wiki?${params.toString()}`;
};

/** The wiki as a graph, narrowed to what one connector found. */
export const connectorGraphPath = (connectorId: string): string =>
  `/knowledge/wiki?${new URLSearchParams({ connector: connectorId, view: 'explore' }).toString()}`;
