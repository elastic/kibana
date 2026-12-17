/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createContext } from 'react';
import type { TrailNode } from '@kbn/alertzero-common';

export interface TrailPanelContextValue {
  /** Asks the graph to show the inline panel of a node, replacing the one that is open. */
  openPanel: (nodeId: string) => void;
  /** The id of the node whose panel is open. */
  openNodeId?: string;
}

/**
 * How a card asks to open the inline panel of the graph. Unset outside a graph: a card then is a
 * plain card.
 */
export const TrailPanelContext = createContext<TrailPanelContextValue | undefined>(undefined);

/**
 * True for a node that has something to show in a panel, the one rule for it: the evidence of a run;
 * an Investigation with a stored summary, entities or recorded events. An unavailable node never has
 * one (its card already says why).
 */
export const hasTrailPanel = (node: TrailNode): boolean => {
  if (node.status === 'unavailable') return false;
  switch (node.type) {
    case 'evidence':
      return true;
    case 'investigation': {
      const { summary, entities, activity } = node.details;
      return Boolean(summary) || (entities?.length ?? 0) > 0 || (activity?.eventCount ?? 0) > 0;
    }
    default:
      return false;
  }
};
