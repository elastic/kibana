/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { FACT_TYPE_PREFIX } from '../../../../../../common/dreaming';
import { ZOOM_ENTER_RATIO } from '../../discovery_constants';
import { getDiscoveryNodeFillRatioAfterFit } from './use_camera';
import { packTypeLayout } from '../../pack_discovery_layout';

const WIDTH = 800;
const HEIGHT = 600;

describe('getDiscoveryNodeFillRatioAfterFit', () => {
  const layout = packTypeLayout([
    { type: `${FACT_TYPE_PREFIX}query`, count: 12 },
    { type: `${FACT_TYPE_PREFIX}policy`, count: 4 },
  ]);

  const factGroup = layout.groups[0];
  const queryType = layout.groups[0].children.find(
    (node) => node.kind === 'type' && node.type === 'fact.query'
  );

  if (factGroup === undefined || queryType === undefined) {
    throw new Error('layout fixture missing group or query type');
  }

  it('exceeds ZOOM_ENTER_RATIO for group and type nodes after fitBounds padding', () => {
    expect(getDiscoveryNodeFillRatioAfterFit(factGroup, WIDTH, HEIGHT)).toBeGreaterThan(
      ZOOM_ENTER_RATIO
    );
    expect(getDiscoveryNodeFillRatioAfterFit(queryType, WIDTH, HEIGHT)).toBeGreaterThan(
      ZOOM_ENTER_RATIO
    );
  });

  it('stays above ZOOM_ENTER_RATIO across typical viewport sizes', () => {
    const sizes: ReadonlyArray<readonly [number, number]> = [
      [640, 480],
      [1024, 768],
      [1280, 720],
      [900, 900],
    ];
    for (const [width, height] of sizes) {
      expect(getDiscoveryNodeFillRatioAfterFit(factGroup, width, height)).toBeGreaterThan(
        ZOOM_ENTER_RATIO
      );
      expect(getDiscoveryNodeFillRatioAfterFit(queryType, width, height)).toBeGreaterThan(
        ZOOM_ENTER_RATIO
      );
    }
  });
});