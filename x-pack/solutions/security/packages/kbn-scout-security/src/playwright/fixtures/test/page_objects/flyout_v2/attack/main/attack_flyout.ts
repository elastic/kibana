/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage, Locator } from '@kbn/scout';

/**
 * Page object for the flyout_v2 attack flyout (an attack discovery document) and the tools it
 * opens. The flyout opens from the attacks table, a case attachment, the attack redirect URL or a
 * `flyoutV2` / legacy `flyout` URL param.
 */
export class AttackFlyout {
  /** Attack title text. FlyoutTitle suffixes the header title test subject with "Text". */
  public readonly title: Locator;
  /** Body of the correlations tool (alerts related to the attack). */
  public readonly correlationsTool: Locator;
  /** Body of the entities tool (hosts and users of the related alerts). */
  public readonly entitiesTool: Locator;

  constructor(page: ScoutPage) {
    this.title = page.testSubj.locator('attack-flyout-v2-header-titleText');
    this.correlationsTool = page.testSubj.locator('attack-flyout-v2-correlations-tool');
    this.entitiesTool = page.testSubj.locator('attack-flyout-v2-entities-tool');
  }
}
