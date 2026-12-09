/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { OwnershipTeam, ServiceRecord } from '@kbn/nightshift-investigations-plugin/common';

/** A YAML scalar: JSON strings are valid YAML, so a value never needs guessing at quoting. */
const scalar = (value: string) => JSON.stringify(value);

const list = (key: string, values: readonly string[]): string[] =>
  values.length === 0 ? [] : [`${key}:`, ...values.map((value) => `  - ${scalar(value)}`)];

const line = (key: string, value: string | undefined): string[] =>
  value ? [`${key}: ${scalar(value)}`] : [];

/** A team as a YAML template: its name, aliases and contacts, only what is set. */
export const teamYaml = (team: OwnershipTeam): string =>
  [
    ...line('name', team.name),
    ...list('aliases', team.aliases),
    ...line('slack_channel', team.slack_channel),
    ...line('pagerduty', team.pagerduty),
    ...line('email', team.email),
    ...line('fallback_team', team.fallback_team),
  ].join('\n');

/** A service as a YAML template: its name, owner team, kind and telemetry names. */
export const serviceYaml = (service: ServiceRecord): string =>
  [
    ...line('name', service.name),
    ...line('owner', service.owner?.team),
    ...line('kind', service.kind),
    ...list('telemetry_names', service.telemetry_names ?? []),
  ].join('\n');
