/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { APP_LOAD_TIMEOUT_MS, type ScoutPage } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { spaceTest, tags } from '../fixtures';
import {
  seedEndpointHosts,
  type SeededEndpointHosts,
} from '../../../edr_response_actions/common/seed_endpoint_hosts';
import { PARALLEL_HOST_SEED_TIMEOUT_MS } from '../../../edr_response_actions/common/get_file_spec_helpers';
import { HOST_METADATA_LIST_ROUTE } from '../../../../../common/endpoint/constants';
import { EndpointSortableField } from '../../../../../common/endpoint/types';

// Local serverless only: seedEndpointHosts needs the file-realm system indices superuser,
// which Cloud serverless (MKI) can't provision (see createSystemIndicesEsClient).
const SPEC_TAGS = [...tags.stateful.classic, '@local-serverless-security_complete'];

// enrolled_at is only the default sort; it has no column.
const SORTABLE_COLUMNS = Object.values(EndpointSortableField).filter(
  (field) => field !== EndpointSortableField.ENROLLED_AT
);

/**
 * Waits for the next endpoint list response; with `sort`, only one requested with that sort.
 * `onPageLoad` gives it the same budget as `endpointList.goto()`: on a cold load the first list
 * response arrived after the default 10s action timeout in CI.
 */
const waitForEndpointList = (
  page: ScoutPage,
  {
    sort,
    onPageLoad = false,
  }: { sort?: { field: string; direction: 'asc' | 'desc' }; onPageLoad?: boolean } = {}
): ReturnType<ScoutPage['waitForResponse']> =>
  page.waitForResponse(
    (response) => {
      const url = new URL(response.url());
      if (!url.pathname.endsWith(HOST_METADATA_LIST_ROUTE)) {
        return false;
      }
      return (
        !sort ||
        (url.searchParams.get('sortField') === sort.field &&
          url.searchParams.get('sortDirection') === sort.direction)
      );
    },
    onPageLoad ? { timeout: APP_LOAD_TIMEOUT_MS } : undefined
  );

spaceTest.describe('Endpoint list sorting', { tag: SPEC_TAGS }, () => {
  let seeded: SeededEndpointHosts | undefined;

  spaceTest.beforeAll(async ({ esClient, kbnClient, scoutSpace, config }) => {
    spaceTest.setTimeout(PARALLEL_HOST_SEED_TIMEOUT_MS);
    // Serverless has no solution view setting: a security project is always the security solution.
    if (!config.serverless) {
      await scoutSpace.setSolutionView('security');
    }
    seeded = await seedEndpointHosts({
      esClient,
      kbnClient,
      spaceId: scoutSpace.id,
      config,
      count: 3,
      isolation: false,
    });
  });

  spaceTest.beforeEach(async ({ browserAuth }) => {
    await browserAuth.loginAsT1Analyst();
  });

  spaceTest.afterAll(async () => {
    await seeded?.cleanup();
  });

  spaceTest('no column is sorted by default', async ({ page, pageObjects }) => {
    const { endpointList } = pageObjects;
    const [response] = await Promise.all([
      waitForEndpointList(page, { onPageLoad: true }),
      endpointList.goto(),
    ]);
    expect(response.status()).toBe(200);
    // Without a sort in the URL the page sends none, and the server applies and echoes its default (enrolled_at desc).
    const { searchParams } = new URL(response.url());
    expect(searchParams.has('sortField')).toBe(false);
    expect(searchParams.has('sortDirection')).toBe(false);
    const { sortField, sortDirection } = await response.json();
    expect(sortField).toBe('enrolled_at');
    expect(sortDirection).toBe('desc');
    for (const host of seeded?.hosts ?? []) {
      await expect(endpointList.rowFor(host.hostname)).toBeVisible();
    }
    await expect(endpointList.total).toHaveText('Showing 3 endpoints');
    // The default sort (enrolled_at) has no column, so every sortable header shows none.
    for (const field of SORTABLE_COLUMNS) {
      await expect(endpointList.sortableHeader(field)).toHaveAttribute('aria-sort', 'none');
    }
  });

  spaceTest('sorts by each column ascending then descending', async ({ page, pageObjects }) => {
    const { endpointList } = pageObjects;
    await endpointList.goto();
    await expect(endpointList.total).toHaveText('Showing 3 endpoints');
    await endpointList.pauseAutoRefresh();

    for (const field of SORTABLE_COLUMNS) {
      await spaceTest.step(`sort by ${field}`, async () => {
        const header = endpointList.sortableHeader(field);
        // The header shows the sort the server echoed back, not the one the click requested.
        for (const [direction, ariaSort] of [
          ['asc', 'ascending'],
          ['desc', 'descending'],
        ] as const) {
          const [response] = await Promise.all([
            waitForEndpointList(page, { sort: { field, direction } }),
            header.click(),
          ]);
          expect(response.status()).toBe(200);
          await expect(header).toHaveAttribute('aria-sort', ariaSort);
          // Set by the same response as aria-sort, so this is the sorted response's total.
          await expect(endpointList.total).toHaveText('Showing 3 endpoints');
        }
      });
    }
  });

  spaceTest('applies the sort passed in the URL', async ({ page, pageObjects }) => {
    const { endpointList } = pageObjects;
    const sort = { field: EndpointSortableField.HOST_STATUS, direction: 'desc' } as const;
    const [response] = await Promise.all([
      waitForEndpointList(page, { sort, onPageLoad: true }),
      endpointList.goto({ sortField: sort.field, sortDirection: sort.direction }),
    ]);
    expect(response.status()).toBe(200);
    await expect(endpointList.sortableHeader(sort.field)).toHaveAttribute(
      'aria-sort',
      'descending'
    );
    await expect(endpointList.total).toHaveText('Showing 3 endpoints');
  });
});
