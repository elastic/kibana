/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CUSTOM_QUERY_RULE, spaceTest, tags } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';

interface RuleSchedule {
  interval?: string;
  from: string;
  to?: string;
}

const pickSchedule = ({ interval, from, to }: RuleSchedule): RuleSchedule => ({
  interval,
  from,
  to,
});

const DELAYED_SCHEDULE: Required<RuleSchedule> = {
  interval: '5m',
  from: 'now-15m',
  to: 'now-1m',
};

const getRule = (name: string, schedule: Required<RuleSchedule>) => ({
  ...CUSTOM_QUERY_RULE,
  enabled: false,
  name,
  rule_id: name.toLowerCase().replace(/\s+/g, '-'),
  ...schedule,
});

// The rule edit form describes the schedule as an interval and an additional look-back time, which
// requires the rule to search up to `now`. A rule created through the API can search up to an
// earlier time, for example `now-1m`. The form then shows `from` and `to`. Saving must keep them.
spaceTest.describe(
  'Rule edit - schedule',
  {
    tag: [...tags.stateful.classic, ...tags.serverless.security.complete],
  },
  () => {
    spaceTest.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsPlatformEngineer();
    });

    spaceTest.afterEach(async ({ apiServices }) => {
      await apiServices.detectionRule.deleteAll();
    });

    spaceTest(
      'shows "from" and "to" of a rule with a "to" other than "now" and keeps them when it is saved without changes',
      async ({ apiServices, pageObjects }) => {
        const { ruleEditPage, ruleCreateWizard, ruleDetailsPage } = pageObjects;
        const { id } = await apiServices.detectionRule.createCustomQueryRule(
          getRule('Delayed rule saved without changes', DELAYED_SCHEDULE)
        );

        await ruleEditPage.navigate(id);
        await ruleEditPage.openScheduleTab();

        await expect(ruleEditPage.scheduleFromDateMath).toHaveValue(DELAYED_SCHEDULE.from);
        await expect(ruleEditPage.scheduleToDateMath).toHaveValue(DELAYED_SCHEDULE.to);
        await expect(ruleCreateWizard.scheduleLookbackAmount).toBeHidden();

        await ruleEditPage.save();

        await expect(ruleEditPage.ruleDetailsAboutSection).toBeVisible();
        await expect(
          ruleDetailsPage.detailValue(ruleDetailsPage.scheduleSection, 'Analyzed time range')
        ).toHaveText('From now-15m to now-1m');
        expect(pickSchedule(await apiServices.detectionRule.getById(id))).toStrictEqual(
          DELAYED_SCHEDULE
        );
      }
    );

    spaceTest(
      'saves the "from" and "to" edited by the user for a rule with a "to" other than "now"',
      async ({ apiServices, pageObjects }) => {
        const { ruleEditPage } = pageObjects;
        const { id } = await apiServices.detectionRule.createCustomQueryRule(
          getRule('Delayed rule with edited range', DELAYED_SCHEDULE)
        );

        await ruleEditPage.navigate(id);
        await ruleEditPage.openScheduleTab();
        await ruleEditPage.scheduleFromDateMath.fill('now-20m');
        await ruleEditPage.scheduleToDateMath.fill('now-2m');
        await ruleEditPage.save();

        await expect(ruleEditPage.ruleDetailsAboutSection).toBeVisible();
        expect(pickSchedule(await apiServices.detectionRule.getById(id))).toStrictEqual({
          interval: '5m',
          from: 'now-20m',
          to: 'now-2m',
        });
      }
    );

    spaceTest(
      'keeps "from" and "to" of a rule with a "to" other than "now" when only the interval changes',
      async ({ apiServices, pageObjects }) => {
        const { ruleEditPage, ruleCreateWizard } = pageObjects;
        const { id } = await apiServices.detectionRule.createCustomQueryRule(
          getRule('Delayed rule with edited interval', DELAYED_SCHEDULE)
        );

        await ruleEditPage.navigate(id);
        await ruleEditPage.openScheduleTab();
        await ruleCreateWizard.scheduleIntervalAmount.fill('10');
        await ruleEditPage.save();

        await expect(ruleEditPage.ruleDetailsAboutSection).toBeVisible();
        expect(pickSchedule(await apiServices.detectionRule.getById(id))).toStrictEqual({
          ...DELAYED_SCHEDULE,
          interval: '10m',
        });
      }
    );

    spaceTest(
      'keeps "from" and "to" of a rule with a "to" other than "now" when another tab is edited',
      async ({ apiServices, pageObjects }) => {
        const { ruleEditPage, ruleCreateWizard } = pageObjects;
        const { id } = await apiServices.detectionRule.createCustomQueryRule(
          getRule('Delayed rule with edited name', DELAYED_SCHEDULE)
        );
        const editedName = 'Delayed rule with edited name (renamed)';

        await ruleCreateWizard.gotoEditAbout(id);
        await ruleCreateWizard.aboutRuleName.fill(editedName);
        await ruleEditPage.save();

        await expect(ruleEditPage.ruleDetailsAboutSection).toBeVisible();
        const rule = await apiServices.detectionRule.getById(id);
        expect(rule.name).toBe(editedName);
        expect(pickSchedule(rule)).toStrictEqual(DELAYED_SCHEDULE);
      }
    );

    spaceTest(
      'does not save a "to" that is not a date math expression for a rule with a "to" other than "now"',
      async ({ apiServices, pageObjects }) => {
        const { ruleEditPage } = pageObjects;
        const { id } = await apiServices.detectionRule.createCustomQueryRule(
          getRule('Delayed rule with invalid range', DELAYED_SCHEDULE)
        );

        await ruleEditPage.navigate(id);
        await ruleEditPage.openScheduleTab();
        await ruleEditPage.scheduleToDateMath.fill('random');
        await ruleEditPage.save();

        await expect(ruleEditPage.scheduleStep).toContainText('Date math is invalid');
        expect(pickSchedule(await apiServices.detectionRule.getById(id))).toStrictEqual(
          DELAYED_SCHEDULE
        );
      }
    );

    spaceTest(
      'keeps "from" and "to" of a rule with a negative look-back when it is saved without changes',
      async ({ apiServices, pageObjects }) => {
        const { ruleEditPage } = pageObjects;
        const schedule = { interval: '5m', from: 'now-3m', to: 'now' };
        const { id } = await apiServices.detectionRule.createCustomQueryRule(
          getRule('Rule with negative look-back', schedule)
        );

        await ruleEditPage.navigate(id);
        await ruleEditPage.openScheduleTab();

        await expect(ruleEditPage.scheduleFromDateMath).toHaveValue(schedule.from);
        await expect(ruleEditPage.scheduleToDateMath).toHaveValue(schedule.to);

        await ruleEditPage.save();

        await expect(ruleEditPage.ruleDetailsAboutSection).toBeVisible();
        expect(pickSchedule(await apiServices.detectionRule.getById(id))).toStrictEqual(schedule);
      }
    );

    spaceTest(
      'shows the additional look-back time of a rule that searches up to "now" and saves a new one',
      async ({ apiServices, pageObjects }) => {
        const { ruleEditPage, ruleCreateWizard } = pageObjects;
        const { id } = await apiServices.detectionRule.createCustomQueryRule(
          getRule('Rule with look-back', { interval: '5m', from: 'now-15m', to: 'now' })
        );

        await ruleEditPage.navigate(id);
        await ruleEditPage.openScheduleTab();

        await expect(ruleCreateWizard.scheduleLookbackAmount).toHaveValue('10');
        await expect(ruleEditPage.scheduleFromDateMath).toBeHidden();
        await expect(ruleEditPage.scheduleToDateMath).toBeHidden();

        await ruleCreateWizard.scheduleLookbackAmount.fill('20');
        await ruleEditPage.save();

        await expect(ruleEditPage.ruleDetailsAboutSection).toBeVisible();
        expect(pickSchedule(await apiServices.detectionRule.getById(id))).toStrictEqual({
          interval: '5m',
          from: 'now-25m',
          to: 'now',
        });
      }
    );
  }
);
