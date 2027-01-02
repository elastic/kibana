/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The subset of a Fleet `GET /api/fleet/epm/packages` item the catalog reads. */
export interface IntegrationPackage {
  name: string;
  title: string;
  version: string;
  description?: string;
  icons?: ReadonlyArray<{ src: string; type?: string }>;
  categories?: readonly string[];
  type?: string;
  status?: string;
}

export type IntegrationSectionId = 'cloud' | 'endpoint' | 'identity' | 'network';

interface SectionDefinition {
  id: IntegrationSectionId;
  /** Fleet categories that fill the section after its curated picks. */
  categories: readonly string[];
  /** Each entry is one slot; alternatives within a slot are tried in order. */
  curated: ReadonlyArray<readonly string[]>;
}

export interface IntegrationSection {
  id: IntegrationSectionId;
  packages: IntegrationPackage[];
}

export interface GroupedIntegrations {
  sections: IntegrationSection[];
  more: IntegrationPackage[];
}

export const SECTION_SIZE = 3;
export const MORE_SIZE = 5;
/** While searching, a section can show more than its default picks. */
export const SEARCH_SECTION_SIZE = 6;

const SECURITY_CATEGORY = 'security';

export const SECTION_DEFINITIONS: readonly SectionDefinition[] = [
  {
    id: 'cloud',
    categories: ['cloudsecurity_cdr'],
    curated: [['aws'], ['gcp'], ['azure', 'microsoft_defender_cloud']],
  },
  {
    id: 'endpoint',
    categories: ['edr_xdr'],
    curated: [['crowdstrike'], ['sentinel_one'], ['m365_defender', 'microsoft_defender_endpoint']],
  },
  {
    id: 'identity',
    categories: ['iam'],
    curated: [['okta'], ['entityanalytics_entra_id', 'azure'], ['ping_one', 'ping_federate']],
  },
  {
    id: 'network',
    categories: ['network_security', 'firewall_security'],
    curated: [['panw'], ['zscaler_zia'], ['cloudflare_logpush']],
  },
] as const;

/** Well-known security packages offered as "More integrations" before the rest of the catalog. */
export const MORE_CURATED: readonly string[] = [
  'endpoint',
  'wiz',
  'o365',
  'google_workspace',
  'fortinet_fortigate',
  'cisco_duo',
];

const isIntegration = (pkg: IntegrationPackage): boolean =>
  pkg.type === undefined || pkg.type === 'integration';

const hasCategory = (pkg: IntegrationPackage, categories: readonly string[]): boolean =>
  (pkg.categories ?? []).some((category) => categories.includes(category));

/** Case-insensitive match on the package title or description; an empty query matches all. */
export const matchesQuery = (pkg: IntegrationPackage, query: string): boolean => {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return true;
  }
  return (
    pkg.title.toLowerCase().includes(needle) ||
    (pkg.description ?? '').toLowerCase().includes(needle)
  );
};

const byTitle = (a: IntegrationPackage, b: IntegrationPackage): number =>
  a.title.localeCompare(b.title);

/**
 * Picks the packages for each catalog section and the "More integrations" row. Curated packages
 * come first, then the section's Fleet categories fill the remaining slots. No package appears twice.
 * With a search query, only matching packages are picked, so non-matching sections end up empty.
 */
export const groupIntegrations = (
  packages: readonly IntegrationPackage[],
  query: string = ''
): GroupedIntegrations => {
  const searching = query.trim().length > 0;
  const sectionSize = searching ? SEARCH_SECTION_SIZE : SECTION_SIZE;
  const byName = new Map<string, IntegrationPackage>();
  for (const pkg of packages) {
    if (isIntegration(pkg) && !byName.has(pkg.name)) {
      byName.set(pkg.name, pkg);
    }
  }
  const all = [...byName.values()].sort(byTitle);
  const used = new Set<string>();

  const isAvailable = (pkg: IntegrationPackage | undefined): pkg is IntegrationPackage =>
    pkg !== undefined && !used.has(pkg.name) && matchesQuery(pkg, query);

  const take = (target: IntegrationPackage[], pkg: IntegrationPackage) => {
    used.add(pkg.name);
    target.push(pkg);
  };

  const sections = SECTION_DEFINITIONS.map<IntegrationSection>(({ id, categories, curated }) => {
    const picked: IntegrationPackage[] = [];
    for (const slot of curated) {
      const pick = slot.map((name) => byName.get(name)).find(isAvailable);
      if (pick && picked.length < sectionSize) {
        take(picked, pick);
      }
    }
    for (const pkg of all) {
      if (picked.length >= sectionSize) {
        break;
      }
      if (hasCategory(pkg, categories) && isAvailable(pkg)) {
        take(picked, pkg);
      }
    }
    return { id, packages: picked };
  });

  const more: IntegrationPackage[] = [];
  const moreCandidates = [
    ...MORE_CURATED.map((name) => byName.get(name)),
    ...all.filter((pkg) => hasCategory(pkg, [SECURITY_CATEGORY])),
  ];
  for (const pkg of moreCandidates) {
    if (more.length >= MORE_SIZE) {
      break;
    }
    if (isAvailable(pkg)) {
      take(more, pkg);
    }
  }

  return { sections, more };
};
