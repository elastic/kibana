/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { test, tags } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';

const NEW_NAVIGATION_FLAG = 'securitySolution.entityAnalyticsNewNavigation';
const NEW_HOME_PAGE_FLAG = 'securitySolution.useNewEntityAnalyticsPage';
const FLAGS_ON = { [NEW_NAVIGATION_FLAG]: true, [NEW_HOME_PAGE_FLAG]: true };
const FLAGS_OFF = { [NEW_NAVIGATION_FLAG]: null, [NEW_HOME_PAGE_FLAG]: null };

const RUN_ID = randomUUID().slice(0, 8);
const WATCHLIST_NAME = `scout-overview-watchlist-${RUN_ID}`;
// Critical risk, extreme-impact criticality and on the watchlist.
const CRITICAL_HOST = `scout-overview-critical-host-${RUN_ID}`;
// Low risk, low-impact criticality, on no watchlist.
const LOW_HOST = `scout-overview-low-host-${RUN_ID}`;

test.describe('Entity analytics overview page', { tag: [...tags.stateful.classic] }, () => {
  // Another suite may already run the host engine: then this suite only removes its own entities.
  let installedHostEngine = false;
  let watchlistId: string;

  test.beforeAll(async ({ apiServices, esClient }) => {
    await apiServices.core.settings({ 'feature_flags.overrides': FLAGS_ON });
    const { engines } = await apiServices.entityAnalytics.getEntityStoreStatus();
    installedHostEngine = !engines.some(({ type }) => type === 'host');
    await apiServices.entityAnalytics.installEntityStoreV2(['host']);

    ({ id: watchlistId } = await apiServices.entityAnalytics.createWatchlist({
      name: WATCHLIST_NAME,
      riskModifier: 1,
    }));

    const now = new Date().toISOString();
    const seed = [
      { name: CRITICAL_HOST, level: 'Critical', score: 95, criticality: 'extreme_impact' },
      { name: LOW_HOST, level: 'Low', score: 20, criticality: 'low_impact' },
    ];
    for (const { name, level, score, criticality } of seed) {
      await esClient.index({
        index: 'entities-latest-default',
        refresh: true,
        document: {
          '@timestamp': now,
          host: { name },
          asset: { criticality },
          entity: {
            id: `host:${name}`,
            name,
            EngineMetadata: { Type: 'host' },
            lifecycle: { first_seen: now },
            risk: { calculated_score: score, calculated_score_norm: score, calculated_level: level },
            ...(name === CRITICAL_HOST ? { attributes: { watchlists: [watchlistId] } } : {}),
          },
        },
      });
    }
  });

  test.beforeEach(async ({ browserAuth }) => {
    await browserAuth.loginAsPrivilegedUser();
  });

  test.afterAll(async ({ apiServices }) => {
    await apiServices.entityAnalytics.deleteWatchlist(watchlistId);
    if (installedHostEngine) {
      await apiServices.entityAnalytics.uninstallEntityStoreV2(['host']);
    } else {
      await apiServices.entityAnalytics.deleteEntityStoreEntries([
        `host:${CRITICAL_HOST}`,
        `host:${LOW_HOST}`,
      ]);
    }
    await apiServices.core.settings({ 'feature_flags.overrides': FLAGS_OFF });
  });

  test('renders every section with the seeded data', async ({ pageObjects }) => {
    const { entityAnalyticsOverviewPage: overview } = pageObjects;
    await overview.goto();

    for (const title of overview.sectionTitles) {
      await expect(overview.section(title)).toBeVisible();
    }
    await expect(overview.timeRangeButton('24h')).toBeVisible();
    await expect(overview.section('Top riskiest entities')).toContainText(CRITICAL_HOST);
    await expect(overview.section('Watchlists')).toContainText(WATCHLIST_NAME);
    await expect(overview.sectionLink('Asset criticality', /Extreme Impact/)).toBeVisible();
    // The legend counts come from the entity store now, so the seeded Critical and Low hosts show as a non-zero count.
    const riskPosture = overview.section('Risk posture');
    await expect(riskPosture.getByTestId('riskPostureHeadline')).toBeVisible();
    await expect(riskPosture.getByTestId('riskPostureLegend-Critical')).toContainText(/[1-9]/);
    await expect(riskPosture.getByTestId('riskPostureLegend-Low')).toContainText(/[1-9]/);
    await expect(riskPosture.getByTestId('riskPostureSeriesError')).toBeHidden();
    // A signal's title is a link only when it has entities: the seeded risky host, first seen now, counts on "New & alerting".
    await expect(overview.sectionLink('Needs attention', /New & alerting/)).toBeVisible();
  });

  test('changing the time range reloads the sections and is kept in the URL', async ({
    page,
    pageObjects,
  }) => {
    const { entityAnalyticsOverviewPage: overview } = pageObjects;
    await overview.goto();
    await expect(overview.timeRangeButton('24h')).toHaveAttribute('aria-pressed', 'true');

    const requeried = page.waitForRequest((request) => request.url().includes('/internal/search/esql'));
    await overview.selectTimeRange('7d');
    await requeried;

    await expect(overview.timeRangeButton('7d')).toHaveAttribute('aria-pressed', 'true');
    for (const title of overview.sectionTitles) {
      await expect(overview.section(title)).toBeVisible();
    }

    await page.reload();
    await expect(overview.section('Risk posture')).toBeVisible();
    expect(new URL(page.url()).searchParams.get('eaTimeRange')).toBe('7d');
    await expect(overview.timeRangeButton('7d')).toHaveAttribute('aria-pressed', 'true');
  });

  test('every section links to All entities with its filter and the selected time range', async ({
    page,
    pageObjects,
  }) => {
    const { entityAnalyticsOverviewPage: overview } = pageObjects;
    const riskPosture = overview.section('Risk posture');
    const links = [
      {
        name: 'Needs attention tile',
        getLink: () => overview.sectionLink('Needs attention', /New & alerting/),
        params: { eaActiveTile: 'newEntity' },
      },
      {
        name: 'Needs attention browse all',
        getLink: () => overview.sectionLink('Needs attention', /Browse all entities/),
        params: {},
      },
      {
        name: 'Watchlist row',
        getLink: () => overview.sectionLink('Watchlists', WATCHLIST_NAME),
        params: { eaWatchlists: watchlistId },
      },
      {
        name: 'Risk posture legend',
        getLink: () => riskPosture.getByTestId('riskPostureLegend-Critical').getByRole('link'),
        params: { eaRiskLevels: 'Critical' },
      },
      {
        name: 'Asset criticality row',
        getLink: () => overview.sectionLink('Asset criticality', /Extreme Impact/),
        params: { eaAssetCriticality: 'extreme_impact' },
      },
    ];

    for (const { name, getLink, params } of links) {
      await test.step(name, async () => {
        await overview.goto();
        await overview.selectTimeRange('7d');
        await getLink().click();

        await page.waitForURL(/entity_analytics_all_entities/);
        const { searchParams } = new URL(page.url());
        expect(searchParams.get('eaTimeRange')).toBe('7d');
        for (const [key, value] of Object.entries(params)) {
          expect(searchParams.get(key)).toBe(value);
        }
      });
    }
  });
});
