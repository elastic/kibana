/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage } from '@kbn/scout';

const mockPackage = (name: string, title: string, policyTemplates: object[] = []) => ({
  id: name,
  name,
  title,
  version: '1.0.0',
  description: `Collect data from ${title}`,
  type: 'integration',
  release: 'ga',
  download: `/epr/${name}/${name}-1.0.0.zip`,
  path: `/package/${name}/1.0.0`,
  categories: ['web'],
  icons: [],
  policy_templates: policyTemplates,
});

const PACKAGES = [
  mockPackage('nginx', 'Nginx'),
  // Two policy templates, so the catalogue shows a card for each integration as well.
  mockPackage('apache', 'Apache', [
    { name: 'logs', title: 'Apache logs', description: 'Collect Apache logs' },
    { name: 'metrics', title: 'Apache metrics', description: 'Collect Apache metrics' },
  ]),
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
