/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Locator, ScoutPage } from '@kbn/scout-oblt';
import { EXTENDED_TIMEOUT } from '../constants';

/** A point of the latency map's plot, as fractions of its width and height. */
interface MapPoint {
  x: number;
  y: number;
}

export class ServiceFlyoutPage {
  public readonly flyout: Locator;
  public readonly content: Locator;
  public readonly title: Locator;
  public readonly actions: Locator;
  public readonly transactionsSection: Locator;
  public readonly transactionSparklines: Locator;
  public readonly apmCharts: Locator;
  public readonly latencyMapToggle: Locator;
  public readonly keyMetricsToggle: Locator;
  public readonly latencyMap: Locator;
  public readonly latencyMapLayer: Locator;
  public readonly latencyMapSelectionBar: Locator;
  public readonly latencyMapClearSelection: Locator;

  constructor(private readonly page: ScoutPage) {
    this.flyout = page.testSubj.locator('serviceFlyout');
    this.content = page.testSubj.locator('serviceFlyoutOverview');
    this.title = page.testSubj.locator('serviceFlyoutTitleLink');
    this.actions = page.testSubj.locator('serviceFlyoutActionsButton');
    this.transactionsSection = page.testSubj.locator('serviceFlyoutSection-transactions-loaded');
    this.transactionSparklines = this.transactionsSection.locator(
      '[data-test-subj="transactionSparklineChart"]'
    );
    this.apmCharts = page.testSubj.locator('serviceFlyoutApmCharts');
    // Scoped to the flyout: a host page, such as Discover, may show a map of its own.
    this.latencyMapToggle = this.flyout.locator('[data-test-subj="latencyMapLatencyMapToggle"]');
    this.keyMetricsToggle = this.flyout.locator('[data-test-subj="latencyMapKeyMetricsToggle"]');
    this.latencyMap = this.flyout.locator('[data-test-subj="serviceFlyoutLatencyMap"]');
    this.latencyMapLayer = this.latencyMap.locator('[data-test-subj="traceLatencyMapLayer"]');
    this.latencyMapSelectionBar = this.latencyMap.locator(
      '[data-test-subj="traceLatencyMapSelectionBar"]'
    );
    this.latencyMapClearSelection = this.latencyMap.locator(
      '[data-test-subj="traceLatencyMapClearSelection"]'
    );
  }

  getTransactionName(name: string): Locator {
    return this.transactionsSection.getByText(name, { exact: true });
  }

  getChartLocator(id: string): Locator {
    return this.page.testSubj.locator(`serviceFlyoutLensChart-${id}`);
  }

  async getTitle(): Promise<string | null> {
    return this.title.textContent();
  }

  async waitForHidden(options?: { timeout?: number }) {
    await this.flyout.waitFor({
      state: 'hidden',
      timeout: options?.timeout ?? EXTENDED_TIMEOUT,
    });
  }

  async close() {
    await this.page.testSubj.click('euiFlyoutCloseButton');
    await this.waitForHidden();
  }

  async clickFooterAction(action: string) {
    await this.actions.click();
    await this.page.testSubj.click(`serviceFlyoutActionsMenuItem-${action}`);
  }

  /** Waits until the flyout's map has drawn its cells and takes pointer input. */
  async waitForLatencyMapReady() {
    await this.latencyMapLayer.waitFor({ state: 'visible', timeout: EXTENDED_TIMEOUT });
    await this.latencyMap
      .locator('[data-test-subj="traceLatencyMapLoading"]')
      .waitFor({ state: 'hidden' });
  }

  /** Draws a selection on the flyout's map by dragging from one point of its plot to another. */
  async dragLatencyMapSelection(from: MapPoint, to: MapPoint) {
    const box = await this.latencyMapLayer.boundingBox();
    if (!box) throw new Error('The latency map layer is not visible');
    const at = ({ x, y }: MapPoint) => ({ x: box.x + box.width * x, y: box.y + box.height * y });
    const start = at(from);
    const end = at(to);
    await this.page.mouse.move(start.x, start.y);
    await this.page.mouse.down();
    // In steps, so the map sees the drag grow rather than one jump.
    await this.page.mouse.move(end.x, end.y, { steps: 10 });
    await this.page.mouse.up();
  }
}
