/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import { spaceTest } from '../fixtures';

spaceTest.describe(
  'Console Kibana API (kbn:) autocomplete',
  { tag: tags.deploymentAgnostic },
  () => {
    spaceTest.beforeEach(async ({ browserAuth, pageObjects }) => {
      await browserAuth.loginAsAdmin();
      await pageObjects.console.goto();
      await pageObjects.console.skipTourIfExists();
      await pageObjects.console.clearEditorText();
      await pageObjects.console.waitForAutocompleteEntitiesLoaded();
    });

    spaceTest('suggests the kbn: prefix at the start of a URL', async ({ pageObjects }) => {
      await pageObjects.console.typeText('GET ');

      await expect(pageObjects.console.suggestWidget).toBeVisible();
      await expect.poll(() => pageObjects.console.getAutocompleteSuggestions()).toContain('kbn:');
    });

    spaceTest(
      'suggests Kibana API routes and isolates them from ES routes',
      async ({ pageObjects }) => {
        await pageObjects.console.typeText('GET kbn:/api/spaces/');

        await expect(pageObjects.console.suggestWidget).toBeVisible();
        const kibanaSuggestions = await pageObjects.console.getAutocompleteSuggestions();
        expect(kibanaSuggestions).toContain('space');
        expect(kibanaSuggestions).not.toContain('_search');
      }
    );

    spaceTest(
      'suggests live cluster space IDs for /api/spaces/space/{id}',
      async ({ pageObjects }) => {
        await pageObjects.console.typeText('GET kbn:/api/spaces/space/');

        await expect(pageObjects.console.suggestWidget).toBeVisible();
        await expect
          .poll(() => pageObjects.console.getAutocompleteSuggestions())
          .toContain('default');
      }
    );

    spaceTest('suggests Kibana request body fields without ES globals', async ({ pageObjects }) => {
      await pageObjects.console.typeText('POST kbn:/api/spaces/space\n{\n"');

      await expect(pageObjects.console.suggestWidget).toBeVisible();
      const suggestions = await pageObjects.console.getAutocompleteSuggestions();
      expect(suggestions).toContain('id');
      expect(suggestions).toContain('name');
      expect(suggestions).not.toContain('query');
    });

    spaceTest(
      'does not suggest Elasticsearch default query parameters on kbn: routes',
      async ({ pageObjects }) => {
        await pageObjects.console.typeText('GET kbn:/api/spaces/space?');

        const suggestions = await pageObjects.console.getAutocompleteSuggestions();
        expect(suggestions).not.toContain('pretty');
        expect(suggestions).not.toContain('filter_path');
      }
    );
  }
);
