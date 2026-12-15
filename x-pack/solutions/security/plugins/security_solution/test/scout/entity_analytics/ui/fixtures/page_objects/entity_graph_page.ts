/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Locator, ScoutPage } from '@kbn/scout-security';

// Test ids below mirror @kbn/cloud-security-posture-graph `src/components/test_ids.ts` and the
// flyout_v2 entity visualizations section. They are inlined because the Scout fixtures cannot
// depend on the graph package.
const GRAPH_INVESTIGATION_TEST_ID = 'cloudSecurityGraphGraphInvestigation' as const;
const GRAPH_ENTITY_NODE_TEST_ID = `${GRAPH_INVESTIGATION_TEST_ID}EntityNode` as const;
const GRAPH_ENTITY_NODE_AI_SUMMARY_TEST_ID = `${GRAPH_INVESTIGATION_TEST_ID}EntityNodeAiSummary`;
const GRAPH_ENTITY_NODE_AI_SUMMARY_VIEW_DETAILS_TEST_ID = `${GRAPH_INVESTIGATION_TEST_ID}EntityNodeAiSummaryViewDetails`;

// The entity flyout and the graph load their data from the entity store before rendering.
const FLYOUT_READY_TIMEOUT_MS = 30_000;

/**
 * Page object for the graph tool opened from the host entity flyout:
 * host flyout, Visualizations section, graph preview title link, graph tool.
 */
export class EntityGraphPage {
  public readonly hostPanelHeader: Locator;
  public readonly visualizationsSectionHeader: Locator;
  public readonly graphPreviewContent: Locator;
  public readonly graphPreviewTitleLink: Locator;
  public readonly graphInvestigation: Locator;
  /** Entity cards of the graph preview inside the flyout. */
  public readonly previewEntityNodes: Locator;
  /** Entity cards of the graph tool. */
  public readonly entityNodes: Locator;

  constructor(private readonly page: ScoutPage) {
    this.hostPanelHeader = page.testSubj.locator('host-panel-header');
    this.visualizationsSectionHeader = page.testSubj.locator(
      'securitySolutionFlyoutVisualizationsHeader'
    );
    this.graphPreviewContent = page.testSubj.locator('securitySolutionFlyoutGraphPreviewContent');
    this.graphPreviewTitleLink = page.testSubj.locator(
      'securitySolutionFlyoutGraphPreviewTitleLink'
    );
    this.graphInvestigation = page.testSubj.locator(GRAPH_INVESTIGATION_TEST_ID);
    this.previewEntityNodes = this.graphPreviewContent.getByTestId(GRAPH_ENTITY_NODE_TEST_ID);
    // The host flyout, which stays open behind the tool, renders its own graph preview cards.
    this.entityNodes = this.graphInvestigation.getByTestId(GRAPH_ENTITY_NODE_TEST_ID);
  }

  /** The entity card of the entity with the given label. */
  entityNode(label: string): Locator {
    return this.entityNodes.filter({ hasText: label });
  }

  /** The AI summary panel inside the given entity card. */
  aiSummary(card: Locator): Locator {
    return card.getByTestId(GRAPH_ENTITY_NODE_AI_SUMMARY_TEST_ID);
  }

  /** The "View full summary" link inside the given entity card. */
  aiSummaryViewDetailsLink(card: Locator): Locator {
    return card.getByTestId(GRAPH_ENTITY_NODE_AI_SUMMARY_VIEW_DETAILS_TEST_ID);
  }

  /** Opens the host entity flyout directly by URL. */
  async navigateToHostFlyout(entityId: string, hostName: string) {
    const flyout = `(preview:!(),right:(id:host-panel,params:(contextID:host-panel,entityId:'${entityId}',hostName:${hostName},isPreviewMode:!f,scopeId:alerts-page)))`;
    await this.page.gotoApp('security/entity_analytics_home_page', { params: { flyout } });
    await this.hostPanelHeader.waitFor({ state: 'visible', timeout: FLYOUT_READY_TIMEOUT_MS });
  }

  /** Expands the Visualizations section, which is collapsed by default. */
  async expandVisualizations() {
    await this.visualizationsSectionHeader.waitFor({
      state: 'visible',
      timeout: FLYOUT_READY_TIMEOUT_MS,
    });
    await this.visualizationsSectionHeader.click();
    await this.graphPreviewContent.waitFor({ state: 'visible', timeout: FLYOUT_READY_TIMEOUT_MS });
  }

  /** Opens the graph tool from the graph preview title link. */
  async openGraphTool() {
    await this.graphPreviewTitleLink.click();
    await this.graphInvestigation.waitFor({ state: 'visible', timeout: FLYOUT_READY_TIMEOUT_MS });
  }
}
