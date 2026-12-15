/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { expect } from '@kbn/scout-security/ui';
import { spaceTest, tags } from '../fixtures';
import { createFileIndicators } from '../fixtures/indicators';

const FEED_NAME = 'AbuseCH Malware';
const DATASET = 'ti_abusech.malware';
// Outside the dates of the threat intelligence archives other suites load (2021-03, 2022-06).
const INDICATOR_TIMESTAMP = '2023-05-10T12:00:00.000Z';
const TIME_RANGE = { from: '2023-05-01T00:00:00.000Z', to: '2023-05-31T23:59:59.999Z' } as const;
const CASE_DESCRIPTION = 'Case created by the threat intelligence Scout test';
const ATTACHMENT_TEXTS = [
  'added an indicator of compromise',
  'Indicator name',
  'Indicator type',
  'Feed name',
] as const;

// `endgame-*` is in the default Security data view and readable by the platform engineer role.
const indicatorIndex = (spaceId: string) =>
  `endgame-scout-ti-cases-${spaceId.replace(/[^a-z0-9]/gi, '').toLowerCase()}`;
// The other worker's indicator shares the time range, so each test targets its own by name.
const indicatorName = (spaceId: string) => createHash('sha256').update(spaceId).digest('hex');
const caseTitles = (spaceId: string) =>
  ({
    newFromTable: `ti-new-table-${spaceId}`,
    existingForTable: `ti-existing-table-${spaceId}`,
    newFromFlyout: `ti-new-flyout-${spaceId}`,
  }) as const;

spaceTest.describe(
  'Threat intelligence indicators added to cases',
  { tag: tags.stateful.classic },
  () => {
    const caseIds = new Set<string>();
    let existingCaseId = '';

    spaceTest.beforeAll(async ({ apiServices, esClient, scoutSpace }) => {
      await scoutSpace.setSolutionView('security');
      await createFileIndicators(esClient, indicatorIndex(scoutSpace.id), [
        {
          feedName: FEED_NAME,
          dataset: DATASET,
          timestamp: INDICATOR_TIMESTAMP,
          sha256: indicatorName(scoutSpace.id),
        },
      ]);
      // A case without the indicator, so a silent no-op or a link to another case fails the test.
      const { data } = await apiServices.cases.create(
        {
          title: caseTitles(scoutSpace.id).existingForTable,
          description: CASE_DESCRIPTION,
          tags: [],
          connector: { id: 'none', name: 'none', type: '.none', fields: null },
          settings: { syncAlerts: false, extractObservables: false },
          owner: 'securitySolution',
        },
        scoutSpace.id
      );
      existingCaseId = data.id;
      caseIds.add(data.id);
    });

    spaceTest.beforeEach(async ({ browserAuth, pageObjects }) => {
      await browserAuth.loginAsPlatformEngineer();
      await pageObjects.indicatorsPage.goto(TIME_RANGE);
    });

    spaceTest.afterAll(async ({ apiServices, esClient, scoutSpace }) => {
      // Also finds a case created in the UI whose id was not read because a step failed first.
      for (const title of Object.values(caseTitles(scoutSpace.id))) {
        const { data } = await apiServices.cases.find(
          { search: title, searchFields: 'title' },
          scoutSpace.id
        );
        data.filter((found) => found.title === title).forEach(({ id }) => caseIds.add(id));
      }
      await apiServices.cases.delete([...caseIds], scoutSpace.id);
      await esClient.indices.delete({
        index: indicatorIndex(scoutSpace.id),
        ignore_unavailable: true,
      });
    });

    spaceTest(
      'adds the indicator to a new and to an existing case from the indicators table',
      async ({ pageObjects, scoutSpace }) => {
        const { indicatorsPage } = pageObjects;
        const name = indicatorName(scoutSpace.id);

        await spaceTest.step('add to a new case', async () => {
          await indicatorsPage.openRowMoreActions(name);
          await expect(indicatorsPage.tableAddToCaseItem).toBeEnabled();
          await indicatorsPage.openCaseSelector(indicatorsPage.tableAddToCaseItem);
          await indicatorsPage.createCaseFromSelector(
            caseTitles(scoutSpace.id).newFromTable,
            CASE_DESCRIPTION
          );
          await indicatorsPage.openCaseFromToast();
          caseIds.add(indicatorsPage.getOpenCaseId());

          await expect(
            indicatorsPage.indicatorAttachmentsWith([...ATTACHMENT_TEXTS, name])
          ).toBeVisible();
        });

        await spaceTest.step('add to an existing case', async () => {
          await indicatorsPage.goto(TIME_RANGE);
          await indicatorsPage.openRowMoreActions(name);
          await indicatorsPage.openCaseSelector(indicatorsPage.tableAddToCaseItem);
          await indicatorsPage.selectCase(existingCaseId);
          await indicatorsPage.openCaseFromToast();

          expect(indicatorsPage.getOpenCaseId()).toBe(existingCaseId);
          await expect(indicatorsPage.indicatorAttachments).toHaveCount(1);
          await expect(
            indicatorsPage.indicatorAttachmentsWith([...ATTACHMENT_TEXTS, name])
          ).toBeVisible();
        });
      }
    );

    spaceTest(
      'adds the indicator to a new and to an existing case from the indicator flyout',
      async ({ pageObjects, scoutSpace }) => {
        const { indicatorsPage } = pageObjects;
        const name = indicatorName(scoutSpace.id);
        let newCaseId = '';

        await spaceTest.step('add to a new case', async () => {
          await indicatorsPage.openFlyoutTakeAction(name);
          await expect(indicatorsPage.flyoutAddToCaseItem).toBeEnabled();
          await indicatorsPage.openCaseSelector(indicatorsPage.flyoutAddToCaseItem);
          await indicatorsPage.createCaseFromSelector(
            caseTitles(scoutSpace.id).newFromFlyout,
            CASE_DESCRIPTION
          );
          await indicatorsPage.openCaseFromToast();
          newCaseId = indicatorsPage.getOpenCaseId();
          caseIds.add(newCaseId);

          await expect(
            indicatorsPage.indicatorAttachmentsWith([...ATTACHMENT_TEXTS, name])
          ).toBeVisible();
        });

        // A case that already holds the indicator stays selectable and stores it a second time.
        await spaceTest.step(
          'add to an existing case that already holds the indicator',
          async () => {
            await indicatorsPage.goto(TIME_RANGE);
            await indicatorsPage.openFlyoutTakeAction(name);
            await indicatorsPage.openCaseSelector(indicatorsPage.flyoutAddToCaseItem);
            await expect(indicatorsPage.selectCaseButton(newCaseId)).toBeEnabled();
            await indicatorsPage.selectCase(newCaseId);
            await indicatorsPage.openCaseFromToast();

            expect(indicatorsPage.getOpenCaseId()).toBe(newCaseId);
            await expect(indicatorsPage.indicatorAttachments).toHaveCount(2);
            await expect(
              indicatorsPage.indicatorAttachmentsWith([...ATTACHMENT_TEXTS, name])
            ).toHaveCount(2);
          }
        );
      }
    );
  }
);
