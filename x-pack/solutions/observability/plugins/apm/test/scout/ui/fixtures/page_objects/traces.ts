/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { euiSelectors } from '@kbn/scout-oblt';
import type { KibanaUrl, Locator, ScoutPage } from '@kbn/scout-oblt';
import { EXTENDED_TIMEOUT } from '../constants';

/** A point of the latency map, as fractions of its plot from the top left. */
interface MapPoint {
  x: number;
  y: number;
}

/** The Traces page: the trace groups table and, behind its feature flag, the latency map. */
export class TracesPage {
  readonly traceGroupsTable: Locator;
  readonly latencyMap: Locator;
  readonly latencyMapLayer: Locator;
  readonly latencyMapSelectionBar: Locator;
  readonly latencyMapClearSelection: Locator;
  readonly latencyMapFailedOnly: Locator;

  constructor(
    private readonly page: ScoutPage,
    private readonly kbnUrl: KibanaUrl
  ) {
    this.traceGroupsTable = this.page.locator(euiSelectors.basicTable.ROOT_SELECTOR);
    this.latencyMap = this.page.testSubj.locator('traceLatencyMap');
    this.latencyMapLayer = this.page.testSubj.locator('traceLatencyMapLayer');
    this.latencyMapSelectionBar = this.page.testSubj.locator('traceLatencyMapSelectionBar');
    this.latencyMapClearSelection = this.page.testSubj.locator('traceLatencyMapClearSelection');
    this.latencyMapFailedOnly = this.page.testSubj.locator('traceLatencyMapFailedOnly');
  }

  async goto({ rangeFrom, rangeTo, kuery }: { rangeFrom: string; rangeTo: string; kuery: string }) {
    await this.page.goto(
      `${this.kbnUrl.app('apm')}/traces?${new URLSearchParams({ rangeFrom, rangeTo, kuery })}`
    );
    await this.traceGroupsTable.waitFor({ state: 'visible', timeout: EXTENDED_TIMEOUT });
  }

  /** The row of a trace group, by the name of its transaction. */
  getTraceGroupRow(transactionName: string) {
    return this.traceGroupsTable.getByRole('row').filter({ hasText: transactionName });
  }

  /** Waits until the map has drawn its cells and takes pointer input. */
  async waitForLatencyMapReady() {
    await this.latencyMapLayer.waitFor({ state: 'visible', timeout: EXTENDED_TIMEOUT });
    await this.page.testSubj.locator('traceLatencyMapLoading').waitFor({ state: 'hidden' });
  }

  /** Draws a selection on the map by dragging from one point of its plot to another. */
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
