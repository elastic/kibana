/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Who owns what, as structured records: the source of truth routing reads and the wiki shows.
 * Nightshift suggests teams and owners (from PagerDuty, GitHub, labels); people confirm them.
 */

export const OWNERSHIP_STATUSES = ['suggested', 'confirmed'] as const;
export type OwnershipStatus = (typeof OWNERSHIP_STATUSES)[number];

export const MAX_TEAMS = 500;
export const MAX_SERVICES_PER_TEAM = 500;
export const MAX_ALIASES = 20;
export const MAX_HISTORY = 50;
export const MAX_NAME_LENGTH = 200;

export interface OwnedService {
  name: string;
  status: OwnershipStatus;
  /** Where the ownership came from, e.g. "PagerDuty" or "person". */
  source?: string;
}

export interface OwnershipChange {
  at: string;
  by: string;
  change: string;
}

/**
 * Where to send an investigation that belongs to a team. Nothing here is used to deliver yet: a
 * workflow subscribed to the investigation events reads it from the event.
 */
export interface TeamDestinations {
  /** A Slack channel name or id, e.g. `#payments-oncall`. */
  slack_channel?: string;
  /** The PagerDuty Events API routing key (or its reference), for Event Orchestration. */
  pagerduty_routing_key?: string;
}

export interface Team {
  /** Stable id, also the team tag value (`team:<slug>`). */
  slug: string;
  name: string;
  status: OwnershipStatus;
  source?: string;
  /** What other tools call the team, e.g. "PagerDuty: Opex Team" or "GitHub: opex". */
  aliases: string[];
  /** Where the team is reached, e.g. a PagerDuty escalation policy or a Slack channel. */
  reached_via?: string;
  destinations?: TeamDestinations;
  services: OwnedService[];
  history: OwnershipChange[];
}

export interface ListTeamsResponse {
  teams: Team[];
}

export interface ServiceOwnerResponse {
  service: string;
  owners: Array<{ team: string; name: string; status: OwnershipStatus; source?: string }>;
}

export const teamSlug = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
