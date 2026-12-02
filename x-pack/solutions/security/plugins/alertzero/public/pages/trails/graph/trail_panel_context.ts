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
 * True for a node that has a panel to open: the evidence of a run, unless it is unavailable (it has no
 * content to show, and its card already says why).
 */
export const hasTrailPanel = (node: TrailNode): boolean =>
  node.type === 'evidence' && node.status !== 'unavailable';
