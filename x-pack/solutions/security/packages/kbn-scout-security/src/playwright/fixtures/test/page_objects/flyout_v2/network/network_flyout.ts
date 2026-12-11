/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage, Locator } from '@kbn/scout';
import { euiSelectors } from '@kbn/scout';

/**
 * Page object for the flyout_v2 network flyout, opened via `services.overlays.openSystemFlyout`
 * from an IP value (e.g. the alerts table source.ip cell or a document flyout IP field).
 */
export class NetworkFlyout {
  /** Header title text, showing the IP the flyout was opened for. */
  public readonly title: Locator;
  /** Link around the title to the IP details page. */
  public readonly titleLink: Locator;
  /** The whole network flyout (header and IP overview). */
  public readonly root: Locator;
  /** EUI "Back" button, shown when the network flyout replaced another flyout of its group. */
  public readonly backButton: Locator;

  constructor(page: ScoutPage) {
    this.title = page.testSubj.locator('network-details-flyout-headerText');
    this.root = page.locator(euiSelectors.flyout.ROOT_SELECTOR, { has: this.title });
    this.backButton = this.root.locator(page.testSubj.locator('euiFlyoutMenuBackButton'));
    this.titleLink = this.root.locator('a', { has: this.title });
  }

  /** Link in the overview's "Host name" row that opens the host flyout as a child. */
  hostNameLink(hostName: string): Locator {
    return this.root
      .getByTestId('securitySolutionFlyoutLink')
      .filter({ hasText: new RegExp(`^${hostName}$`) });
  }

  /** Wait for the network flyout to be visible and its title rendered. */
  async waitForNetworkFlyout() {
    await this.title.waitFor({ state: 'visible', timeout: 15_000 });
  }
}
