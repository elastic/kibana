/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  CUSTOM_QUERY_RULE,
  DATA_LOAD_TIMEOUT_MS,
  FULL_KIBANA_SECURITY_ROLE,
  spaceTest,
  tags,
  type SecurityApiServicesFixture,
  type EsClient,
  type KbnClient,
  type KibanaRole,
} from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';

const SOURCE_INDEX_PREFIX = 'scout-bulk-add-alert-note';
const MAX_NOTES_PER_DOCUMENT = 100;
const TEST_TIMEOUT_MS = 5 * 60_000;
const ALERT_GENERATION_TIMEOUT_MS = 120_000;
const FILLER_NOTE_BATCH_SIZE = 20;
const NOTES_API_HEADERS = { 'elastic-api-version': '2023-10-31' };
// More than the 50 rows the alerts table loads first, and within a rule run's 100-alert cap.
const SELECT_ALL_ALERT_COUNT = 60;

const NOTES_READ_ONLY_ROLE: KibanaRole = {
  ...FULL_KIBANA_SECURITY_ROLE,
  kibana: [
    {
      base: [],
      feature: {
        siemV5: ['all'],
        securitySolutionAlertsV1: ['all'],
        securitySolutionRulesV4: ['all'],
        securitySolutionTimeline: ['all'],
        securitySolutionNotes: ['read'],
      },
      spaces: ['*'],
    },
  ],
};

const SPEC_TAGS = [...tags.stateful.classic, ...tags.serverless.security.complete];

spaceTest.describe('Bulk add note to alerts', { tag: SPEC_TAGS }, () => {
  let ruleName: string;
  let sourceIndex: string;
  let ruleId: string;
  let alertIds: string[];

  const indexSourceEvents = async (esClient: EsClient, positions: number[]) => {
    await esClient.bulk({
      refresh: true,
      operations: positions.flatMap((position) => [
        { index: { _index: sourceIndex } },
        { '@timestamp': new Date().toISOString(), message: `bulk note event ${position}` },
      ]),
    });
  };

  const generateAlerts = async (
    {
      apiServices,
      esClient,
      kbnClient,
    }: {
      apiServices: SecurityApiServicesFixture;
      esClient: EsClient;
      kbnClient: KbnClient;
    },
    spaceId: string,
    count: number
  ) => {
    // `_run_soon` answers 204 when it schedules a run, and 200 with a reason (for example the rule is
    // still running) when it does not.
    await expect
      .poll(
        async () => {
          const { data } = await kbnClient.request<string | undefined>({
            method: 'POST',
            path: `/s/${spaceId}/internal/alerting/rule/${ruleId}/_run_soon`,
          });
          return typeof data === 'string' && data.length > 0;
        },
        { timeout: ALERT_GENERATION_TIMEOUT_MS }
      )
      .toBe(false);
    await apiServices.detectionAlerts.waitForAlerts(ruleName, count, ALERT_GENERATION_TIMEOUT_MS);

    const { hits } = await esClient.search({
      index: `.alerts-security.alerts-${spaceId}`,
      query: { match_phrase: { 'kibana.alert.rule.name': ruleName } },
      size: count,
      _source: false,
    });
    alertIds = hits.hits.flatMap(({ _id }) => (_id ? [_id] : []));
  };

  spaceTest.setTimeout(TEST_TIMEOUT_MS);

  spaceTest.beforeEach(async ({ apiServices, scoutSpace, kbnClient, esClient }) => {
    alertIds = [];
    ruleName = `${CUSTOM_QUERY_RULE.name}_${scoutSpace.id}_${Date.now()}`;
    sourceIndex = `${SOURCE_INDEX_PREFIX}-${scoutSpace.id}`;

    await esClient.indices.delete({ index: sourceIndex, ignore_unavailable: true });
    await indexSourceEvents(esClient, [1, 2]);

    ({ id: ruleId } = await apiServices.detectionRule.createCustomQueryRule({
      ...CUSTOM_QUERY_RULE,
      index: [sourceIndex],
      name: ruleName,
    }));
    await generateAlerts({ apiServices, esClient, kbnClient }, scoutSpace.id, 2);
  });

  const findNotes = async (kbnClient: KbnClient, spaceId: string) => {
    const { data } = await kbnClient.request<{
      totalCount: number;
      notes: Array<{ noteId: string }>;
    }>({
      method: 'GET',
      path: `/s/${spaceId}/api/note?perPage=${
        2 * MAX_NOTES_PER_DOCUMENT
      }&documentIds=${alertIds.join('&documentIds=')}`,
      headers: NOTES_API_HEADERS,
    });
    return data;
  };

  spaceTest.afterEach(async ({ apiServices, esClient, kbnClient, scoutSpace }) => {
    try {
      const { notes } =
        alertIds.length > 0 ? await findNotes(kbnClient, scoutSpace.id) : { notes: [] };
      if (notes.length > 0) {
        await kbnClient.request({
          method: 'DELETE',
          path: `/s/${scoutSpace.id}/api/note`,
          headers: NOTES_API_HEADERS,
          body: { noteIds: notes.map(({ noteId }) => noteId) },
        });
      }
    } finally {
      await apiServices.detectionRule.deleteAll();
      await apiServices.detectionAlerts.deleteAll();
      await esClient.indices.delete({ index: sourceIndex, ignore_unavailable: true });
    }
  });

  spaceTest(
    'adds the note to every selected alert',
    async ({ browserAuth, pageObjects, page, kbnClient, scoutSpace }) => {
      const { alertsTablePage } = pageObjects;
      await browserAuth.loginWithCustomRole(FULL_KIBANA_SECURITY_ROLE);
      await alertsTablePage.navigate();
      await expect(
        alertsTablePage.alertsTable.getByTestId('ruleName').filter({ hasText: ruleName })
      ).toHaveCount(2, { timeout: DATA_LOAD_TIMEOUT_MS });

      await spaceTest.step('open Add note from Take action', async () => {
        await alertsTablePage.openBulkAddNotePanel();
        await expect(alertsTablePage.bulkAddNotePanel).toBeVisible();
        await expect(alertsTablePage.bulkAddNoteSubmitButton).toBeDisabled();
      });

      await spaceTest.step('submit the note', async () => {
        await alertsTablePage.submitBulkNote('Seen on host');
        await expect(page.getByText('Added the note to 2 alerts.')).toBeVisible();
      });

      const { totalCount } = await findNotes(kbnClient, scoutSpace.id);
      expect(totalCount).toBe(2);
    }
  );

  spaceTest(
    'adds the note to all matching alerts after select all, including unloaded ones',
    async ({ apiServices, browserAuth, esClient, pageObjects, page, kbnClient, scoutSpace }) => {
      const { alertsTablePage } = pageObjects;
      await indexSourceEvents(
        esClient,
        Array.from({ length: SELECT_ALL_ALERT_COUNT - 2 }, (_, index) => index + 3)
      );
      await generateAlerts(
        { apiServices, esClient, kbnClient },
        scoutSpace.id,
        SELECT_ALL_ALERT_COUNT
      );

      await browserAuth.loginWithCustomRole(FULL_KIBANA_SECURITY_ROLE);
      await alertsTablePage.navigate();
      const ruleRows = alertsTablePage.alertsTable
        .getByTestId('ruleName')
        .filter({ hasText: ruleName });
      await expect(ruleRows).not.toHaveCount(0, { timeout: DATA_LOAD_TIMEOUT_MS });
      expect(await ruleRows.count()).toBeLessThan(SELECT_ALL_ALERT_COUNT);

      await alertsTablePage.openBulkAddNotePanel({ selectAll: true });
      await alertsTablePage.submitBulkNote('Select all note');
      await expect(
        page.getByText(`Added the note to ${SELECT_ALL_ALERT_COUNT} alerts.`)
      ).toBeVisible();

      const { totalCount } = await findNotes(kbnClient, scoutSpace.id);
      expect(totalCount).toBe(SELECT_ALL_ALERT_COUNT);
    }
  );

  spaceTest(
    'reports the alerts that could not take another note',
    async ({ browserAuth, pageObjects, page, kbnClient, scoutSpace }) => {
      const { alertsTablePage } = pageObjects;
      const [fullAlertId] = alertIds;
      const fillerIndexes = Array.from({ length: MAX_NOTES_PER_DOCUMENT }, (_, index) => index);
      for (let start = 0; start < fillerIndexes.length; start += FILLER_NOTE_BATCH_SIZE) {
        await Promise.all(
          fillerIndexes.slice(start, start + FILLER_NOTE_BATCH_SIZE).map((index) =>
            kbnClient.request({
              method: 'PATCH',
              path: `/s/${scoutSpace.id}/api/note`,
              headers: NOTES_API_HEADERS,
              body: { note: { eventId: fullAlertId, note: `filler ${index}`, timelineId: '' } },
            })
          )
        );
      }

      await browserAuth.loginWithCustomRole(FULL_KIBANA_SECURITY_ROLE);
      await alertsTablePage.navigate();
      await expect(
        alertsTablePage.alertsTable.getByTestId('ruleName').filter({ hasText: ruleName })
      ).toHaveCount(2, { timeout: DATA_LOAD_TIMEOUT_MS });
      await alertsTablePage.openBulkAddNotePanel();
      await alertsTablePage.submitBulkNote('Seen on host');

      await expect(page.getByText('Added the note to 1 alert. 1 alert failed.')).toBeVisible();
      await expect(page.getByText(`Failed alerts (1 of 1 shown): ${fullAlertId}`)).toBeVisible();
    }
  );

  spaceTest(
    'is not offered to users who cannot write notes',
    async ({ browserAuth, pageObjects }) => {
      const { alertsTablePage } = pageObjects;
      await browserAuth.loginWithCustomRole(NOTES_READ_ONLY_ROLE);
      await alertsTablePage.navigate();
      await expect(
        alertsTablePage.alertsTable.getByTestId('ruleName').filter({ hasText: ruleName })
      ).toHaveCount(2, { timeout: DATA_LOAD_TIMEOUT_MS });
      await alertsTablePage.bulkActionsHeaderCheckbox.check();
      await alertsTablePage.selectedShowBulkActionsButton.click();

      await expect(alertsTablePage.bulkAddNoteMenuItem).toBeHidden();
    }
  );
});
