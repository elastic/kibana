/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { groupIntegrations, matchesQuery } from './group_integrations';
import type { IntegrationPackage } from './group_integrations';

const pkg = (
  name: string,
  categories: string[],
  overrides: Partial<IntegrationPackage> = {}
): IntegrationPackage => ({
  name,
  title: name.toUpperCase(),
  version: '1.0.0',
  description: `Collect ${name} logs`,
  categories: ['security', ...categories],
  type: 'integration',
  ...overrides,
});

const CATALOG: IntegrationPackage[] = [
  pkg('aws', ['cloud']),
  pkg('gcp', ['cloud']),
  pkg('azure', ['cloud']),
  pkg('microsoft_defender_cloud', ['cloudsecurity_cdr']),
  pkg('wiz', ['cloudsecurity_cdr']),
  pkg('crowdstrike', ['edr_xdr']),
  pkg('sentinel_one', ['edr_xdr']),
  pkg('m365_defender', ['edr_xdr', 'cloudsecurity_cdr']),
  pkg('endpoint', ['edr_xdr'], { title: 'Elastic Defend' }),
  pkg('okta', ['iam']),
  pkg('entityanalytics_entra_id', []),
  pkg('ping_one', ['iam']),
  pkg('auth0', ['iam']),
  pkg('panw', ['network']),
  pkg('zscaler_zia', ['network']),
  pkg('cloudflare_logpush', ['network']),
  pkg('suricata', ['network_security']),
  pkg('cisco_asa', ['firewall_security']),
  pkg('1password', []),
  pkg('security_detection_engine', [], { type: 'content' }),
];

const names = (packages: IntegrationPackage[]) => packages.map(({ name }) => name);

describe('groupIntegrations', () => {
  it('shows the curated packages of each section in order', () => {
    const { sections } = groupIntegrations(CATALOG);

    expect(sections.map(({ id, packages }) => [id, names(packages)])).toEqual([
      ['cloud', ['aws', 'gcp', 'azure']],
      ['endpoint', ['crowdstrike', 'sentinel_one', 'm365_defender']],
      ['identity', ['okta', 'entityanalytics_entra_id', 'ping_one']],
      ['network', ['panw', 'zscaler_zia', 'cloudflare_logpush']],
    ]);
  });

  it('falls back to the next curated alternative, then to the section categories', () => {
    const catalog = CATALOG.filter(
      ({ name }) =>
        !['azure', 'okta', 'entityanalytics_entra_id', 'cloudflare_logpush'].includes(name)
    );

    const { sections } = groupIntegrations(catalog);
    const byId = Object.fromEntries(sections.map(({ id, packages }) => [id, names(packages)]));

    expect(byId.cloud).toEqual(['aws', 'gcp', 'microsoft_defender_cloud']);
    expect(byId.identity).toEqual(['ping_one', 'auth0']);
    // network_security and firewall_security both fill the Network section, by title.
    expect(byId.network).toEqual(['panw', 'zscaler_zia', 'cisco_asa']);
  });

  it('never shows a package twice across sections', () => {
    // Azure is curated in both Cloud and Identity; Identity takes its next choice.
    const catalog = CATALOG.filter(({ name }) => name !== 'entityanalytics_entra_id');

    const { sections, more } = groupIntegrations(catalog);
    const shown = [...sections.flatMap(({ packages }) => names(packages)), ...names(more)];

    expect(new Set(shown).size).toBe(shown.length);
    expect(names(sections[2].packages)).toEqual(['okta', 'ping_one', 'auth0']);
  });

  it('fills More integrations with curated extras, then other security packages, five at most', () => {
    const { more } = groupIntegrations(CATALOG);

    expect(names(more)).toEqual(['endpoint', 'wiz', '1password', 'auth0', 'cisco_asa']);
  });

  it('skips non-integration packages', () => {
    const { sections, more } = groupIntegrations(CATALOG);
    const shown = [...sections.flatMap(({ packages }) => names(packages)), ...names(more)];

    expect(shown).not.toContain('security_detection_engine');
  });

  it('filters by title or description, case-insensitively, and empties non-matching sections', () => {
    const { sections, more } = groupIntegrations(CATALOG, 'OKTA');

    expect(sections.map(({ packages }) => names(packages))).toEqual([[], [], ['okta'], []]);
    expect(more).toEqual([]);
  });

  it('shows more than three matches per section while searching', () => {
    const { sections } = groupIntegrations(CATALOG, 'logs');

    expect(sections[0].packages.length).toBeGreaterThan(3);
  });
});

describe('matchesQuery', () => {
  it('matches everything for a blank query', () => {
    expect(matchesQuery(CATALOG[0], '   ')).toBe(true);
  });

  it('matches the description', () => {
    expect(matchesQuery(pkg('x', [], { description: 'Firewall events' }), 'firewall')).toBe(true);
    expect(matchesQuery(pkg('x', [], { description: undefined }), 'firewall')).toBe(false);
  });
});
