/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Tests the rule creation MITRE ATT&CK for ICS framework picker against the managed MITRE source.
// Synthetic ICS entities (version 9999.0, above the bundled ICS release) are seeded by
// global.setup.ts so the managed API returns only the fixture set, making assertions
// independent of real MITRE artifact version bumps.

import { spaceTest, tags, CUSTOM_QUERY_RULE } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { THREAT_FRAMEWORK_NAME } from '@kbn/security-mitre-attack-common';
import {
  SEEDED_ICS_SUBTECHNIQUE,
  SEEDED_ICS_TACTIC,
  SEEDED_ICS_TECHNIQUE,
  SEEDED_TACTIC_ALPHA,
  SEEDED_TECHNIQUE_ONE,
} from '../fixtures/mitre_fixtures';

const ICS_RULE_NAME = 'Managed MITRE ICS picker test rule';
const ICS_EDIT_RULE_NAME = 'Managed MITRE ICS edit test rule';
const ICS_EDIT_RENAMED_RULE_NAME = 'Managed MITRE ICS edit test rule renamed';
const RULE_DESCRIPTION = 'Verifies the managed MITRE API populates the tactic/technique picker.';
const DEFINE_QUERY = 'host.name: *';

spaceTest.describe(
  'Rule creation MITRE picker — MITRE ATT&CK for ICS framework',
  { tag: tags.stateful.classic },
  () => {
    spaceTest.beforeEach(async ({ apiServices, browserAuth }) => {
      await apiServices.detectionRule.deleteAll();
      await browserAuth.loginAsPlatformEngineer();
    });

    spaceTest.afterAll(async ({ apiServices }) => {
      await apiServices.detectionRule.deleteAll();
    });

    spaceTest(
      'persists MITRE ATT&CK and MITRE ATT&CK for ICS mappings together after rule save',
      async ({ page, apiServices, pageObjects: { ruleCreateWizard } }) => {
        await ruleCreateWizard.completeUntilActionsStep({
          name: ICS_RULE_NAME,
          description: RULE_DESCRIPTION,
          query: DEFINE_QUERY,
          onAboutStep: async () => {
            await spaceTest.step(
              'Advanced settings: expand to reach the MITRE picker',
              async () => {
                await ruleCreateWizard.expandAdvancedSettings();
                await ruleCreateWizard.waitForMitreLoaded();
              }
            );

            await spaceTest.step('Select an enterprise tactic and technique', async () => {
              await ruleCreateWizard.selectMitreTacticByIdInSection(
                'enterprise',
                SEEDED_TACTIC_ALPHA.id
              );
              await ruleCreateWizard.addAndSelectMitreTechniqueByIdInSection(
                'enterprise',
                SEEDED_TECHNIQUE_ONE.id
              );
            });

            await spaceTest.step('Add the ICS framework', async () => {
              await ruleCreateWizard.addMitreFramework('ics');
              await expect(ruleCreateWizard.mitreFrameworkSection('ics')).toBeVisible();
              await expect(ruleCreateWizard.mitreFrameworkSection('enterprise')).toBeVisible();
            });

            await spaceTest.step('a11y check: MITRE picker with both frameworks', async () => {
              const { violations } = await page.checkA11y({
                include: [
                  '[data-test-subj="mitreFrameworkSection-enterprise"]',
                  '[data-test-subj="mitreFrameworkSection-ics"]',
                ],
              });
              expect(violations).toHaveLength(0);
            });

            await spaceTest.step('Select the seeded ICS tactic', async () => {
              await ruleCreateWizard.selectMitreTacticByIdInSection('ics', SEEDED_ICS_TACTIC.id);
            });

            await spaceTest.step('Add and select the seeded ICS technique', async () => {
              await ruleCreateWizard.addAndSelectMitreTechniqueByIdInSection(
                'ics',
                SEEDED_ICS_TECHNIQUE.id
              );
            });

            await spaceTest.step('Add and select the seeded ICS subtechnique', async () => {
              await ruleCreateWizard.addAndSelectMitreSubtechniqueByIdInSection(
                'ics',
                SEEDED_ICS_SUBTECHNIQUE.id
              );
            });
          },
        });

        await spaceTest.step('Create rule without enabling', async () => {
          await ruleCreateWizard.createWithoutEnablingRule();
        });

        await spaceTest.step('Assert the saved rule contains both frameworks', async () => {
          await expect(ruleCreateWizard.ruleDetailsTitle).toContainText(ICS_RULE_NAME);
          const enterpriseGroup = ruleCreateWizard.savedThreatFrameworkGroup('enterprise');
          await expect(enterpriseGroup).toBeVisible();
          await expect(
            enterpriseGroup.locator('[data-test-subj="threatTacticLink"]')
          ).toContainText(SEEDED_TACTIC_ALPHA.name);
          const icsGroup = ruleCreateWizard.savedThreatFrameworkGroup('ics');
          await expect(icsGroup).toBeVisible();
          await expect(icsGroup.locator('[data-test-subj="threatTacticLink"]')).toContainText(
            SEEDED_ICS_TACTIC.name
          );
          await expect(icsGroup.locator('[data-test-subj="threatTechniqueLink"]')).toContainText(
            SEEDED_ICS_TECHNIQUE.name
          );
          await expect(icsGroup.locator('[data-test-subj="threatSubtechniqueLink"]')).toContainText(
            SEEDED_ICS_SUBTECHNIQUE.name
          );

          // The details URL is `/rules/id/<ruleId>/<tab>`. Both the enterprise and
          // ICS mappings persist as separate threat entries.
          const ruleId = new URL(page.url()).pathname.match(/\/rules\/id\/([^/]+)/)?.[1] ?? '';
          const rule = await apiServices.detectionRule.getById(ruleId);
          const threats = rule.threat ?? [];
          const enterpriseThreat = threats.find(({ framework }) => framework === 'MITRE ATT&CK');
          const icsThreat = threats.find(
            ({ framework }) => framework === THREAT_FRAMEWORK_NAME.ics
          );
          expect(threats).toHaveLength(2);
          expect(enterpriseThreat?.tactic.id).toBe(SEEDED_TACTIC_ALPHA.id);
          if (!icsThreat) throw new Error('Expected a MITRE ATT&CK ICS threat entry');
          expect(icsThreat.tactic.id).toBe(SEEDED_ICS_TACTIC.id);
          expect(icsThreat.technique?.[0].id).toBe(SEEDED_ICS_TECHNIQUE.id);
          expect(icsThreat.technique?.[0].subtechnique?.[0].id).toBe(SEEDED_ICS_SUBTECHNIQUE.id);
        });
      }
    );

    spaceTest(
      'preserves the MITRE ATT&CK ICS framework when a rule is edited without touching its threat mappings',
      async ({ apiServices, pageObjects: { ruleCreateWizard } }) => {
        const { id: ruleId } = await apiServices.detectionRule.createCustomQueryRule({
          ...CUSTOM_QUERY_RULE,
          rule_id: 'managed-mitre-ics-edit-rule',
          name: ICS_EDIT_RULE_NAME,
          description: RULE_DESCRIPTION,
          enabled: false,
          threat: [
            {
              framework: THREAT_FRAMEWORK_NAME.ics,
              tactic: {
                id: SEEDED_ICS_TACTIC.id,
                name: SEEDED_ICS_TACTIC.name,
                reference: SEEDED_ICS_TACTIC.reference,
              },
              technique: [],
            },
          ],
        });

        await spaceTest.step('Edit the rule name and save', async () => {
          await ruleCreateWizard.gotoEditAbout(ruleId);
          await ruleCreateWizard.renameAndSaveEditedRule(ICS_EDIT_RENAMED_RULE_NAME);
        });

        await spaceTest.step('Assert the ICS framework is preserved', async () => {
          await expect(ruleCreateWizard.ruleDetailsTitle).toContainText(ICS_EDIT_RENAMED_RULE_NAME);
          await expect(ruleCreateWizard.savedThreatFrameworkGroup('ics')).toBeVisible();
          const rule = await apiServices.detectionRule.getById(ruleId);
          expect(rule.threat?.[0].framework).toBe(THREAT_FRAMEWORK_NAME.ics);
          expect(rule.threat?.[0].tactic.id).toBe(SEEDED_ICS_TACTIC.id);
        });
      }
    );
  }
);
