/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  SPOTLIGHT_NODE_TYPES,
  SpotlightCanvas,
  type SpotlightCanvasProps,
} from '../../../pages/risk_landscape/spotlight_canvas';
import { AlertItemNode, AlertsNodeV1, AttacksNode, HeroNodeV1 } from './nodes';
import { SpotlightMinimapV1 } from './minimap';
import { useLayoutV1 } from './use_layout';

const NODE_TYPES = {
  ...SPOTLIGHT_NODE_TYPES,
  hero: HeroNodeV1,
  alerts: AlertsNodeV1,
  attacks: AttacksNode,
  alertItem: AlertItemNode,
};

/** v.1 spotlight: v.0's canvas with v.1's layout, cards and minimap. */
export const SpotlightCanvasV1: React.FC<SpotlightCanvasProps> = (props) => (
  <SpotlightCanvas
    {...props}
    useLayout={useLayoutV1}
    nodeTypes={NODE_TYPES}
    Minimap={SpotlightMinimapV1}
  />
);
