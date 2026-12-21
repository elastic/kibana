/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import { WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID } from '@kbn/workflows';
import { spaceTest as test } from '../../fixtures';

/** The categories hovered: the ones whose steps have icons that are fetched the first time they are drawn. */
const HOVERED_CATEGORIES = 6;
/** What an icon that is still being fetched is drawn as: an empty icon of its size. */
const ICON_FETCH_PLACEHOLDER = '[data-icon-type="empty"]';

interface FlashWindow {
  __menuFlashes: string[];
}

test.describe(
  'Workflow graph — the add-step menu',
  {
    tag: [
      ...tags.stateful.classic,
      ...tags.serverless.observability.complete,
      ...tags.serverless.security.complete,
    ],
  },
  () => {
    test.beforeAll(async ({ scoutSpace }) => {
      await scoutSpace.uiSettings.set({ [WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID]: true });
    });

    test.beforeEach(async ({ browserAuth, pageObjects }) => {
      await browserAuth.loginAsPrivilegedUser();
      await pageObjects.workflowEditor.gotoNewWorkflow();
      await pageObjects.workflowEditor.graphCanvas.waitFor({ state: 'visible' });
    });

    test.afterAll(async ({ scoutSpace }) => {
      await scoutSpace.uiSettings.unset(WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID);
    });

    test('hovering the categories the first time does not hide the modal or play its entry animation again', async ({
      pageObjects,
      page,
    }) => {
      const { workflowGraphAuthoring: authoring } = pageObjects;
      await authoring.addTrigger('Manual', true);
      await authoring.closeTriggerPanel();

      await authoring.openAddStepFromWire({ mode: 'prepend-step' });
      const modal = page.testSubj.locator('actionsMenuModal');
      await modal.waitFor();
      // The modal fades in when it opens; what is looked for starts after that.
      await expect.poll(() => modal.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');

      await page.evaluate(() => {
        const flashes: string[] = [];
        (window as unknown as FlashWindow).__menuFlashes = flashes;
        const menu = document.querySelector('[data-test-subj="actionsMenuModal"]');
        const ancestors = new Set<Element>();
        for (let el = menu; el && el !== document.body; el = el.parentElement) ancestors.add(el);
        // A boundary that suspends hides what it holds with `display: none`.
        new MutationObserver((records) =>
          records.forEach((record) => {
            const style = (record.target as Element).getAttribute('style') ?? '';
            if (ancestors.has(record.target as Element) && style.includes('display: none')) {
              flashes.push(`hidden: ${style}`);
            }
          })
        ).observe(document.body, { attributes: true, attributeFilter: ['style'], subtree: true });
        // Showing it again plays the entry animation of the modal, or of the elements that hold it, again.
        document.addEventListener(
          'animationstart',
          (event) => {
            if (ancestors.has(event.target as Element)) {
              flashes.push(`animation: ${event.animationName}`);
            }
          },
          true
        );
      });

      // The chunks of the icons that are fetched while the categories are hovered.
      let scriptsInFlight = 0;
      page.on('request', (request) => {
        if (request.resourceType() === 'script') scriptsInFlight += 1;
      });
      const settled = (request: { resourceType: () => string }) => {
        if (request.resourceType() === 'script') scriptsInFlight -= 1;
      };
      page.on('requestfinished', settled);
      page.on('requestfailed', settled);

      const categories = await page.getByRole('option').all();
      for (const category of categories.slice(0, HOVERED_CATEGORIES)) {
        await category.hover();
      }
      // The icons that were not there yet are fetched while the categories are hovered: wait until every chunk has
      // arrived and every icon has replaced its placeholder, which is when the modal would flash if it was going to.
      await expect
        .poll(async () => ({
          scriptsInFlight,
          placeholders: await modal.locator(ICON_FETCH_PLACEHOLDER).count(),
        }))
        .toStrictEqual({ scriptsInFlight: 0, placeholders: 0 });

      expect(
        await page.evaluate(() => (window as unknown as FlashWindow).__menuFlashes)
      ).toStrictEqual([]);
      await expect(modal).toBeVisible();
    });
  }
);
