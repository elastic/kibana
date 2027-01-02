/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { ALERT_EVENTS_DATA_STREAM, ALERTING_V2_RULE_API_PATH } from '@kbn/alerting-v2-constants';
import { expect } from '@kbn/scout-oblt/ui';
import {
  DIGITAL_EXPERIENCE_ALERT_TAG,
  type AlertRuleSummary,
  type CreateAlertRuleInput,
} from '../../../../common/types/alerts';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';
import { test, testData } from '../fixtures';

const WIDE_VIEWPORT = { width: 1800, height: 900 };
const INTERNAL_HEADERS = {
  'kbn-xsrf': 'scout',
  'x-elastic-internal-origin': 'kibana',
  'Content-Type': 'application/json;charset=UTF-8',
} as const;

const groupHashOf = (seed: string) => createHash('sha256').update(seed).digest('hex');

test.describe('Digital Experience alerts', { tag: DIGITAL_EXPERIENCE_TAGS }, () => {
  const createdRuleIds: string[] = [];

  test.beforeAll(async ({ apiServices }) => {
    await apiServices.core.settings(FLAG_ON_OVERRIDE);
  });

  test.beforeEach(async ({ browserAuth, page }) => {
    await browserAuth.loginAsAdmin();
    await page.setViewportSize(WIDE_VIEWPORT);
  });

  test.afterAll(async ({ apiServices, esClient, kbnClient }) => {
    for (const ruleId of createdRuleIds) {
      await esClient
        .deleteByQuery({
          index: ALERT_EVENTS_DATA_STREAM,
          query: { term: { 'rule.id': ruleId } },
          refresh: true,
        })
        .catch(() => {});
      await kbnClient
        .request({
          method: 'DELETE',
          path: `${ALERTING_V2_RULE_API_PATH}/${encodeURIComponent(ruleId)}`,
          headers: INTERNAL_HEADERS,
          ignoreErrors: [404],
          retries: 0,
        })
        .catch(() => {});
    }
    await apiServices.core.settings(FLAG_RESET_OVERRIDE);
  });

  test('opens the Universal Alerting rule form from an Overview card with active filters preserved', async ({
    page,
    pageObjects: { digitalExperience },
  }) => {
    await digitalExperience.gotoApplication(testData.OTEL_APPS.shop, {
      ...testData.TIME_RANGE,
      source: 'otel',
    });
    await expect(digitalExperience.otelOverviewPageLoads).toContainText(
      testData.OTEL_SHOP_PAGE_LOADS
    );

    await digitalExperience.overviewFilter('browser').click();
    await digitalExperience.overviewFilterOption('browser', 'Chrome').click();
    await expect(digitalExperience.overviewPill('browser')).toContainText('Browser: Chrome');

    await digitalExperience.pageLoadsCreateAlertButton.click();

    await expect(digitalExperience.composeDiscoverFlyout).toBeVisible();
    await expect(digitalExperience.composeDiscoverFlyout).toContainText('Chrome');
    await expect(digitalExperience.composeDiscoverFlyout).toContainText(testData.OTEL_APPS.shop);
    await digitalExperience.composeDiscoverFlyout.getByTestId('euiFlyoutCloseButton').click();
    await expect(page.getByTestId('composeDiscoverFlyout')).toBeHidden();
  });

  test('links active episodes in the embedded Alerts table back to Overview filters/group/time range and Errors tab', async ({
    esClient,
    kbnClient,
    page,
    pageObjects: { digitalExperience },
  }) => {
    const createDexRule = async (body: CreateAlertRuleInput): Promise<AlertRuleSummary> => {
      const { data } = await kbnClient.request<AlertRuleSummary>({
        method: 'POST',
        path: '/internal/digital_experience/alerts',
        headers: INTERNAL_HEADERS,
        body,
      });
      createdRuleIds.push(data.id);
      return data;
    };

    const webVitalRule = await createDexRule({
      templateId: 'web_vital',
      serviceName: testData.OTEL_APPS.shop,
      vital: 'lcp',
      name: 'Scout LCP spike — otel-shop',
      filters: { browser: [{ value: 'Chrome', exclude: false }] },
      groupBy: ['page'],
    });
    const errorSpikeRule = await createDexRule({
      templateId: 'error_group_spike',
      serviceName: testData.OTEL_APPS.shop,
      errorType: 'TypeError',
      name: 'Scout error spike — otel-shop',
    });

    const now = new Date().toISOString();
    await esClient.bulk({
      refresh: true,
      operations: [
        { create: { _index: ALERT_EVENTS_DATA_STREAM } },
        {
          '@timestamp': now,
          scheduled_timestamp: now,
          rule: { id: webVitalRule.id, version: 1 },
          group_hash: groupHashOf('scout-dex-web-vital'),
          alert: { id: `ep-${webVitalRule.id}`, status: 'active' },
          status: 'breached',
          source: 'internal',
          type: 'alert',
          space_id: 'default',
          reason: 'p75 LCP on otel-shop (page=/products) is 5200',
          data: {
            application: testData.OTEL_APPS.shop,
            page: '/products',
            value: 5200,
            threshold: 4000,
            samples: 12,
            range_from: testData.TIME_RANGE.rangeFrom,
            range_to: testData.TIME_RANGE.rangeTo,
          },
        },
        { create: { _index: ALERT_EVENTS_DATA_STREAM } },
        {
          '@timestamp': now,
          scheduled_timestamp: now,
          rule: { id: errorSpikeRule.id, version: 1 },
          group_hash: groupHashOf('scout-dex-error-spike'),
          alert: { id: `ep-${errorSpikeRule.id}`, status: 'active' },
          status: 'breached',
          source: 'internal',
          type: 'alert',
          space_id: 'default',
          reason: 'Error group spike on otel-shop: 15 occurrences',
          data: {
            application: testData.OTEL_APPS.shop,
            exception_type: 'TypeError',
            value: 15,
            threshold: 10,
            samples: 15,
            range_from: testData.TIME_RANGE.rangeFrom,
            range_to: testData.TIME_RANGE.rangeTo,
          },
        },
      ],
    });

    const gotoAlertsTab = async () => {
      await digitalExperience.gotoApplication(testData.OTEL_APPS.shop, {
        rangeFrom: 'now-1h',
        rangeTo: 'now',
        source: 'otel',
      });
      await digitalExperience.alertsTab.click();
    };

    await gotoAlertsTab();

    await expect(digitalExperience.manageRulesButton).toBeVisible();
    await expect(digitalExperience.manageRulesButton).toHaveAttribute(
      'href',
      new RegExp(encodeURIComponent(`tag:"${DIGITAL_EXPERIENCE_ALERT_TAG}"`))
    );

    const openEpisodeFlyout = async (ruleName: string) => {
      const row = page.getByRole('row').filter({ hasText: ruleName });
      await expect(row).toBeVisible();
      await row.getByTestId('docTableExpandToggleColumn').click();
      await expect(digitalExperience.episodeFlyout).toBeVisible();
      await expect(digitalExperience.episodeExtension).toBeVisible();
    };

    await test.step('restores rule filters, firing group, and alert time range on Overview', async () => {
      await openEpisodeFlyout(webVitalRule.name);
      await digitalExperience.episodeOpenViewButton.click();

      await expect(page).toHaveURL(/\/app\/digital_experience\/otel-shop\?/);
      await expect(page).toHaveURL(
        new RegExp(`rangeFrom=${encodeURIComponent(testData.TIME_RANGE.rangeFrom)}`)
      );
      await expect(page).toHaveURL(
        new RegExp(`rangeTo=${encodeURIComponent(testData.TIME_RANGE.rangeTo)}`)
      );
      await expect(digitalExperience.overviewPill('browser')).toContainText('Browser: Chrome');
      await expect(digitalExperience.overviewPill('pageUrl')).toContainText('Page: /products');
    });

    await test.step('links error group spike episodes back to the Errors tab', async () => {
      await gotoAlertsTab();
      await openEpisodeFlyout(errorSpikeRule.name);
      await digitalExperience.episodeOpenViewButton.click();

      await expect(page).toHaveURL(/\/app\/digital_experience\/otel-shop\/errors\?/);
      await expect(page).toHaveURL(
        new RegExp(`rangeFrom=${encodeURIComponent(testData.TIME_RANGE.rangeFrom)}`)
      );
      await expect(digitalExperience.errorsPanel).toContainText('x is undefined');
    });
  });
});
