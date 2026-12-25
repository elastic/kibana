/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CustomQueryRule, KbnClient, SavedQueryRule } from '@kbn/scout-security';
import { CUSTOM_QUERY_RULE, spaceTest, tags } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import {
  MISSING_SAVED_QUERY_ID,
  createSavedQuery,
  deleteSavedQueries,
  getSavedQueryRuleFixture,
} from '../fixtures/saved_query';

const SAVED_QUERY_TITLE = 'custom saved query';
const SAVED_QUERY_QUERY = 'process.name: test';
const CUSTOM_QUERY = 'random test query';
const FAILED_TO_LOAD_ERROR = 'Failed to load the saved query';

spaceTest.describe(
  'Saved query rules, rule edit',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    const savedQueryIds: string[] = [];

    spaceTest.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsPlatformEngineer();
    });

    spaceTest.afterEach(async ({ apiServices, kbnClient, scoutSpace }) => {
      const createdSavedQueryIds = savedQueryIds.splice(0);
      await apiServices.detectionRule.deleteAll();
      await deleteSavedQueries({ kbnClient, spaceId: scoutSpace.id, ids: createdSavedQueryIds });
    });

    const createSavedQueryInSpace = async (
      kbnClient: KbnClient,
      spaceId: string
    ): Promise<string> => {
      const id = await createSavedQuery({
        kbnClient,
        spaceId,
        title: SAVED_QUERY_TITLE,
        query: SAVED_QUERY_QUERY,
      });
      savedQueryIds.push(id);
      return id;
    };

    spaceTest(
      'changes a query rule into a saved query rule',
      async ({ apiServices, kbnClient, pageObjects, scoutSpace }) => {
        const { ruleEditPage, ruleDetailsPage } = pageObjects;
        const savedQueryId = await createSavedQueryInSpace(kbnClient, scoutSpace.id);
        const { id } = await apiServices.detectionRule.createCustomQueryRule({
          ...CUSTOM_QUERY_RULE,
          enabled: false,
        });

        await ruleEditPage.navigate(id);
        await ruleEditPage.kqlQueryBar.loadSavedQuery(SAVED_QUERY_TITLE);
        await ruleEditPage.kqlQueryBar.setLoadQueryDynamically(true);
        await expect(ruleEditPage.kqlQueryBar.input).toHaveValue(SAVED_QUERY_QUERY);
        await ruleEditPage.save();

        await expect(ruleEditPage.ruleDetailsAboutSection).toBeVisible();
        const { definitionSection } = ruleDetailsPage;
        await expect(ruleDetailsPage.detailValue(definitionSection, 'Saved query name')).toHaveText(
          SAVED_QUERY_TITLE
        );
        await expect(ruleDetailsPage.detailValue(definitionSection, 'Saved query')).toHaveText(
          SAVED_QUERY_QUERY
        );

        const rule = await apiServices.detectionRule.getById<SavedQueryRule>(id);
        expect(rule.type).toBe('saved_query');
        expect(rule.saved_id).toBe(savedQueryId);
      }
    );

    spaceTest(
      'changes a saved query rule into a query rule',
      async ({ apiServices, kbnClient, pageObjects, scoutSpace }) => {
        const { ruleEditPage, ruleDetailsPage } = pageObjects;
        const savedQueryId = await createSavedQueryInSpace(kbnClient, scoutSpace.id);
        const { id } = await apiServices.detectionRule.createSavedQueryRule(
          getSavedQueryRuleFixture({
            name: 'Saved query rule to detach',
            ruleId: 'saved-query-rule-detach',
            savedId: savedQueryId,
          })
        );

        await ruleEditPage.navigate(id);
        // The query comes from the saved query, so the input shows it and cannot be edited.
        await expect(ruleEditPage.kqlQueryBar.input).toHaveValue(SAVED_QUERY_QUERY);
        await expect(ruleEditPage.kqlQueryBar.input).toBeDisabled();

        await ruleEditPage.kqlQueryBar.setLoadQueryDynamically(false);
        await expect(ruleEditPage.kqlQueryBar.input).toBeEnabled();
        await ruleEditPage.kqlQueryBar.replaceQuery(CUSTOM_QUERY);
        await ruleEditPage.save();

        await expect(ruleEditPage.ruleDetailsAboutSection).toBeVisible();
        await expect(
          ruleDetailsPage.detailValue(ruleDetailsPage.definitionSection, 'Custom query')
        ).toHaveText(CUSTOM_QUERY);

        const rule = await apiServices.detectionRule.getById<CustomQueryRule>(id);
        expect(rule.type).toBe('query');
        expect(rule.query).toBe(CUSTOM_QUERY);
      }
    );

    spaceTest(
      'replaces a missing saved query with another saved query',
      async ({ apiServices, kbnClient, pageObjects, scoutSpace }) => {
        const { ruleEditPage, ruleDetailsPage } = pageObjects;
        const savedQueryId = await createSavedQueryInSpace(kbnClient, scoutSpace.id);
        const { id } = await apiServices.detectionRule.createSavedQueryRule(
          getSavedQueryRuleFixture({
            name: 'Saved query rule with a missing saved query',
            ruleId: 'saved-query-rule-missing',
            savedId: MISSING_SAVED_QUERY_ID,
          })
        );

        await ruleEditPage.navigate(id);
        await expect(ruleEditPage.toasts).toContainText(FAILED_TO_LOAD_ERROR);

        await ruleEditPage.kqlQueryBar.setLoadQueryDynamically(false);
        await ruleEditPage.kqlQueryBar.loadSavedQuery(SAVED_QUERY_TITLE);
        await ruleEditPage.kqlQueryBar.setLoadQueryDynamically(true);
        await expect(ruleEditPage.kqlQueryBar.input).toHaveValue(SAVED_QUERY_QUERY);
        await ruleEditPage.save();

        await expect(ruleEditPage.ruleDetailsAboutSection).toBeVisible();
        const { definitionSection } = ruleDetailsPage;
        await expect(ruleDetailsPage.detailValue(definitionSection, 'Saved query name')).toHaveText(
          SAVED_QUERY_TITLE
        );
        await expect(ruleDetailsPage.detailValue(definitionSection, 'Saved query')).toHaveText(
          SAVED_QUERY_QUERY
        );

        const rule = await apiServices.detectionRule.getById<SavedQueryRule>(id);
        expect(rule.type).toBe('saved_query');
        expect(rule.saved_id).toBe(savedQueryId);
      }
    );

    spaceTest(
      'changes a rule with a missing saved query into a query rule by adding a custom query',
      async ({ apiServices, pageObjects }) => {
        const { ruleEditPage, ruleDetailsPage } = pageObjects;
        const { id } = await apiServices.detectionRule.createSavedQueryRule(
          getSavedQueryRuleFixture({
            name: 'Saved query rule with a missing saved query and a custom query',
            ruleId: 'saved-query-rule-custom-query',
            savedId: MISSING_SAVED_QUERY_ID,
          })
        );

        await ruleEditPage.navigate(id);
        await expect(ruleEditPage.toasts).toContainText(FAILED_TO_LOAD_ERROR);

        await ruleEditPage.kqlQueryBar.setLoadQueryDynamically(false);
        await ruleEditPage.kqlQueryBar.appendToQuery(CUSTOM_QUERY);
        // The rule no longer points at a saved query, so the option to load one is gone.
        await expect(ruleEditPage.kqlQueryBar.loadQueryDynamicallyField).toBeHidden();
        await ruleEditPage.save();

        await expect(ruleEditPage.ruleDetailsAboutSection).toBeVisible();
        await expect(
          ruleDetailsPage.detailValue(ruleDetailsPage.definitionSection, 'Custom query')
        ).toHaveText(CUSTOM_QUERY);

        const rule = await apiServices.detectionRule.getById<CustomQueryRule>(id);
        expect(rule.type).toBe('query');
        expect(rule.query).toBe(CUSTOM_QUERY);
      }
    );

    spaceTest(
      'saves a rule with a missing saved query and keeps it a saved query rule',
      async ({ apiServices, pageObjects }) => {
        const { ruleEditPage, ruleDetailsPage } = pageObjects;
        const { id } = await apiServices.detectionRule.createSavedQueryRule(
          getSavedQueryRuleFixture({
            name: 'Saved query rule that stays unchanged',
            ruleId: 'saved-query-rule-unchanged',
            savedId: MISSING_SAVED_QUERY_ID,
          })
        );

        await ruleEditPage.navigate(id);
        await expect(ruleEditPage.toasts).toContainText(FAILED_TO_LOAD_ERROR);
        await expect(ruleEditPage.kqlQueryBar.loadQueryDynamicallyCheckbox).toBeAttached();
        await ruleEditPage.save();

        await expect(ruleEditPage.ruleDetailsAboutSection).toBeVisible();
        const { definitionSection } = ruleDetailsPage;
        await expect(
          definitionSection.getByRole('term').filter({ hasText: 'Saved query' })
        ).toHaveCount(0);

        const rule = await apiServices.detectionRule.getById<SavedQueryRule>(id);
        expect(rule.type).toBe('saved_query');
        expect(rule.saved_id).toBe(MISSING_SAVED_QUERY_ID);
      }
    );
  }
);
