/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UseEuiTheme } from '@elastic/eui';
import type { JourneyNode } from './journey_layout';

/**
 * The kind of a node as the chart tells it apart: what it is, that it stands for others, where
 * sessions ended or started, or where the chart stops showing them.
 */
export type JourneyKind =
  | 'page'
  | 'click'
  | 'action'
  | 'other'
  | 'exit'
  | 'entry'
  | 'continues'
  | 'cutOff';

export const getJourneyKind = ({
  type = 'page',
  isOther,
  boundary,
  limit,
}: JourneyNode): JourneyKind => (isOther ? 'other' : (boundary ?? limit ?? type));

/**
 * The color of a kind of node, which a card shows on its edge and meter and the links that leave it
 * take. They are series colors that stay apart in both themes, so a page, a click and an action can
 * be told apart without reading them.
 */
export const getJourneyKindColor = (
  kind: JourneyKind,
  { euiTheme }: Pick<UseEuiTheme, 'euiTheme'>
): string => {
  switch (kind) {
    case 'click':
      return euiTheme.colors.vis.euiColorVis4;
    case 'action':
      return euiTheme.colors.vis.euiColorVis8;
    case 'other':
      return euiTheme.colors.mediumShade;
    case 'exit':
      return euiTheme.colors.vis.euiColorVis6;
    case 'entry':
      return euiTheme.colors.vis.euiColorVis0;
    case 'continues':
      return euiTheme.colors.darkShade;
    case 'cutOff':
      return euiTheme.colors.warning;
    default:
      return euiTheme.colors.vis.euiColorVis2;
  }
};
