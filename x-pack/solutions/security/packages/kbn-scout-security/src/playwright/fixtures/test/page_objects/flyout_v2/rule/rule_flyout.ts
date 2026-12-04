/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage, Locator } from '@kbn/scout';
import { euiSelectors } from '@kbn/scout';

/**
 * Page object for the flyout_v2 rule flyout, opened via `services.overlays.openSystemFlyout`
 * either from the alerts table "Rule" column or the document flyout's "Show rule summary" button.
 */
export class RuleFlyout {
  /**
   * Rule name title text. The header renders the title via FlyoutTitle, which suffixes the test
   * subject with "Text" (the bare RuleDetailsTitle id is only used in the non-link branch).
   */
  public readonly title: Locator;
  /** Link around the title to the rule details page; absent without rules read. */
  public readonly titleLink: Locator;
  /** The whole rule flyout. */
  public readonly root: Locator;
  /** EUI "Back" button, shown when the rule flyout replaced another flyout of its group. */
  public readonly backButton: Locator;
  /** "Deleted rule" badge, shown when the flyout is built from the alerts of a deleted rule. */
  public readonly deletedRuleBadge: Locator;
  /** Shown when neither the rule nor any of its alerts exists. */
  public readonly notFound: Locator;
  /** Section headers toggle their section; Definition and Schedule start collapsed. */
  public readonly aboutSectionContent: Locator;
  public readonly definitionSectionHeader: Locator;
  public readonly definitionSectionContent: Locator;
  public readonly scheduleSectionHeader: Locator;
  public readonly scheduleSectionContent: Locator;

  constructor(page: ScoutPage) {
    this.title = page.testSubj.locator('securitySolutionFlyoutRuleDetailsTitleText');
    this.titleLink = page.testSubj.locator('securitySolutionFlyoutRuleDetailsTitleLink');
    this.root = page.locator(euiSelectors.flyout.ROOT_SELECTOR, {
      has: page.testSubj.locator('securitySolutionFlyoutRuleDetailsCreatedBy'),
    });
    this.backButton = this.root.locator(page.testSubj.locator('euiFlyoutMenuBackButton'));
    this.deletedRuleBadge = page.testSubj.locator('securitySolutionFlyoutRuleDetailsSuppressed');
    this.notFound = page.testSubj.locator('securitySolutionFlyoutRuleDetailsNotFound');
    this.aboutSectionContent = page.testSubj.locator(
      'securitySolutionFlyoutRuleDetailsAboutSectionContent'
    );
    this.definitionSectionHeader = page.testSubj.locator(
      'securitySolutionFlyoutRuleDetailsDefinitionSectionHeader'
    );
    this.definitionSectionContent = page.testSubj.locator(
      'securitySolutionFlyoutRuleDetailsDefinitionSectionContent'
    );
    this.scheduleSectionHeader = page.testSubj.locator(
      'securitySolutionFlyoutRuleDetailsScheduleSectionHeader'
    );
    this.scheduleSectionContent = page.testSubj.locator(
      'securitySolutionFlyoutRuleDetailsScheduleSectionContent'
    );
  }

  /** Wait for the rule flyout to be visible and its title rendered. */
  async waitForRuleFlyout() {
    await this.title.waitFor({ state: 'visible', timeout: 15_000 });
  }
}
