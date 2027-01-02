/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const testSubjectIds = {
  EVENTS_TABLE_ROW_CSS_SELECTOR: '[data-test-subj="events-viewer-panel"] .euiDataGridRow',
  VISUALIZATIONS_SECTION_HEADER_TEST_ID: 'securitySolutionFlyoutVisualizationsHeader',
  VISUALIZATIONS_SECTION_CONTENT_TEST_ID: 'securitySolutionFlyoutVisualizationsContent',
  GRAPH_PREVIEW_TEST_ID: 'securitySolutionFlyoutGraphPreview',
  GRAPH_PREVIEW_CONTENT_TEST_ID: 'securitySolutionFlyoutGraphPreviewContent',
  GRAPH_PREVIEW_LOADING_TEST_ID: 'securitySolutionFlyoutGraphPreviewLoading',
  GRAPH_PREVIEW_TITLE_LINK_TEST_ID: 'securitySolutionFlyoutGraphPreviewTitleLink',
  NODE_EXPAND_BUTTON_TEST_ID: 'cloudSecurityGraphNodeExpandButton',
  GRAPH_INVESTIGATION_TEST_ID: 'cloudSecurityGraphGraphInvestigation',
  GRAPH_GROUPED_NODE_TEST_ID: 'event-node-stacked-shape',
  GRAPH_NODE_EXPAND_POPOVER_TEST_ID: 'cloudSecurityGraphGraphInvestigationGraphNodeExpandPopover',
  GRAPH_NODE_POPOVER_EXPLORE_RELATED_TEST_ID:
    'cloudSecurityGraphGraphInvestigationExploreRelatedEntities',
  GRAPH_NODE_POPOVER_SHOW_ACTIONS_BY_TEST_ID:
    'cloudSecurityGraphGraphInvestigationShowActionsByEntity',
  GRAPH_NODE_POPOVER_SHOW_ACTIONS_ON_TEST_ID:
    'cloudSecurityGraphGraphInvestigationShowActionsOnEntity',
  GRAPH_NODE_POPOVER_SHOW_ENTITY_DETAILS_ITEM_ID:
    'cloudSecurityGraphGraphInvestigationShowEntityDetails',
  GRAPH_NODE_POPOVER_SHOW_GROUPED_ENTITIES_ITEM_ID:
    'cloudSecurityGraphGraphInvestigationShowGroupedEntities',
  GRAPH_NODE_POPOVER_SHOW_ENTITY_RELATIONSHIPS_ITEM_ID:
    'cloudSecurityGraphGraphInvestigationShowEntityRelationships',
  GRAPH_EVENT_EXPAND_POPOVER_TEST_ID: 'cloudSecurityGraphGraphInvestigationGraphEventExpandPopover',
  GRAPH_EVENT_EXPAND_POPOVER_SHOW_EVENTS_WITH_THIS_ACTION_ITEM_ID:
    'cloudSecurityGraphGraphInvestigationShowEventsWithThisAction',
  GRAPH_EVENT_EXPAND_POPOVER_SHOW_EVENT_DETAILS_ITEM_ID:
    'cloudSecurityGraphGraphInvestigationShowEventDetails',
  GRAPH_ACTIONS_TOGGLE_SEARCH_ID: 'cloudSecurityGraphGraphInvestigationToggleSearch',
  GRAPH_ACTIONS_INVESTIGATE_IN_TIMELINE_ID:
    'cloudSecurityGraphGraphInvestigationInvestigateInTimeline',
  ALERT_TABLE_ROW_CSS_SELECTOR: '[data-test-subj="alertsTableIsLoaded"] .euiDataGridRow',
  GRAPH_CONTROL_FIT_TO_VIEW_TEST_ID: 'cloudSecurityGraphGraphInvestigationFitView',
  GRAPH_IPS_TEXT_ID: 'cloudSecurityGraphGraphInvestigationIpsText',
  GRAPH_IPS_PLUS_COUNT_BUTTON_ID: 'cloudSecurityGraphGraphInvestigationIpsPlusCountButton',
  GRAPH_IPS_POPOVER_ID: 'cloudSecurityGraphGraphInvestigationIpsPopover',
  GRAPH_IPS_POPOVER_CONTENT_ID: 'cloudSecurityGraphGraphInvestigationIpsPopoverContent',
  GRAPH_IPS_POPOVER_IP_ID: 'cloudSecurityGraphGraphInvestigationIpsPopoverId',
  GRAPH_IPS_POPOVER_IP_LINK_ID: 'cloudSecurityGraphGraphInvestigationIpsPopoverIpLink',
  GENERIC_ENTITY_PANEL_HEADER_TEST_ID: 'generic-panel-header',
  HOST_PANEL_HEADER_TEST_ID: 'host-panel-header',
  USER_PANEL_HEADER_TEST_ID: 'user-panel-header',
  SERVICE_PANEL_HEADER_TEST_ID: 'service-panel-header',
  GROUPED_ITEM_TEST_ID: 'GraphGroupedNodePreviewPanelGroupedItem',
  GRAPH_ENTITY_NODE_TEST_ID: 'cloudSecurityGraphGraphInvestigationEntityNode',
  GRAPH_NODE_ENTITY_DETAILS_ID: 'cloudSecurityGraphGraphInvestigationEntityNodeDetails',
  GRAPH_NODE_ENTITY_AI_SUMMARY_ID: 'cloudSecurityGraphGraphInvestigationEntityNodeAiSummary',
  GRAPH_NODE_ENTITY_AI_SUMMARY_VIEW_DETAILS_ID:
    'cloudSecurityGraphGraphInvestigationEntityNodeAiSummaryViewDetails',
  GRAPH_ENTITY_NODE_BADGES_ROW_ID: 'cloudSecurityGraphGraphInvestigationEntityNodeBadgesRow',
  GRAPH_ENTITY_NODE_TYPE_BADGE_ID: 'cloudSecurityGraphGraphInvestigationEntityNodeTypeBadge',
  GRAPH_ENTITY_NODE_SOURCE_BADGE_ID: 'cloudSecurityGraphGraphInvestigationEntityNodeSourceBadge',
  GRAPH_ENTITY_NODE_RISK_LEVEL_BADGE_ID:
    'cloudSecurityGraphGraphInvestigationEntityNodeRiskLevelBadge',
  GRAPH_ENTITY_NODE_RISK_BADGE_ID: 'cloudSecurityGraphGraphInvestigationEntityNodeRiskBadge',
  GRAPH_ENTITY_NODE_RISK_SCORE_SECTION_ID:
    'cloudSecurityGraphGraphInvestigationEntityNodeRiskScoreSection',
  GRAPH_ENTITY_NODE_RISK_SCORE_ID: 'cloudSecurityGraphGraphInvestigationEntityNodeRiskScore',
  GRAPH_ENTITY_NODE_RISK_SCORE_CHANGE_ID:
    'cloudSecurityGraphGraphInvestigationEntityNodeRiskScoreChange',
  GRAPH_NODE_ENTITY_TAG_TEXT_ID: 'cloudSecurityGraphGraphInvestigationTagText',
  GRAPH_NODE_ENTITY_TAG_COUNT_ID: 'cloudSecurityGraphGraphInvestigationTagCount',
  GROUPED_ITEM_TITLE_TEST_ID_LINK: 'GraphGroupedNodePreviewPanelGroupedItemTitleLink',
  GROUPED_ITEM_TITLE_TEST_ID_TEXT: 'GraphGroupedNodePreviewPanelGroupedItemTitleText',
  GROUPED_ITEM_ACTOR_TEST_ID: 'GraphGroupedNodePreviewPanelGroupedItemActor',
  GROUPED_ITEM_TARGET_TEST_ID: 'GraphGroupedNodePreviewPanelGroupedItemTarget',
  GROUPED_ITEM_IP_TEST_ID: 'GraphGroupedNodePreviewPanelGroupedItemIp',
  GROUPED_ITEM_GEO_TEST_ID: 'GraphGroupedNodePreviewPanelGroupedItemGeo',
  GROUPED_ITEM_ACTIONS_POPOVER_PANEL_TEST_ID:
    'GraphGroupedNodePreviewPanelGroupedItemActionsPopoverPanel',
  GROUPED_NODE_PREVIEW_PANEL_CONTENT_BODY_TEST_ID: 'GraphGroupedNodePreviewPanelContentBody',
  CHILD_DOCUMENT_FLYOUT_TEST_ID: 'securitySolutionFlyoutChildDocumentFlyout',
  NETWORK_FLYOUT_HEADER_TEXT_TEST_ID: 'network-details-flyout-headerText',
  FLYOUT_CLOSE_BUTTON_TEST_ID: 'euiFlyoutCloseButton',
};
