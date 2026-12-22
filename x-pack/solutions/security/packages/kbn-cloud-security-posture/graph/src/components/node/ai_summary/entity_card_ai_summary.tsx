/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { EntityNodeViewModel, NodeToolbarItem } from '../../types';
import { GRAPH_NODE_POPOVER_SHOW_ENTITY_DETAILS_ITEM_ID } from '../../test_ids';
import { EntityAiSummary } from './entity_ai_summary';
import { getDisplayedAiSummary } from './get_displayed_ai_summary';

interface EntityCardAiSummaryProps {
  node: Pick<EntityNodeViewModel, 'interactive' | 'count' | 'documentsData'>;
  /** The card's toolbar items; "View full summary" reuses the show-entity-details one. */
  toolbarItems: NodeToolbarItem[];
}

/**
 * The AI summary panel of an entity card. Renders nothing unless the card shows it (interactive,
 * single node with a persisted summary); the link is omitted when the show-entity-details
 * action is missing or disabled.
 */
export const EntityCardAiSummary: React.FC<EntityCardAiSummaryProps> = ({ node, toolbarItems }) => {
  const aiSummary = getDisplayedAiSummary(node);
  if (!aiSummary) return null;

  const showDetailsItem = toolbarItems.find(
    ({ testSubject }) => testSubject === GRAPH_NODE_POPOVER_SHOW_ENTITY_DETAILS_ITEM_ID
  );
  const onViewDetails =
    showDetailsItem && !showDetailsItem.disabled ? showDetailsItem.onClick : undefined;

  return <EntityAiSummary summary={aiSummary} onViewDetails={onViewDetails} />;
};
