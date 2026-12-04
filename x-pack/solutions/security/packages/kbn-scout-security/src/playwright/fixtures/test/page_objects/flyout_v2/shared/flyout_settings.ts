/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage, Locator } from '@kbn/scout';
import { euiSelectors } from '@kbn/scout';

/**
 * Page object for the settings menu in the header of every root flyout_v2 flyout: overlay vs push,
 * and "Reset size" once a width is saved. Specs open one flyout at a time, so the locators are
 * page-wide.
 */
export class FlyoutSettings {
  public readonly button: Locator;
  public readonly pushOption: Locator;
  public readonly overlayOption: Locator;
  /** Enabled only while a custom width is saved. */
  public readonly resetSizeButton: Locator;

  constructor(private readonly page: ScoutPage) {
    this.button = page.testSubj.locator('securitySolutionFlyoutHeaderSettingsButton');
    this.pushOption = page.testSubj.locator('securitySolutionFlyoutHeaderFlyoutTypePushOption');
    this.overlayOption = page.testSubj.locator(
      'securitySolutionFlyoutHeaderFlyoutTypeOverlayOption'
    );
    this.resetSizeButton = page.testSubj.locator(
      'securitySolutionFlyoutHeaderFlyoutSizeResetButton'
    );
  }

  /** The page padding EUI applies for a pushed flyout; empty in overlay mode. */
  async pushOffset(): Promise<string> {
    return this.page.evaluate(
      () =>
        document.querySelector<HTMLElement>('[style*="padding-inline-end"]')?.style
          .paddingInlineEnd ?? ''
    );
  }

  /** The rendered width, in pixels, of the flyout that contains `content`. */
  async flyoutWidth(content: Locator): Promise<number | undefined> {
    const box = await this.page
      .locator(euiSelectors.flyout.ROOT_SELECTOR, { has: content })
      .boundingBox();
    return box?.width;
  }

  /** The raw localStorage value of `key`, or null. */
  async storedValue(key: string): Promise<string | null> {
    return this.page.evaluate((k) => window.localStorage.getItem(k), key);
  }
}
