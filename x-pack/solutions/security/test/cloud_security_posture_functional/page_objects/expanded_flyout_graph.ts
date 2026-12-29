/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import { GenericFtrService } from '@kbn/test';
import type { WebElementWrapper } from '@kbn/ftr-common-functional-ui-services';
import type { FilterBarService } from '@kbn/test-suites-src/functional/services/filter_bar';
import type { QueryBarProvider } from '../services/query_bar_provider';
import type { SecurityTelemetryFtrProviderContext } from '../config.base';
import { testSubjectIds } from '../constants/test_subject_ids';

const {
  GRAPH_PREVIEW_CONTENT_TEST_ID,
  GRAPH_PREVIEW_TITLE_LINK_TEST_ID,
  GRAPH_INVESTIGATION_TEST_ID,
  GRAPH_NODE_POPOVER_EXPLORE_RELATED_TEST_ID,
  GRAPH_NODE_POPOVER_SHOW_ACTIONS_BY_TEST_ID,
  GRAPH_NODE_POPOVER_SHOW_ACTIONS_ON_TEST_ID,
  GRAPH_NODE_POPOVER_SHOW_ENTITY_DETAILS_ITEM_ID,
  GRAPH_NODE_POPOVER_SHOW_GROUPED_ENTITIES_ITEM_ID,
  GRAPH_NODE_POPOVER_SHOW_ENTITY_RELATIONSHIPS_ITEM_ID,
  GRAPH_EVENT_EXPAND_POPOVER_SHOW_EVENTS_WITH_THIS_ACTION_ITEM_ID,
  GRAPH_EVENT_EXPAND_POPOVER_SHOW_EVENT_DETAILS_ITEM_ID,
  GRAPH_ACTIONS_TOGGLE_SEARCH_ID,
  GRAPH_ACTIONS_INVESTIGATE_IN_TIMELINE_ID,
  GRAPH_CONTROL_FIT_TO_VIEW_TEST_ID,
  GRAPH_IPS_PLUS_COUNT_BUTTON_ID,
  GRAPH_IPS_POPOVER_ID,
  GRAPH_IPS_POPOVER_CONTENT_ID,
  GRAPH_IPS_POPOVER_IP_ID,
  GRAPH_IPS_POPOVER_IP_LINK_ID,
  GRAPH_GROUPED_NODE_TEST_ID,
  GRAPH_ENTITY_NODE_TEST_ID,
  GRAPH_NODE_ENTITY_DETAILS_ID,
  GRAPH_NODE_ENTITY_AI_SUMMARY_ID,
  GRAPH_ENTITY_NODE_BADGES_ROW_ID,
  GRAPH_ENTITY_NODE_TYPE_BADGE_ID,
  GRAPH_ENTITY_NODE_SOURCE_BADGE_ID,
  GRAPH_ENTITY_NODE_RISK_LEVEL_BADGE_ID,
  GRAPH_ENTITY_NODE_RISK_BADGE_ID,
  GRAPH_ENTITY_NODE_RISK_SCORE_SECTION_ID,
  GRAPH_ENTITY_NODE_RISK_SCORE_ID,
  GRAPH_ENTITY_NODE_RISK_SCORE_CHANGE_ID,
  GRAPH_NODE_ENTITY_AI_SUMMARY_VIEW_DETAILS_ID,
  GRAPH_NODE_ENTITY_TAG_TEXT_ID,
  GRAPH_NODE_ENTITY_TAG_COUNT_ID,
  GROUPED_ITEM_TITLE_TEST_ID_TEXT,
  GROUPED_ITEM_TITLE_TEST_ID_LINK,
  GROUPED_ITEM_TEST_ID,
  GROUPED_ITEM_ACTOR_TEST_ID,
  GROUPED_ITEM_TARGET_TEST_ID,
  GROUPED_ITEM_IP_TEST_ID,
  GROUPED_ITEM_GEO_TEST_ID,
  GROUPED_NODE_PREVIEW_PANEL_CONTENT_BODY_TEST_ID,
  NETWORK_FLYOUT_HEADER_TEXT_TEST_ID,
  FLYOUT_CLOSE_BUTTON_TEST_ID,
} = testSubjectIds;

type Filter = Parameters<FilterBarService['addFilter']>[0];

/**
 * Implicit wait for toolbar lookups. Callers poll via `retry.try`, so a miss should return
 * immediately rather than hold the session open for the default find timeout.
 */
const TOOLBAR_FIND_TIMEOUT = 1000;

export class ExpandedFlyoutGraph extends GenericFtrService<SecurityTelemetryFtrProviderContext> {
  private readonly pageObjects = this.ctx.getPageObjects(['common', 'header']);
  private readonly testSubjects = this.ctx.getService('testSubjects');
  private readonly filterBar = this.ctx.getService('filterBar');
  private readonly browser = this.ctx.getService('browser');
  private readonly retry = this.ctx.getService('retry');
  private readonly find = this.ctx.getService('find');

  async expandGraph(): Promise<void> {
    await this.testSubjects.click(GRAPH_PREVIEW_TITLE_LINK_TEST_ID);
  }

  async waitGraphIsLoaded(): Promise<void> {
    await this.testSubjects.existOrFail(GRAPH_INVESTIGATION_TEST_ID, { timeout: 10000 });
  }

  async assertGraphNodesNumber(expected: number): Promise<void> {
    await this.retry.try(async () => {
      await this.waitGraphIsLoaded();
      const graph = await this.testSubjects.find(GRAPH_INVESTIGATION_TEST_ID);
      await graph.scrollIntoView();
      const nodes = await graph.findAllByCssSelector('.react-flow__nodes .react-flow__node');
      expect(nodes.length).to.be(expected);
    });
  }

  async assertGraphGroupNodesNumber(expected: number): Promise<void> {
    await this.waitGraphIsLoaded();
    const graph = await this.testSubjects.find(GRAPH_INVESTIGATION_TEST_ID);
    await graph.scrollIntoView();
    const nodes = await graph.findAllByTestSubject(GRAPH_GROUPED_NODE_TEST_ID);
    expect(nodes.length).to.be(expected);
  }

  async toggleSearchBar(): Promise<void> {
    await this.testSubjects.click(GRAPH_ACTIONS_TOGGLE_SEARCH_ID);
  }

  async showSearchBar(): Promise<void> {
    const isSearchBarVisible = await this.testSubjects.exists(
      `${GRAPH_INVESTIGATION_TEST_ID} > addFilter`
    );
    if (!isSearchBarVisible) {
      await this.testSubjects.click(GRAPH_ACTIONS_TOGGLE_SEARCH_ID);
    }
  }

  async selectNode(nodeId: string): Promise<WebElementWrapper> {
    await this.waitGraphIsLoaded();
    const graph = await this.testSubjects.find(GRAPH_INVESTIGATION_TEST_ID);
    await graph.scrollIntoView();
    const nodes = await graph.findAllByCssSelector(
      `.react-flow__nodes .react-flow__node[data-id="${nodeId}"]`
    );
    expect(nodes.length).to.be(1);
    return nodes[0];
  }

  async getNodesByIdCount(nodeId: string): Promise<number> {
    await this.waitGraphIsLoaded();
    const graph = await this.testSubjects.find(GRAPH_INVESTIGATION_TEST_ID);
    await graph.scrollIntoView();
    const nodes = await graph.findAllByCssSelector(
      `.react-flow__nodes .react-flow__node[data-id="${nodeId}"]`
    );
    return nodes.length;
  }

  async assertNodeExists(nodeId: string): Promise<void> {
    const count = await this.getNodesByIdCount(nodeId);
    expect(count).to.be(1);
  }

  async assertNodeDoesNotExist(nodeId: string): Promise<void> {
    const count = await this.getNodesByIdCount(nodeId);
    expect(count).to.be(0);
  }

  /**
   * Finds toolbar buttons belonging to a specific node, matching any of the given test subjects.
   *
   * Event nodes render their toolbar via a ReactFlow NodeToolbar portal
   * (`.react-flow__node-toolbar[data-id="..."]`).
   * Entity nodes render their toolbar as an absolutely-positioned div inside the node element
   * (`.react-flow__node[data-id="..."]`) — no portal is used.
   *
   * Both containers are matched in a single `findAll` rather than probing the portal first and
   * falling back: a miss on `findByCssSelector` costs a full find-timeout plus its internal
   * retries, which an entity node incurs on every call since it never has a portal.
   */
  private async findNodeToolbarButtons(
    nodeId: string,
    itemTestSubjects: string[]
  ): Promise<WebElementWrapper[]> {
    const graph = await this.testSubjects.find(GRAPH_INVESTIGATION_TEST_ID);
    const selector = itemTestSubjects
      .flatMap((itemTestSubject) => [
        `.react-flow__node-toolbar[data-id="${nodeId}"] [data-test-subj="${itemTestSubject}"]`,
        `.react-flow__node[data-id="${nodeId}"] [data-test-subj="${itemTestSubject}"]`,
      ])
      .join(', ');
    return graph.findAllByCssSelector(selector, TOOLBAR_FIND_TIMEOUT);
  }

  /**
   * Clicks a toolbar button with a raw DOM click.
   *
   * `browser.execute('arguments[0].click()')` bypasses:
   * - WebDriver hit-test interception caused by `EuiToolTipAnchor` wrapping disabled buttons
   * - `pointer-events: none` on the invisible toolbar (opacity:0 state)
   *
   * It also bypasses WebDriver's enabled check, and browsers silently drop clicks on disabled
   * buttons. Toolbar items stay disabled until entity enrichment arrives, so the button has to
   * be confirmed enabled first — otherwise the click is a no-op and whatever assertion follows
   * waits for a state change that never comes. Throwing lets the caller's `retry.try` poll
   * until enrichment lands, and surfaces a named failure instead of a bare mocha timeout.
   */
  private async clickToolbarButton(button: WebElementWrapper, description: string): Promise<void> {
    if (!(await button.isEnabled())) {
      throw new Error(`Toolbar item ${description} is still disabled`);
    }
    await this.browser.execute('arguments[0].click()', button);
  }

  /**
   * Clicks a toolbar button for a specific node using a scoped CSS selector and a JS click.
   */
  async clickOnNodeToolbarItem(nodeId: string, itemTestSubject: string): Promise<void> {
    await this.retry.try(async () => {
      await this.waitGraphIsLoaded();
      const buttons = await this.findNodeToolbarButtons(nodeId, [itemTestSubject]);
      expect(buttons.length).to.be(1);
      await this.clickToolbarButton(buttons[0], `"${itemTestSubject}" on node "${nodeId}"`);
    });
  }

  async showActionsByEntity(nodeId: string): Promise<void> {
    await this.clickOnNodeToolbarItem(nodeId, GRAPH_NODE_POPOVER_SHOW_ACTIONS_BY_TEST_ID);
    await this.pageObjects.header.waitUntilLoadingHasFinished();
  }

  async showActionsOnEntity(nodeId: string): Promise<void> {
    await this.clickOnNodeToolbarItem(nodeId, GRAPH_NODE_POPOVER_SHOW_ACTIONS_ON_TEST_ID);
    await this.pageObjects.header.waitUntilLoadingHasFinished();
  }

  async showEntityDetails(nodeId: string): Promise<void> {
    await this.retry.try(async () => {
      await this.waitGraphIsLoaded();
      // Some nodes show individual entity details; grouped nodes show a grouped-entities variant
      const buttons = await this.findNodeToolbarButtons(nodeId, [
        GRAPH_NODE_POPOVER_SHOW_ENTITY_DETAILS_ITEM_ID,
        GRAPH_NODE_POPOVER_SHOW_GROUPED_ENTITIES_ITEM_ID,
      ]);
      expect(buttons.length).to.be(1);
      await this.clickToolbarButton(buttons[0], `entity details on node "${nodeId}"`);
    });
    await this.pageObjects.header.waitUntilLoadingHasFinished();
  }

  async showEntityRelationships(nodeId: string): Promise<void> {
    await this.clickOnNodeToolbarItem(nodeId, GRAPH_NODE_POPOVER_SHOW_ENTITY_RELATIONSHIPS_ITEM_ID);
    await this.pageObjects.header.waitUntilLoadingHasFinished();
  }

  async hideActionsOnEntity(nodeId: string): Promise<void> {
    await this.clickOnNodeToolbarItem(nodeId, GRAPH_NODE_POPOVER_SHOW_ACTIONS_ON_TEST_ID);
    await this.pageObjects.header.waitUntilLoadingHasFinished();
  }

  async exploreRelatedEntities(nodeId: string): Promise<void> {
    await this.clickOnNodeToolbarItem(nodeId, GRAPH_NODE_POPOVER_EXPLORE_RELATED_TEST_ID);
    await this.pageObjects.header.waitUntilLoadingHasFinished();
  }

  async showEventsOfSameAction(nodeId: string): Promise<void> {
    await this.clickOnNodeToolbarItem(
      nodeId,
      GRAPH_EVENT_EXPAND_POPOVER_SHOW_EVENTS_WITH_THIS_ACTION_ITEM_ID
    );
    await this.pageObjects.header.waitUntilLoadingHasFinished();
  }

  async showEventOrAlertDetails(nodeId: string): Promise<void> {
    await this.clickOnNodeToolbarItem(
      nodeId,
      GRAPH_EVENT_EXPAND_POPOVER_SHOW_EVENT_DETAILS_ITEM_ID
    );
    await this.pageObjects.header.waitUntilLoadingHasFinished();
  }

  async hideEventsOfSameAction(nodeId: string): Promise<void> {
    await this.clickOnNodeToolbarItem(
      nodeId,
      GRAPH_EVENT_EXPAND_POPOVER_SHOW_EVENTS_WITH_THIS_ACTION_ITEM_ID
    );
    await this.pageObjects.header.waitUntilLoadingHasFinished();
  }

  async expectFilterTextEquals(filterIdx: number, expected: string): Promise<void> {
    await this.retry.try(async () => {
      const filters = await this.filterBar.getFiltersLabel();
      expect(filters.length).to.be.greaterThan(filterIdx);
      expect(filters[filterIdx]).to.be(expected);
    });
  }

  async expectFilterPreviewEquals(filterIdx: number, expected: string): Promise<void> {
    await this.retry.try(async () => {
      await this.clickEditFilter(filterIdx);

      const filterPreview = await this.filterBar.getFilterEditorPreview();
      expect(filterPreview).to.be(expected);

      // Close the filter editor by pressing Escape instead of using
      // ensureFieldEditorModalIsClosed which has a bug when used inside flyouts
      // (cancelSaveFilter exists in the DOM but is not displayed, causing a timeout)
      await this.browser.pressKeys(this.browser.keys.ESCAPE);
    });
  }

  async clickEditFilter(filterIdx: number): Promise<void> {
    await this.filterBar.clickEditFilterById(filterIdx.toString());
  }

  async clearAllFilters(): Promise<void> {
    await this.testSubjects.click(`${GRAPH_INVESTIGATION_TEST_ID} > showQueryBarMenu`);
    await this.testSubjects.click('filter-sets-removeAllFilters');
    await this.pageObjects.header.waitUntilLoadingHasFinished();
  }

  async addFilter(filter: Filter): Promise<void> {
    await this.showSearchBar();
    await this.testSubjects.click(`${GRAPH_INVESTIGATION_TEST_ID} > addFilter`);
    await this.testSubjects.existOrFail('filter-0', { timeout: 5000 });
    await this.filterBar.createFilter(filter);
    await this.testSubjects.scrollIntoView('saveFilter');
    await this.testSubjects.clickWhenNotDisabled('saveFilter');
    await this.pageObjects.header.waitUntilLoadingHasFinished();
  }

  async clickOnInvestigateInTimelineButton(): Promise<void> {
    await this.testSubjects.click(GRAPH_ACTIONS_INVESTIGATE_IN_TIMELINE_ID);
    await this.pageObjects.header.waitUntilLoadingHasFinished();
  }

  async setKqlQuery(kql: string): Promise<void> {
    const queryBarProvider: QueryBarProvider = this.ctx.getService('queryBarProvider');

    const queryBar = queryBarProvider.getQueryBar(GRAPH_INVESTIGATION_TEST_ID);
    await queryBar.setQuery(kql);
    await queryBar.submitQuery();
    await this.pageObjects.header.waitUntilLoadingHasFinished();
  }

  async clickOnFitGraphIntoViewControl(): Promise<void> {
    await this.testSubjects.click(GRAPH_CONTROL_FIT_TO_VIEW_TEST_ID);
    await this.pageObjects.header.waitUntilLoadingHasFinished();
  }

  async clickOnIpsPlusButton(): Promise<void> {
    const ipsPlusButton = await this.testSubjects.find(GRAPH_IPS_PLUS_COUNT_BUTTON_ID);
    await ipsPlusButton.click();
  }

  async assertIpsPopoverIsOpen(): Promise<void> {
    await this.testSubjects.existOrFail(GRAPH_IPS_POPOVER_ID);
    await this.testSubjects.existOrFail(GRAPH_IPS_POPOVER_CONTENT_ID);
  }

  async clickOnFirstIpInPopover(): Promise<void> {
    await this.testSubjects.existOrFail(GRAPH_IPS_POPOVER_CONTENT_ID);
    const popoverContent = await this.testSubjects.find(GRAPH_IPS_POPOVER_CONTENT_ID);
    // Prefer the clickable link element (onNetworkPreview path); fall back to the list item
    // for the plain-label path where no inner link is rendered.
    let firstIpElement: WebElementWrapper;
    try {
      firstIpElement = await popoverContent.findByTestSubject(GRAPH_IPS_POPOVER_IP_LINK_ID);
    } catch {
      firstIpElement = await popoverContent.findByTestSubject(GRAPH_IPS_POPOVER_IP_ID);
    }
    await firstIpElement.click();
  }

  /**
   * Asserts the network (IP) flyout opened as a child flyout of the graph's main flyout.
   */
  async assertNetworkFlyoutIsOpen(): Promise<void> {
    await this.testSubjects.existOrFail(NETWORK_FLYOUT_HEADER_TEXT_TEST_ID, { timeout: 10000 });
  }

  async assertIpsPopoverContainsIps(expectedIps: string[]): Promise<void> {
    await this.testSubjects.existOrFail(GRAPH_IPS_POPOVER_CONTENT_ID);
    const popoverContent = await this.testSubjects.find(GRAPH_IPS_POPOVER_CONTENT_ID);

    for (const expectedIp of expectedIps) {
      const ipText = await popoverContent.getVisibleText();
      expect(ipText).to.contain(expectedIp);
    }
  }

  async assertNodeEntityTag(nodeId: string, expectedTagValue: string): Promise<void> {
    await this.retry.try(async () => {
      const node = await this.selectNode(nodeId);
      const tagWrapper = await node.findByTestSubject(GRAPH_NODE_ENTITY_TAG_TEXT_ID);
      const tagText = await tagWrapper.getVisibleText();
      expect(tagText.toLowerCase()).to.contain(expectedTagValue.toLowerCase());
    });
  }

  async assertNodeEntityTagCount(nodeId: string, expectedCount: number): Promise<void> {
    await this.retry.try(async () => {
      const node = await this.selectNode(nodeId);
      const countWrapper = await node.findByTestSubject(GRAPH_NODE_ENTITY_TAG_COUNT_ID);
      const countText = await countWrapper.getVisibleText();
      expect(parseInt(countText, 10)).to.be(expectedCount);
    });
  }

  async assertNodeEntityDetails(nodeId: string, expectedDetails: string): Promise<void> {
    await this.retry.try(async () => {
      const node = await this.selectNode(nodeId);
      const detailsElement = await node.findByTestSubject(GRAPH_NODE_ENTITY_DETAILS_ID);
      const fullTextElement = await detailsElement.findByTestSubject('fullText');
      const detailsText = await fullTextElement.getVisibleText();
      expect(detailsText).to.be(expectedDetails);
    });
  }

  /** Asserts the entity card of the node shows an AI summary containing the expected text. */
  async assertNodeAiSummary(nodeId: string, expectedText: string): Promise<void> {
    await this.retry.try(async () => {
      const node = await this.selectNode(nodeId);
      const aiSummary = await node.findByTestSubject(GRAPH_NODE_ENTITY_AI_SUMMARY_ID);
      expect(await aiSummary.getVisibleText()).to.contain(expectedText);
    });
  }

  /** Asserts the entity card of the node renders without an AI summary. */
  async assertNodeHasNoAiSummary(nodeId: string): Promise<void> {
    // The card has to be rendered before its missing summary means anything.
    const node = await this.retry.try(async () => await this.selectNode(nodeId));
    const aiSummaries = await node.findAllByTestSubject(
      GRAPH_NODE_ENTITY_AI_SUMMARY_ID,
      TOOLBAR_FIND_TIMEOUT
    );
    expect(aiSummaries.length).to.be(0);
  }

  /**
   * Asserts the entity card of the node shows the flyout header badges: the entity type, the
   * source and, when `riskLevel` is given, `Risk: <level>`. Without `riskLevel` no risk badge is
   * expected.
   */
  async assertNodeHeaderBadges(
    nodeId: string,
    { type, source, riskLevel }: { type: string; source: string; riskLevel?: string }
  ): Promise<void> {
    await this.retry.try(async () => {
      const node = await this.selectNode(nodeId);
      const row = await node.findByTestSubject(GRAPH_ENTITY_NODE_BADGES_ROW_ID);
      const typeBadge = await row.findByTestSubject(GRAPH_ENTITY_NODE_TYPE_BADGE_ID);
      expect(await typeBadge.getVisibleText()).to.be(type);
      const sourceBadge = await row.findByTestSubject(GRAPH_ENTITY_NODE_SOURCE_BADGE_ID);
      expect(await sourceBadge.getVisibleText()).to.be(source);
      const riskBadges = await row.findAllByTestSubject(
        GRAPH_ENTITY_NODE_RISK_LEVEL_BADGE_ID,
        TOOLBAR_FIND_TIMEOUT
      );
      if (riskLevel === undefined) {
        expect(riskBadges.length).to.be(0);
        return;
      }
      expect(riskBadges.length).to.be(1);
      expect(await riskBadges[0].getVisibleText()).to.be(`Risk: ${riskLevel}`);
    });
  }

  /** Asserts the entity card of the node renders without the flyout header badge row. */
  async assertNodeHasNoHeaderBadges(nodeId: string): Promise<void> {
    // The card has to be rendered before its missing badge row means anything.
    const node = await this.retry.try(async () => await this.selectNode(nodeId));
    const rows = await node.findAllByTestSubject(
      GRAPH_ENTITY_NODE_BADGES_ROW_ID,
      TOOLBAR_FIND_TIMEOUT
    );
    expect(rows.length).to.be(0);
  }

  /**
   * Asserts the entity card of the node shows the "Risk score" section with the given score. With
   * `change` the change element has to show it (e.g. `+20.00 ↑`) and a "since" label; without it
   * no change element is expected.
   */
  async assertNodeRiskScoreSection(
    nodeId: string,
    { score, change }: { score: string; change?: string }
  ): Promise<void> {
    await this.retry.try(async () => {
      const node = await this.selectNode(nodeId);
      const section = await node.findByTestSubject(GRAPH_ENTITY_NODE_RISK_SCORE_SECTION_ID);
      const scoreElement = await section.findByTestSubject(GRAPH_ENTITY_NODE_RISK_SCORE_ID);
      expect(await scoreElement.getVisibleText()).to.be(score);
      const changeElements = await section.findAllByTestSubject(
        GRAPH_ENTITY_NODE_RISK_SCORE_CHANGE_ID,
        TOOLBAR_FIND_TIMEOUT
      );
      if (change === undefined) {
        expect(changeElements.length).to.be(0);
        return;
      }
      expect(changeElements.length).to.be(1);
      const changeText = await changeElements[0].getVisibleText();
      expect(changeText).to.contain(change);
      expect(changeText).to.contain('since');
    });
  }

  /** Asserts the entity card of the node renders without the "Risk score" section. */
  async assertNodeHasNoRiskScoreSection(nodeId: string): Promise<void> {
    // The card has to be rendered before its missing section means anything.
    const node = await this.retry.try(async () => await this.selectNode(nodeId));
    const sections = await node.findAllByTestSubject(
      GRAPH_ENTITY_NODE_RISK_SCORE_SECTION_ID,
      TOOLBAR_FIND_TIMEOUT
    );
    expect(sections.length).to.be(0);
  }

  /** Asserts the entity card of the node shows the small risk score badge of its header. */
  async assertNodeHasHeaderRiskScoreBadge(nodeId: string): Promise<void> {
    await this.retry.try(async () => {
      const node = await this.selectNode(nodeId);
      await node.findByTestSubject(GRAPH_ENTITY_NODE_RISK_BADGE_ID);
    });
  }

  /** Clicks the "View full summary" link of the AI summary on the entity card of the node. */
  async clickNodeAiSummaryViewDetails(nodeId: string): Promise<void> {
    await this.retry.try(async () => {
      const node = await this.selectNode(nodeId);
      const viewDetails = await node.findByTestSubject(
        GRAPH_NODE_ENTITY_AI_SUMMARY_VIEW_DETAILS_ID
      );
      await viewDetails.click();
    });
    await this.pageObjects.header.waitUntilLoadingHasFinished();
  }

  /**
   * Asserts the non-interactive graph preview of the entity flyout rendered entity cards, none of
   * which shows an AI summary.
   */
  async assertPreviewHasNoAiSummary(): Promise<void> {
    await this.retry.try(async () => {
      const preview = await this.testSubjects.find(GRAPH_PREVIEW_CONTENT_TEST_ID);
      const entityCards = await preview.findAllByTestSubject(GRAPH_ENTITY_NODE_TEST_ID);
      expect(entityCards.length).to.be.greaterThan(0);
    });
    const preview = await this.testSubjects.find(GRAPH_PREVIEW_CONTENT_TEST_ID);
    const aiSummaries = await preview.findAllByTestSubject(
      GRAPH_NODE_ENTITY_AI_SUMMARY_ID,
      TOOLBAR_FIND_TIMEOUT
    );
    expect(aiSummaries.length).to.be(0);
  }

  /**
   * Asserts the non-interactive graph preview of the entity flyout rendered entity cards, none of
   * which shows the flyout header badge row.
   */
  async assertPreviewHasNoHeaderBadges(): Promise<void> {
    await this.retry.try(async () => {
      const preview = await this.testSubjects.find(GRAPH_PREVIEW_CONTENT_TEST_ID);
      const entityCards = await preview.findAllByTestSubject(GRAPH_ENTITY_NODE_TEST_ID);
      expect(entityCards.length).to.be.greaterThan(0);
    });
    const preview = await this.testSubjects.find(GRAPH_PREVIEW_CONTENT_TEST_ID);
    const rows = await preview.findAllByTestSubject(
      GRAPH_ENTITY_NODE_BADGES_ROW_ID,
      TOOLBAR_FIND_TIMEOUT
    );
    expect(rows.length).to.be(0);
  }

  /**
   * Asserts the non-interactive graph preview of the entity flyout rendered entity cards, none of
   * which shows the "Risk score" section.
   */
  async assertPreviewHasNoRiskScoreSection(): Promise<void> {
    await this.retry.try(async () => {
      const preview = await this.testSubjects.find(GRAPH_PREVIEW_CONTENT_TEST_ID);
      const entityCards = await preview.findAllByTestSubject(GRAPH_ENTITY_NODE_TEST_ID);
      expect(entityCards.length).to.be.greaterThan(0);
    });
    const preview = await this.testSubjects.find(GRAPH_PREVIEW_CONTENT_TEST_ID);
    const sections = await preview.findAllByTestSubject(
      GRAPH_ENTITY_NODE_RISK_SCORE_SECTION_ID,
      TOOLBAR_FIND_TIMEOUT
    );
    expect(sections.length).to.be(0);
  }

  async assertPreviewPanelGroupedItemTitleTextNumber(expected: number): Promise<void> {
    await this.retry.try(async () => {
      await this.assertGroupedNodePanelIsOpen();
      const titleTextElements = await this.testSubjects.findAll(GROUPED_ITEM_TITLE_TEST_ID_TEXT);
      expect(titleTextElements.length).to.be(expected);
    });
  }

  async assertPreviewPanelGroupedItemTitleLinkNumber(expected: number): Promise<void> {
    await this.retry.try(async () => {
      await this.assertGroupedNodePanelIsOpen();
      const groupedItems = await this.testSubjects.findAll(GROUPED_ITEM_TITLE_TEST_ID_LINK);
      expect(groupedItems.length).to.be(expected);
    });
  }

  /**
   * Asserts the grouped node panel (opened from a grouped graph node) is rendered. It opens as a
   * child flyout of the graph tool flyout.
   */
  async assertGroupedNodePanelIsOpen(): Promise<void> {
    await this.testSubjects.existOrFail(GROUPED_NODE_PREVIEW_PANEL_CONTENT_BODY_TEST_ID, {
      timeout: 10000,
    });
  }

  /**
   * Closes the child flyout opened from the graph (grouped node panel, entity, network or document
   * flyout) to return to the graph tool flyout. The graph tool is a main flyout (it starts its own
   * session), so closing its child keeps it mounted along with its filters and pins. The flyout
   * Back button would instead pop the whole graph session, since the child has no child history.
   */
  async closeChildFlyout(): Promise<void> {
    // Inactive flyouts from earlier sessions stay in the DOM, so click the last displayed close
    // button of a child-level flyout, which belongs to the top-most child.
    await this.retry.try(async () => {
      const closeButtons = await this.find.allByCssSelector(
        `[data-managed-flyout-level="child"] [data-test-subj="${FLYOUT_CLOSE_BUTTON_TEST_ID}"]`
      );
      let closeButton: WebElementWrapper | undefined;
      for (const candidate of closeButtons) {
        if (await candidate.isDisplayed()) {
          closeButton = candidate;
        }
      }
      if (!closeButton) {
        throw new Error(`No displayed child flyout "${FLYOUT_CLOSE_BUTTON_TEST_ID}" button found`);
      }
      await closeButton.click();
    });
    await this.testSubjects.missingOrFail(GROUPED_NODE_PREVIEW_PANEL_CONTENT_BODY_TEST_ID);
    await this.waitGraphIsLoaded();
  }

  /**
   * Asserts the grouped items show exactly the expected event or alert rows: the action as the
   * title, the first source IP and, when given, the country name.
   */
  async assertGroupedItemsMetadata(
    expected: Array<{ title: string; ip: string; country?: string }>
  ): Promise<void> {
    await this.retry.try(async () => {
      await this.assertGroupedNodePanelIsOpen();
      const groupedItems = await this.testSubjects.findAll(GROUPED_ITEM_TEST_ID);

      const readText = async (item: WebElementWrapper, testSubject: string) => {
        const elements = await item.findAllByTestSubject(testSubject);
        return elements.length > 0 ? (await elements[0].getVisibleText()).trim() : '';
      };

      const actual = [];
      for (const groupedItem of groupedItems) {
        actual.push({
          title:
            (await readText(groupedItem, GROUPED_ITEM_TITLE_TEST_ID_LINK)) ||
            (await readText(groupedItem, GROUPED_ITEM_TITLE_TEST_ID_TEXT)),
          ip: (await readText(groupedItem, GROUPED_ITEM_IP_TEST_ID)).replace(/^IP:\s*/, ''),
          country: await readText(groupedItem, GROUPED_ITEM_GEO_TEST_ID),
        });
      }

      expect(actual.length).to.be(expected.length);
      // Each expected row consumes a distinct actual row, so one correct row cannot satisfy two
      // expectations while another row renders without its metadata.
      const remaining = [...actual];
      for (const { title, ip, country } of expected) {
        const index = remaining.findIndex(
          (item) =>
            item.title === title &&
            item.ip === ip &&
            (country === undefined || item.country.includes(country))
        );
        if (index === -1) {
          throw new Error(
            `No unmatched grouped item with title "${title}", ip "${ip}"${
              country ? `, country "${country}"` : ''
            } in ${JSON.stringify(actual)}`
          );
        }
        remaining.splice(index, 1);
      }
    });
  }

  async assertGroupedItemActorAndTargetValues(
    expectedCount: number,
    actor: string,
    target: string
  ): Promise<void> {
    await this.retry.try(async () => {
      await this.assertGroupedNodePanelIsOpen();
      const groupedItems = await this.testSubjects.findAll(GROUPED_ITEM_TEST_ID);
      expect(groupedItems.length).to.be.greaterThan(0);

      // Count how many grouped items have the specified actor and target
      let matchingCount = 0;
      for (const groupedItem of groupedItems) {
        try {
          const actorElement = await groupedItem.findByTestSubject(GROUPED_ITEM_ACTOR_TEST_ID);
          const targetElement = await groupedItem.findByTestSubject(GROUPED_ITEM_TARGET_TEST_ID);

          const actorText = await actorElement.getVisibleText();
          const targetText = await targetElement.getVisibleText();

          if (actorText.includes(actor) && targetText.includes(target)) {
            matchingCount++;
          }
        } catch (e) {
          // This grouped item might not have actor/target (could be an entity), continue checking others
          continue;
        }
      }

      expect(matchingCount).to.be(expectedCount);
    });
  }
}
