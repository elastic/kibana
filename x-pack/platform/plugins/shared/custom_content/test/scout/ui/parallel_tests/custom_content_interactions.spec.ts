/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags, type KibanaRole } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import { spaceTest, type CustomContentTestFixtures } from '../fixtures';

/**
 * Provides dashboards + data views so the analytics no-data page is skipped.
 */
const DASHBOARD_ARCHIVE =
  'src/platform/test/functional/fixtures/kbn_archiver/dashboard/current/kibana';

// An index with no time field: the dashboard's time range then does not filter the panel, and the
// rows do not depend on when the test runs. Spaces isolate saved objects, not indices, so every
// worker gets an index named after its space, and no worker can delete another's.
const HOSTS = ['web-1', 'web-2', 'web-3'];

const getHostsIndex = (spaceId: string) => `custom-content-interactions-${spaceId}`;
const getHostsQuery = (spaceId: string) =>
  `FROM ${getHostsIndex(spaceId)} | STATS requests = COUNT(*) BY host | SORT host`;
const getRenamedHostsQuery = (spaceId: string) =>
  `FROM ${getHostsIndex(spaceId)} | STATS requests = COUNT(*) BY name = host | SORT name`;
const getTiersQuery = (spaceId: string) =>
  `FROM ${getHostsIndex(spaceId)} | EVAL tier = CASE(host == "web-1", "gold", "silver") | STATS requests = COUNT(*) BY tier | SORT tier`;

const dashboardRole: KibanaRole = {
  elasticsearch: {
    cluster: ['monitor'],
    indices: [{ names: ['*'], privileges: ['read'] }],
  },
  kibana: [
    {
      base: [],
      feature: {
        dashboard_v2: ['all'],
      },
      spaces: ['*'],
    },
  ],
};

const HOST_TEMPLATE = `
{% for row in rows %}
  <div>
    <button data-cc-action="filter" data-cc-field="host" data-cc-value="{{ row.host.value }}">
      {{ row.host.value }}
    </button>
    <button
      aria-label="Exclude {{ row.host.value }}"
      data-cc-action="filter" data-cc-op="is_not" data-cc-field="host" data-cc-value="{{ row.host.value }}"
    >-</button>
  </div>
{% endfor %}`;

// One button asks for `region`, a field of the index that the query leaves out of its result, the
// other for `host`, which it returns. `region` is in the data view and filterable, so only the check
// of the columns of the query can refuse it: a field that does not exist would be refused anyway.
const MIXED_TEMPLATE = `
{% for row in rows %}
  <div>
    <button data-cc-action="filter" data-cc-field="region" data-cc-value="east">
      Unknown {{ row.host.value }}
    </button>
    <button data-cc-action="filter" data-cc-field="host" data-cc-value="{{ row.host.value }}">
      Known {{ row.host.value }}
    </button>
  </div>
{% endfor %}`;

// One button for each value of a column of the query: `name` (the query renames `host`) or `tier`
// (the query computes it).
const getColumnTemplate = (column: string) => `
{% for row in rows %}
  <button data-cc-action="filter" data-cc-field="${column}" data-cc-value="{{ row.${column}.value }}">
    {{ row.${column}.value }}
  </button>
{% endfor %}`;

spaceTest.describe(
  'Custom content panel click to filter',
  { tag: [...tags.stateful.classic] },
  () => {
    spaceTest.beforeAll(async ({ scoutSpace, esClient }) => {
      await scoutSpace.savedObjects.cleanStandardList();
      await scoutSpace.savedObjects.load(DASHBOARD_ARCHIVE);
      const index = getHostsIndex(scoutSpace.id);
      await esClient.indices.delete({ index, ignore_unavailable: true });
      await esClient.indices.create({
        index,
        mappings: { properties: { host: { type: 'keyword' }, region: { type: 'keyword' } } },
      });
      await esClient.bulk({
        refresh: true,
        operations: HOSTS.flatMap((host) => [
          { index: { _index: index } },
          { host, region: 'east' },
        ]),
      });
    });

    spaceTest.beforeEach(async ({ browserAuth, pageObjects }) => {
      await browserAuth.loginWithCustomRole(dashboardRole);
      await pageObjects.dashboard.openNewDashboard();
    });

    spaceTest.afterAll(async ({ scoutSpace, esClient }) => {
      // The index is on the cluster, which the teardown of the worker does not clean, so it goes even
      // when the cleanup of the saved objects fails.
      try {
        await scoutSpace.savedObjects.cleanStandardList();
      } finally {
        await esClient.indices.delete({
          index: getHostsIndex(scoutSpace.id),
          ignore_unavailable: true,
        });
      }
    });

    const addHostsPanel = async (
      {
        dashboard,
        customContentPanel,
      }: Pick<CustomContentTestFixtures['pageObjects'], 'dashboard' | 'customContentPanel'>,
      template: string,
      query: string
    ) => {
      await dashboard.openAddPanelFlyout();
      await customContentPanel.openFromAddPanelFlyout();
      await customContentPanel.setTemplate(template);
      await customContentPanel.setEsqlQuery(query);
      await customContentPanel.applyAndClose();
    };

    spaceTest(
      'a click adds a filter to the dashboard, and the next click on it flips the same filter',
      async ({ pageObjects, scoutSpace }) => {
        const { customContentPanel, filterBar } = pageObjects;
        await addHostsPanel(pageObjects, HOST_TEMPLATE, getHostsQuery(scoutSpace.id));

        const iframe = customContentPanel.getPanelIframe();
        await expect(iframe.getByRole('button', { name: 'web-1', exact: true })).toBeVisible();
        await expect(iframe.getByRole('button', { name: 'web-3', exact: true })).toBeVisible();

        await spaceTest.step('clicking a host filters the dashboard by it', async () => {
          await customContentPanel.clickPanelButton('web-1');

          await expect
            .poll(() => filterBar.hasFilter({ field: 'host', value: 'web-1', negated: false }))
            .toBe(true);
          // The panel runs its own query with the dashboard's filters, so it narrows too.
          await expect(iframe.getByRole('button', { name: 'web-3', exact: true })).toBeHidden();
          expect(await filterBar.getFilterCount()).toBe(1);
        });

        await spaceTest.step(
          'excluding that host flips the filter instead of adding one',
          async () => {
            await customContentPanel.clickPanelButton('Exclude web-1');

            await expect
              .poll(() => filterBar.hasFilter({ field: 'host', value: 'web-1', negated: true }))
              .toBe(true);
            await expect(iframe.getByRole('button', { name: 'web-3', exact: true })).toBeVisible();
            await expect(iframe.getByRole('button', { name: 'web-1', exact: true })).toBeHidden();
            expect(await filterBar.getFilterCount()).toBe(1);
          }
        );
      }
    );

    spaceTest(
      'a click on a field the query did not return adds nothing',
      async ({ pageObjects, scoutSpace }) => {
        const { customContentPanel, filterBar } = pageObjects;
        await addHostsPanel(pageObjects, MIXED_TEMPLATE, getHostsQuery(scoutSpace.id));

        const iframe = customContentPanel.getPanelIframe();
        await expect(
          iframe.getByRole('button', { name: 'Known web-1', exact: true })
        ).toBeVisible();

        // Nothing happens to wait on when a click is refused, so a real click follows it: once its
        // filter is there, the refused one would be too, since clicks are handled in order.
        await customContentPanel.clickPanelButton('Unknown web-1');
        await customContentPanel.clickPanelButton('Known web-2');

        await expect
          .poll(() => filterBar.hasFilter({ field: 'host', value: 'web-2', negated: false }))
          .toBe(true);
        expect(await filterBar.getFilterCount()).toBe(1);
      }
    );

    spaceTest(
      'a click on a column that the query renames filters on the field it renames',
      async ({ pageObjects, scoutSpace }) => {
        const { customContentPanel, filterBar } = pageObjects;
        await addHostsPanel(
          pageObjects,
          getColumnTemplate('name'),
          getRenamedHostsQuery(scoutSpace.id)
        );

        const iframe = customContentPanel.getPanelIframe();
        await expect(iframe.getByRole('button', { name: 'web-3', exact: true })).toBeVisible();

        await customContentPanel.clickPanelButton('web-1');

        await expect
          .poll(() => filterBar.hasFilter({ field: 'host', value: 'web-1', negated: false }))
          .toBe(true);
        await expect(iframe.getByRole('button', { name: 'web-3', exact: true })).toBeHidden();
        await expect(iframe.getByRole('button', { name: 'web-1', exact: true })).toBeVisible();
        expect(await filterBar.getFilterCount()).toBe(1);
      }
    );

    spaceTest(
      'a click on a column that the query computes adds an ES|QL filter, which the panel applies',
      async ({ pageObjects, scoutSpace }) => {
        const { customContentPanel, filterBar } = pageObjects;
        await addHostsPanel(pageObjects, getColumnTemplate('tier'), getTiersQuery(scoutSpace.id));

        const iframe = customContentPanel.getPanelIframe();
        await expect(iframe.getByRole('button', { name: 'silver', exact: true })).toBeVisible();

        await customContentPanel.clickPanelButton('gold');

        await expect
          .poll(() => filterBar.hasFilter({ field: 'tier', value: 'gold', negated: false }))
          .toBe(true);
        // `tier` is not in the index, so the panel adds the filter to the end of its query.
        await expect(iframe.getByRole('button', { name: 'silver', exact: true })).toBeHidden();
        await expect(iframe.getByRole('button', { name: 'gold', exact: true })).toBeVisible();
        expect(await filterBar.getFilterCount()).toBe(1);
      }
    );
  }
);
