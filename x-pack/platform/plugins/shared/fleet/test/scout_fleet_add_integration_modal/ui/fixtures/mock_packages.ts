/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage } from '@kbn/scout';

const mockPackage = (
  name: string,
  title: string,
  {
    policyTemplates = [],
    categories = ['web'],
    group,
  }: { policyTemplates?: object[]; categories?: string[]; group?: string } = {}
) => ({
  id: name,
  name,
  title,
  version: '1.0.0',
  description: `Collect data from ${title}`,
  type: 'integration',
  release: 'ga',
  download: `/epr/${name}/${name}-1.0.0.zip`,
  path: `/package/${name}/1.0.0`,
  categories,
  icons: [],
  policy_templates: policyTemplates,
  ...(group ? { group } : {}),
});

const PACKAGES = [
  // No policy templates or data streams: classified as a package without an add integration flow.
  mockPackage('nginx', 'Nginx'),
  // Two policy templates, so the catalogue shows a card for each integration as well.
  mockPackage('apache', 'Apache', {
    policyTemplates: [
      { name: 'logs', title: 'Apache logs', description: 'Collect Apache logs' },
      { name: 'metrics', title: 'Apache metrics', description: 'Collect Apache metrics' },
    ],
  }),
  mockPackage('mysql', 'MySQL', { categories: ['datastore'] }),
  // Two packages of a known group: the catalogue shows one collection tile for them.
  mockPackage('redis', 'Redis', { categories: ['datastore'], group: 'redis' }),
  mockPackage('redis_otel', 'Redis OpenTelemetry', { categories: ['datastore'], group: 'redis' }),
];

const CATEGORIES = [
  { id: 'datastore', title: 'Database', count: 3 },
  { id: 'web', title: 'Web', count: 2 },
];

// The catalogue is driven by the package list: serve a fixed one so the suite doesn't depend on
// the package registry.
export const mockPackageList = (page: ScoutPage) =>
  page.route(
    (url) => url.pathname.endsWith('/api/fleet/epm/packages'),
    (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: PACKAGES }),
      })
  );

// The catalogue's category column is driven by the category list: serve a fixed one too.
export const mockCategoryList = (page: ScoutPage) =>
  page.route(
    (url) => url.pathname.endsWith('/api/fleet/epm/categories'),
    (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: CATEGORIES }),
      })
  );

// The package info adds the fields the integration details page reads to the list item.
const toPackageInfo = (pkg: (typeof PACKAGES)[number]) => ({
  ...pkg,
  latestVersion: pkg.version,
  status: 'not_installed',
  format_version: '3.0.0',
  owner: { github: 'elastic/integrations', type: 'elastic' },
  conditions: { kibana: { version: '*' } },
  data_streams: [],
  assets: { kibana: {}, elasticsearch: {} },
});

// Package info, which the Integrations page header reads to classify the selected package, and the
// integration details page reads to render. Served from the same fixed list, so neither depends on
// the package registry.
export const mockPackageInfo = (page: ScoutPage) =>
  page.route(
    (url) => /\/api\/fleet\/epm\/packages\/[^/]+\/[^/]+$/.test(url.pathname),
    (route) => {
      const [name, version] = new URL(route.request().url()).pathname.split('/').slice(-2);
      const item = PACKAGES.find((pkg) => pkg.name === name && pkg.version === version);
      return item
        ? route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ item: toPackageInfo(item) }),
          })
        : route.fallback();
    }
  );
