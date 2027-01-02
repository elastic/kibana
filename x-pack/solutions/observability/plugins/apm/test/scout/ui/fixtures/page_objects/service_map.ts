/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type EuiComboBoxObject,
  type KibanaUrl,
  type Locator,
  type ScoutPage,
} from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/ui';
import { waitForApmAppMenuReady } from '../page_helpers';
import { EXTENDED_TIMEOUT, PRODUCTION_ENVIRONMENT } from '../constants';

export class ServiceMapPage {
  public serviceMap: Locator;
  public serviceMapGraph: Locator;
  public serviceMapViewport: Locator;
  public mapControls: Locator;
  public zoomInBtn: Locator;
  public zoomOutBtn: Locator;
  public centerServiceMapBtn: Locator;
  public zoomInBtnControl: Locator;
  public zoomOutBtnControl: Locator;
  public fitViewBtn: Locator;
  public noServicesPlaceholder: Locator;
  public serviceMapPopover: Locator;
  public serviceMapPopoverContent: Locator;
  public serviceMapPopoverTitle: Locator;
  public serviceMapDependencyDetailsButton: Locator;
  public requestFlyout: Locator;
  public requestFlyoutTitle: Locator;
  public serviceGroupEdgeFlyout: Locator;
  public serviceGroupEdgeFlyoutTitle: Locator;
  public serviceMapOptionsPanel: Locator;
  public serviceMapHideControlsButton: Locator;
  public serviceMapShowControlsButton: Locator;
  public serviceMapFindInPageInput: Locator;
  /**
   * Native search `<input>` (`SERVICE_MAP_FIND_INPUT_ID`). Prefer this for fill/focus so React
   * `onFocus` runs and find highlights sync (`service_map_find_in_page` gates on `isFocused`).
   */
  public serviceMapFindInPageNativeInput: Locator;
  public serviceMapFindMatchSummary: Locator;
  public readonly serviceMapEmbeddable: Locator;
  public readonly serviceMapEditorSaveButton: Locator;
  public readonly serviceMapEditorServiceNameComboBox: EuiComboBoxObject;
  public readonly serviceMapEditorKueryInput: Locator;
  public readonly serviceMapViewFullMapButton: Locator;
  public readonly dashboardEmbeddablePanel: Locator;
  public readonly maximizedDashboardPanel: Locator;
  /** The Grouping control in the options panel, on a grouped map. */
  public readonly groupBySelect: Locator;
  /** The visible label of the Grouping control. */
  public readonly groupByLabel: Locator;
  /** The list of Grouping options, while it is open. */
  public readonly groupByList: Locator;
  /** The Grouping option that has the focus, while the list is open. */
  private readonly focusedGroupByOption: Locator;
  /** Closed service groups drawn on the map. */
  public readonly serviceGroupNodes: Locator;
  /** Services drawn on the map. */
  public readonly serviceNodes: Locator;

  private readonly serviceMapEditorServiceNameComboBoxLoading: Locator;
  private readonly serviceMapEditorEnvironmentComboBoxLoading: Locator;

  constructor(
    private readonly page: ScoutPage,
    private readonly kbnUrl: KibanaUrl
  ) {
    this.serviceMap = page.testSubj.locator('serviceMap');
    this.serviceMapGraph = page.testSubj.locator('serviceMapGraph');
    this.serviceMapViewport = this.serviceMapGraph.locator('.react-flow__viewport');
    this.mapControls = page.locator('[data-testid="rf__controls"]');
    this.zoomInBtn = this.mapControls.getByRole('button', { name: 'Zoom In' });
    this.zoomOutBtn = this.mapControls.getByRole('button', { name: 'Zoom Out' });
    this.centerServiceMapBtn = this.mapControls.getByRole('button', { name: 'Fit View' });
    this.zoomInBtnControl = this.zoomInBtn;
    this.zoomOutBtnControl = this.zoomOutBtn;
    this.fitViewBtn = this.centerServiceMapBtn;
    this.noServicesPlaceholder = page.getByRole('heading', { name: 'No services available' });
    this.serviceMapPopover = page.testSubj.locator('serviceMapPopover');
    this.serviceMapPopoverContent = page.testSubj.locator('serviceMapPopoverContent');
    this.serviceMapPopoverTitle = page.testSubj.locator('serviceMapPopoverTitle');
    this.serviceMapDependencyDetailsButton = page.testSubj.locator(
      'apmDependencyContentsDependencyDetailsButton'
    );
    this.requestFlyout = page.testSubj.locator('requestFlyout');
    this.requestFlyoutTitle = page.testSubj.locator('requestFlyoutHeader');
    this.serviceGroupEdgeFlyout = page.testSubj.locator('serviceGroupEdgeFlyout');
    this.serviceGroupEdgeFlyoutTitle = page.testSubj.locator('serviceGroupEdgeFlyoutHeader');
    this.serviceMapOptionsPanel = page.testSubj.locator('serviceMapOptionsPanel');
    this.serviceMapHideControlsButton = page.testSubj.locator('serviceMapHideControlsButton');
    this.serviceMapShowControlsButton = page.testSubj.locator('serviceMapShowControlsButton');
    this.serviceMapFindInPageInput = page.testSubj.locator('serviceMapControlsSearch');
    this.serviceMapFindInPageNativeInput = page.locator('#serviceMapFindInPageInput');
    this.serviceMapFindMatchSummary = page.testSubj.locator('serviceMapFindMatchSummary');
    this.serviceMapEmbeddable = page.testSubj.locator('apmServiceMapEmbeddable');
    this.serviceMapEditorSaveButton = page.testSubj.locator('apmServiceMapEditorSaveButton');
    this.serviceMapEditorServiceNameComboBox = page.components.comboBox(
      'apmServiceMapEditorServiceNameComboBox'
    );
    this.serviceMapEditorServiceNameComboBoxLoading = page.testSubj.locator(
      'apmServiceMapEditorServiceNameComboBoxLoading'
    );
    this.serviceMapEditorEnvironmentComboBoxLoading = page.testSubj.locator(
      'apmServiceMapEditorEnvironmentComboBoxLoading'
    );
    this.serviceMapEditorKueryInput = page.testSubj.locator('apmServiceMapEditorKueryInput');
    this.serviceMapViewFullMapButton = page.testSubj.locator('serviceMapViewFullMapButton');
    this.dashboardEmbeddablePanel = page.testSubj.locator('embeddablePanel');
    this.maximizedDashboardPanel = page.locator('.dshLayout-isMaximizedPanel');
    this.groupBySelect = page.testSubj.locator('serviceMapGroupBySelect');
    this.groupByLabel = page.locator('[data-test-subj="serviceMapGroupByRow"] label');
    this.groupByList = page
      .getByRole('listbox')
      .filter({ has: page.testSubj.locator('serviceMapGroupByOption-automatic') });
    this.focusedGroupByOption = this.groupByList.locator(
      '[data-test-subj^="serviceMapGroupByOption-"]:focus'
    );
    // `serviceMapNode-serviceGroup-<id>`, which leaves out `serviceMapNode-serviceGroupBox-<id>`.
    this.serviceGroupNodes = this.serviceMapGraph.locator(
      '[data-test-subj^="serviceMapNode-serviceGroup-"]'
    );
    this.serviceNodes = this.serviceMapGraph.locator('[data-test-subj^="serviceMapNode-service-"]');
  }

  async gotoWithDateSelected(
    start: string,
    end: string,
    options?: { kuery?: string; environment?: string; space?: string }
  ) {
    const params = new URLSearchParams({
      rangeFrom: start,
      rangeTo: end,
      environment: options?.environment ?? PRODUCTION_ENVIRONMENT,
    });
    if (options?.kuery) {
      params.set('kuery', options.kuery);
    }
    await this.page.goto(
      `${this.kbnUrl.app('apm', { space: options?.space })}/service-map?${params.toString()}`,
      { timeout: EXTENDED_TIMEOUT }
    );
    return await waitForApmAppMenuReady(this.page);
  }

  async getSearchBar() {
    await this.page.testSubj.waitForSelector('apmUnifiedSearchBar');
  }

  async typeInTheSearchBar(text: string) {
    await this.getSearchBar();
    await this.page.testSubj.typeWithDelay('apmUnifiedSearchBar', text, { delay: 150 });
    await this.page.getByTestId('querySubmitButton').press('Enter');
  }

  async waitForServiceMapToLoad() {
    await this.serviceMap.waitFor({ state: 'visible' });
    await this.serviceMapGraph.waitFor({ state: 'visible' });
  }

  async waitForMapToLoad() {
    await this.serviceMapGraph.waitFor({ state: 'visible' });
  }

  async getServiceMapEditorComboBoxLoadingCount() {
    return (
      (await this.serviceMapEditorServiceNameComboBoxLoading.count()) +
      (await this.serviceMapEditorEnvironmentComboBoxLoading.count())
    );
  }

  getServiceMapNodeContextHighlightFrame(serviceName: string) {
    return this.page.testSubj.locator(
      `serviceMapNodeContextHighlightFrame > serviceMapNode-service-${serviceName}`
    );
  }

  async selectServiceMapEditorEnvironment(environment: string) {
    // `asPlainText` async combo that defaults to "All". Use fill() (replaces the
    // existing text — raw keyboard.type would append → "Allstaging") and then click
    // the option by name: this waits for the async list to filter to the exact
    // option before selecting, avoiding a keyboard pick of a stale suggestion.
    const searchInput = this.page.testSubj
      .locator('apmServiceMapEditorEnvironmentComboBox')
      .locator('[data-test-subj="comboBoxSearchInput"]');
    await searchInput.click();
    await searchInput.fill(environment);
    const environmentOption = this.page.getByRole('option', { name: environment });
    await environmentOption.waitFor({ state: 'visible', timeout: EXTENDED_TIMEOUT });
    await environmentOption.click();
  }

  /**
   * Blur focused controls and move focus to `document.body` so the service map Ctrl/Cmd+K handler
   * treats the shortcut as in scope (see graph.tsx).
   */
  async focusBodyForMapShortcuts() {
    await this.page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur?.();
      document.body.focus();
    });
  }

  /** Triggers find-in-page focus via the same shortcut as the in-app hint (Control+K / Meta+K). */
  async openFindInPageWithKeyboardShortcut() {
    await this.focusBodyForMapShortcuts();
    await this.page.keyboard.press('Control+KeyK');
  }

  /** A Grouping option, by its value: `automatic`, `none` or a strategy such as `service.namespace`. */
  getGroupByOption(value: string) {
    return this.groupByList.getByTestId(`serviceMapGroupByOption-${value}`);
  }

  /** A closed service group, by its id, such as `service.namespace:shop`. */
  getServiceGroupNode(groupId: string) {
    return this.serviceMapGraph.getByTestId(`serviceMapNode-serviceGroup-${groupId}`);
  }

  /** Opens the Grouping list with the mouse, and waits for the focus to move into it. */
  async openGroupByList() {
    await this.groupBySelect.click();
    await this.focusedGroupByOption.waitFor({ state: 'visible' });
  }

  async closeGroupByList() {
    await this.page.keyboard.press('Escape');
    await this.groupByList.waitFor({ state: 'hidden' });
  }

  /** Picks a Grouping option with the keyboard only: Enter, arrow keys to the option, Enter. */
  async pickGroupByWithKeyboard(value: string) {
    await this.groupBySelect.focus();
    await this.page.keyboard.press('Enter');
    // The list opens with the focus on the option selected.
    await this.focusedGroupByOption.waitFor({ state: 'visible' });

    const optionTestSubjects = await this.groupByList
      .getByRole('option')
      .evaluateAll((options) => options.map((option) => option.getAttribute('data-test-subj')));
    const from = optionTestSubjects.indexOf(
      await this.focusedGroupByOption.getAttribute('data-test-subj')
    );
    const to = optionTestSubjects.indexOf(`serviceMapGroupByOption-${value}`);
    if (from === -1 || to === -1) {
      throw new Error(`No Grouping option ${value} in ${optionTestSubjects.join(', ')}`);
    }
    for (let step = 0; step < Math.abs(to - from); step++) {
      await this.page.keyboard.press(to > from ? 'ArrowDown' : 'ArrowUp');
    }

    const option = this.getGroupByOption(value);
    await option.and(this.focusedGroupByOption).waitFor({ state: 'visible' });
    await this.page.keyboard.press('Enter');
    await this.groupByList.waitFor({ state: 'hidden' });
  }

  async clickZoom(direction: 'in' | 'out') {
    const button = direction === 'in' ? this.zoomInBtn : this.zoomOutBtn;
    await button.waitFor({ state: 'visible' });
    try {
      await button.click({ timeout: EXTENDED_TIMEOUT });
    } catch {
      await button.click({ timeout: EXTENDED_TIMEOUT });
    }
  }

  async clickZoomIn() {
    await this.clickZoom('in');
  }

  async clickZoomOut() {
    await this.clickZoom('out');
  }

  async clickMapZoomIn() {
    await this.zoomInBtnControl.click();
  }

  async clickMapZoomOut() {
    await this.zoomOutBtnControl.click();
  }

  /**
   * After fit view, the map animates; merging alert/SLO badges can also re-run layout + fitView (see graph.tsx).
   * React Flow drives that animation via the viewport `transform`, so the layout is settled once the
   * transform stops changing between consecutive frames. Polls that signal (Playwright auto-retries the
   * assertion) instead of a fixed sleep, so clicks always target the final node positions.
   */
  async settleServiceMapLayout() {
    await this.serviceMapGraph.waitFor({ state: 'visible' });
    await this.serviceMapViewport.waitFor({ state: 'attached', timeout: EXTENDED_TIMEOUT });

    let previousTransform: string | null = null;

    await expect
      .poll(
        async () => {
          const currentTransform = await this.serviceMapViewport.evaluate(
            (el) => getComputedStyle(el).transform
          );
          const isStable = currentTransform === previousTransform;
          previousTransform = currentTransform;
          return isStable;
        },
        { timeout: EXTENDED_TIMEOUT }
      )
      .toBe(true);
  }

  async clickFitView() {
    await this.fitViewBtn.click();
    await this.settleServiceMapLayout();
  }

  async openServiceNodeFlyout(serviceName: string) {
    await this.settleServiceMapLayout();
    await this.clickServiceNode(serviceName);
    await this.page.testSubj
      .locator('serviceFlyoutOverview')
      .waitFor({ state: 'visible', timeout: EXTENDED_TIMEOUT });
  }

  async openNodePopover(nodeId: string) {
    await this.settleServiceMapLayout();
    await this.clickNode(nodeId);
    await this.serviceMapPopoverContent.waitFor({ state: 'visible', timeout: EXTENDED_TIMEOUT });
  }

  async openEdgeFlyout(edgeId: string) {
    await this.settleServiceMapLayout();
    await this.clickEdge(edgeId);
    await this.requestFlyout.waitFor({ state: 'visible', timeout: EXTENDED_TIMEOUT });
  }

  /**
   * Opens the flyout of one edge that touches a closed service group, and returns that group's name.
   */
  async openClosedGroupEdgeFlyout(): Promise<string> {
    await this.page.testSubj
      .locator('serviceMapLoadingSpinner')
      .waitFor({ state: 'hidden', timeout: EXTENDED_TIMEOUT });
    await this.settleServiceMapLayout();
    await this.page.waitForFunction(
      () => document.querySelector('[data-test-subj^="serviceMapNode-serviceGroup-"]') !== null,
      undefined,
      { timeout: EXTENDED_TIMEOUT }
    );
    const groups = this.serviceMapGraph.locator('[data-test-subj^="serviceMapNode-serviceGroup-"]');

    for (const group of await groups.all()) {
      const groupId = (await group.getAttribute('data-test-subj'))?.slice(
        'serviceMapNode-serviceGroup-'.length
      );
      const ariaLabel =
        (await group.getByTestId('serviceMapNodeServiceGroupShape').getAttribute('aria-label')) ??
        '';
      // "Service group: shop, 16 services. 20 tpm. Latency 30 ms"
      const groupLabel = ariaLabel.slice('Service group: '.length).split(',')[0];
      if (!groupId || !ariaLabel.startsWith('Service group: ') || !groupLabel) {
        continue;
      }

      const edges = this.serviceMapGraph.locator(
        `[data-test-subj^="serviceMapEdge-${groupId}~"], [data-test-subj$="~${groupId}"]`
      );
      for (const edge of await edges.all()) {
        const edgeSubj = (await edge.getAttribute('data-test-subj')) ?? '';
        if (edgeSubj.includes('~>')) {
          continue;
        }
        // Force the click: a bezier's box center is often off the stroke, as in `clickEdge`.
        const edgeId = edgeSubj.slice('serviceMapEdge-'.length);
        const hitTarget = this.serviceMapGraph.getByTestId(
          `serviceMapEdgeInteraction-${edgeId}-hit`
        );
        try {
          await hitTarget.click({ force: true, timeout: 3000 });
          await this.serviceGroupEdgeFlyout.waitFor({ state: 'visible', timeout: 3000 });
          return groupLabel;
        } catch {
          await this.page.keyboard.press('Escape');
        }
      }
    }
    throw new Error('No closed service group edge opened the group flyout');
  }

  /** Clicks the first connection row of the open group flyout and waits for the pair flyout. */
  async openGroupEdgeConnection(): Promise<string> {
    for (const connection of await this.serviceGroupEdgeFlyout
      .getByTestId('serviceGroupEdgeConnection')
      .all()) {
      const name = ((await connection.textContent()) ?? '').trim();
      await connection.click();
      await this.requestFlyout.waitFor({ state: 'visible', timeout: EXTENDED_TIMEOUT });
      return name;
    }
    throw new Error('The group flyout has no connection row');
  }

  getNodeById(nodeId: string) {
    return this.serviceMapGraph.locator(`[data-id="${nodeId}"]`);
  }

  /** Wrapper for a service node (icon, badges row, label). `data.id` on the map matches the service name in tests. */
  getServiceNodeRoot(serviceName: string) {
    return this.serviceMapGraph.getByTestId(`serviceMapNode-service-${serviceName}`);
  }

  /**
   * Highlight frame around the active find-in-page match (`HighlightWrapper` when `isActiveSearchMatch`).
   */
  getActiveFindMatchHighlightFrame(serviceName: string) {
    return this.getServiceNodeRoot(serviceName).locator(
      'xpath=ancestor::*[@data-test-subj="serviceMapNodeSearchHighlightFrame"][1]'
    );
  }

  /**
   * The clickable/focusable service circle only. Prefer this over role+name: when shown, violated/degrading SLO
   * badges can also be buttons whose accessible name includes the service name, so `getByRole('button', { name })`
   * is ambiguous.
   */
  getServiceNode(serviceName: string) {
    return this.getServiceNodeRoot(serviceName).getByTestId('serviceMapNodeServiceCircle');
  }

  getServiceNodeAlertsBadge(serviceName: string) {
    return this.getServiceNodeRoot(serviceName).getByTestId('serviceMapNodeAlertsBadge');
  }

  /** Compact requests / failure / latency line under the service circle when node stats are on. */
  getServiceNodeStats(serviceName: string) {
    return this.getServiceNodeRoot(serviceName).getByTestId('serviceMapNodeStats');
  }

  /**
   * Where the node is on the map and how big it is, in the map's own coordinates, so the values
   * don't change when the view pans or zooms.
   */
  async getNodeRect(nodeId: string) {
    return await this.getNodeById(nodeId).evaluate((el: HTMLElement) => {
      const { e: x, f: y } = new DOMMatrixReadOnly(getComputedStyle(el).transform);
      return { x, y, width: el.offsetWidth, height: el.offsetHeight };
    });
  }

  private async getScreenBox(locator: Locator, description: string) {
    const box = await locator.boundingBox();
    if (!box) {
      throw new Error(`${description} is not drawn on the map`);
    }
    return box;
  }

  /**
   * Drags a service node by its circle and drops it with its center over another node, at the given
   * fractions of that node's width and height. The mouse moves in steps, as React Flow only starts a
   * drag once the mouse moves while pressed.
   */
  async dragServiceNodeOver(
    serviceName: string,
    targetNodeId: string,
    { x, y }: { x: number; y: number }
  ) {
    const nodeBox = await this.getScreenBox(this.getNodeById(serviceName), serviceName);
    const circleBox = await this.getScreenBox(
      this.getServiceNode(serviceName),
      `The circle of ${serviceName}`
    );
    const targetBox = await this.getScreenBox(this.getNodeById(targetNodeId), targetNodeId);
    const grab = { x: circleBox.x + circleBox.width / 2, y: circleBox.y + circleBox.height / 2 };
    // Where the grab point ends up when the node's center is over the target
    const drop = {
      x: targetBox.x + targetBox.width * x + grab.x - (nodeBox.x + nodeBox.width / 2),
      y: targetBox.y + targetBox.height * y + grab.y - (nodeBox.y + nodeBox.height / 2),
    };
    await this.page.mouse.move(grab.x, grab.y);
    await this.page.mouse.down();
    await this.page.mouse.move(drop.x, drop.y, { steps: 10 });
    await this.page.mouse.up();
  }

  async waitForNodeToLoad(nodeId: string) {
    await this.getNodeById(nodeId).waitFor({ state: 'visible', timeout: EXTENDED_TIMEOUT });
  }

  async waitForServiceNodeToLoad(serviceName: string) {
    const circle = this.getServiceNode(serviceName);
    await circle.waitFor({ state: 'attached', timeout: EXTENDED_TIMEOUT });
    await circle.waitFor({ state: 'visible', timeout: EXTENDED_TIMEOUT });
  }

  /**
   * Stable handle on the edge stroke path (see `ServiceMapEdge` + `BaseEdge`); avoids the React Flow
   * wrapper `[data-id]` which can detach briefly while the graph re-renders after fit view / badge merge.
   */
  getEdgeById(edgeId: string) {
    return this.serviceMapGraph.getByTestId(`serviceMapEdge-${edgeId}`);
  }

  async waitForEdgeToLoad(edgeId: string) {
    const edge = this.getEdgeById(edgeId);
    await edge.waitFor({ state: 'attached', timeout: EXTENDED_TIMEOUT });
    await edge.waitFor({ state: 'visible', timeout: EXTENDED_TIMEOUT });
  }

  /**
   * Nodes and edges can unmount/remount while the map settles (fit view animation, badge API merge).
   * Re-resolve locators each attempt to avoid "not attached to the DOM" flakes.
   */
  private async runWithDomRetry<T>(
    description: string,
    run: () => Promise<T>,
    timeoutMs: number = EXTENDED_TIMEOUT
  ): Promise<T> {
    const start = Date.now();
    let lastError: Error | undefined;
    while (Date.now() - start < timeoutMs) {
      try {
        return await run();
      } catch (e) {
        lastError = e instanceof Error ? e : new Error(String(e));
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
    throw lastError ?? new Error(`runWithDomRetry failed: ${description}`);
  }

  /**
   * Clicks the node's real hit target (service circle or dependency diamond), not the React Flow
   * wrapper. The wrapper's center often lands on `NodeLabel` (`pointer-events: none`), so the click
   * passes through to the pane and never opens the popover.
   */
  async clickNode(nodeId: string) {
    await this.runWithDomRetry(`clickNode ${nodeId}`, async () => {
      const node = this.getNodeById(nodeId);
      await node.waitFor({ state: 'attached', timeout: 10000 });
      await node.waitFor({ state: 'visible', timeout: 10000 });
      const circle = node.getByTestId('serviceMapNodeServiceCircle');
      const diamond = node.getByTestId('serviceMapNodeDiamondHit');
      if ((await circle.count()) > 0) {
        const hit = circle;
        await hit.scrollIntoViewIfNeeded();
        await hit.click({ force: true, timeout: 15000 });
      } else if ((await diamond.count()) > 0) {
        const hit = diamond;
        await hit.scrollIntoViewIfNeeded();
        await hit.click({ force: true, timeout: 15000 });
      } else {
        await node.scrollIntoViewIfNeeded();
        await node.click({ force: true, timeout: 15000 });
      }
    });
  }

  /** Click a service node by its service name (uses role + aria-label). */
  async clickServiceNode(serviceName: string) {
    await this.runWithDomRetry(`clickServiceNode ${serviceName}`, async () => {
      const button = this.getServiceNode(serviceName);
      await button.waitFor({ state: 'attached', timeout: 10000 });
      await button.waitFor({ state: 'visible', timeout: 10000 });
      await button.scrollIntoViewIfNeeded();
      await button.click({ force: true, timeout: 15000 });
    });
  }

  async clickEdge(edgeId: string) {
    await this.runWithDomRetry(`clickEdge ${edgeId}`, async () => {
      const edge = this.getEdgeById(edgeId);
      await edge.waitFor({ state: 'attached', timeout: 10000 });
      await edge.waitFor({ state: 'visible', timeout: 10000 });
      await edge.scrollIntoViewIfNeeded();
      await edge.click({ force: true, timeout: 15000 });
    });
  }

  async waitForPopoverToBeVisible() {
    await this.serviceMapPopover.waitFor({ state: 'visible', timeout: EXTENDED_TIMEOUT });
    await this.serviceMapPopoverContent.waitFor({ state: 'visible', timeout: EXTENDED_TIMEOUT });
  }

  async waitForPopoverToBeHidden(options?: { timeout?: number }) {
    await this.serviceMapPopoverContent.waitFor({
      state: 'hidden',
      timeout: options?.timeout ?? EXTENDED_TIMEOUT,
    });
  }

  /** Dismiss any open popover (e.g. so a node is not covered). No-op if popover already hidden. */
  async dismissPopoverIfOpen() {
    await this.page.keyboard.press('Escape');
    await this.waitForPopoverToBeHidden({ timeout: 2000 }).catch(() => {});
  }

  /**
   * Collapse the options panel if it is currently open. Use in tests that don't exercise the
   * panel itself so the expanded menu can't overlap nodes/edges/badges after fit view.
   */
  async closeOptionsPanelIfOpen() {
    if (await this.serviceMapHideControlsButton.isVisible().catch(() => false)) {
      await this.serviceMapHideControlsButton.click();
      await this.serviceMapOptionsPanel.waitFor({ state: 'hidden', timeout: 2000 }).catch(() => {});
    }
  }

  /**
   * Expand the options panel if it is currently collapsed. Use in tests that assert on
   * panel contents (find-in-page input, filters) after the panel was closed in beforeEach.
   */
  async openOptionsPanelIfClosed() {
    if (await this.serviceMapShowControlsButton.isVisible().catch(() => false)) {
      await this.serviceMapShowControlsButton.click();
      await this.serviceMapOptionsPanel
        .waitFor({ state: 'visible', timeout: 2000 })
        .catch(() => {});
    }
  }

  async getPopoverTitle() {
    return this.serviceMapPopoverTitle.textContent();
  }

  async focusNodeAndWaitForFocus(nodeId: string) {
    await this.waitForNodeToLoad(nodeId);
    const node = this.getNodeById(nodeId);
    const circle = node.getByTestId('serviceMapNodeServiceCircle');
    const diamond = node.getByTestId('serviceMapNodeDiamondHit');
    if ((await circle.count()) > 0) {
      await circle.focus();
    } else if ((await diamond.count()) > 0) {
      await diamond.focus();
    } else {
      await node.getByRole('button').focus();
    }
    await this.page.waitForFunction(
      (id) => {
        const nodeEl = document.querySelector(`[data-id="${id}"]`);
        const circleEl = nodeEl?.querySelector('[data-test-subj="serviceMapNodeServiceCircle"]');
        const diamondEl = nodeEl?.querySelector('[data-test-subj="serviceMapNodeDiamondHit"]');
        const buttonEl = circleEl ?? diamondEl ?? nodeEl?.querySelector('[role="button"]');
        return (
          buttonEl === document.activeElement ||
          nodeEl === document.activeElement ||
          (nodeEl?.contains(document.activeElement) ?? false)
        );
      },
      nodeId,
      { timeout: EXTENDED_TIMEOUT }
    );
  }

  /** Focus a service node by service name (uses role + aria-label) and wait for focus. */
  async focusServiceNodeAndWaitForFocus(serviceName: string) {
    await this.waitForServiceNodeToLoad(serviceName);
    const button = this.getServiceNode(serviceName);
    await button.focus();
    await this.page.waitForFunction(
      (name: string) => {
        const focused = document.activeElement;
        if (!focused || !focused.getAttribute('aria-label')) return false;
        return focused.getAttribute('aria-label')!.toLowerCase().includes(name.toLowerCase());
      },
      serviceName,
      { timeout: EXTENDED_TIMEOUT }
    );
  }

  /**
   * Focus the node wrapper (element with data-id) so the document keydown handler
   * sees activeElement.closest('[data-id]') and can open the popover on Enter/Space.
   */
  async focusNodeWrapperAndWaitForFocus(nodeId: string) {
    await this.waitForNodeToLoad(nodeId);
    const wrapper = this.getNodeById(nodeId);
    await wrapper.focus();
    await this.page.waitForFunction(
      (id: string) => document.activeElement?.getAttribute('data-id') === id,
      nodeId,
      { timeout: EXTENDED_TIMEOUT }
    );
  }

  async openPopoverWithKeyboard(nodeId: string, key: 'Enter' | ' ') {
    await this.focusNodeAndWaitForFocus(nodeId);
    const node = this.getNodeById(nodeId);
    const circle = node.getByTestId('serviceMapNodeServiceCircle');
    const diamond = node.getByTestId('serviceMapNodeDiamondHit');
    if ((await circle.count()) > 0) {
      await circle.press(key === ' ' ? 'Space' : key);
    } else if ((await diamond.count()) > 0) {
      await diamond.press(key === ' ' ? 'Space' : key);
    } else {
      await node.getByRole('button').press(key === ' ' ? 'Space' : key);
    }
    await this.waitForPopoverToBeVisible();
  }

  /**
   * Open popover via keyboard for a service node. Focuses the node wrapper then dispatches keydown
   * on document so the document listener (use_keyboard_navigation) runs; it uses activeElement
   * (the focused wrapper) to find the node and open the popover. Dispatching on document avoids
   * React Flow's node wrapper onKeyDown handling Enter/Space before our listener.
   */
  async openPopoverWithKeyboardForService(serviceName: string, key: 'Enter' | ' ') {
    await this.waitForServiceNodeToLoad(serviceName);
    await this.focusNodeWrapperAndWaitForFocus(serviceName);
    const keyToSend = key === ' ' ? ' ' : 'Enter';
    await this.page.evaluate((k: string) => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: k, code: k === ' ' ? 'Space' : 'Enter', bubbles: true })
      );
    }, keyToSend);
    await this.waitForPopoverToBeVisible();
  }
}
