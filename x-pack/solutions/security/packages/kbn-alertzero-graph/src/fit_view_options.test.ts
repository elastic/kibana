/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getFitAllOptions, getInitialFitOptions } from './fit_view_options';

const nodeIds = ['a', 'b', 'c'];

describe('getFitAllOptions', () => {
  it('fits every node and caps only a static canvas', () => {
    expect(getFitAllOptions(true)).toEqual({ duration: 200 });
    expect(getFitAllOptions(false)).toEqual({ duration: 200, maxZoom: 0.85 });
  });
});

describe('getInitialFitOptions', () => {
  it('equals the fit-all options without an initial subset or zoom cap', () => {
    expect(getInitialFitOptions({ interactive: true, nodeIds })).toEqual(getFitAllOptions(true));
    expect(getInitialFitOptions({ interactive: false, nodeIds })).toEqual(getFitAllOptions(false));
    expect(getInitialFitOptions({ interactive: true, nodeIds, initialFitNodeIds: [] })).toEqual(
      getFitAllOptions(true)
    );
  });

  it('centers on the given nodes and caps the zoom', () => {
    expect(
      getInitialFitOptions({
        interactive: true,
        nodeIds,
        initialFitNodeIds: ['b', 'a'],
        initialMaxZoom: 0.6,
      })
    ).toEqual({ duration: 200, nodes: [{ id: 'b' }, { id: 'a' }], maxZoom: 0.6 });
  });

  it('drops ids that are not in the graph and fits every node when none is left', () => {
    expect(
      getInitialFitOptions({ interactive: true, nodeIds, initialFitNodeIds: ['a', 'ghost'] })
    ).toEqual({ duration: 200, nodes: [{ id: 'a' }] });
    expect(
      getInitialFitOptions({
        interactive: true,
        nodeIds,
        initialFitNodeIds: ['ghost'],
        initialMaxZoom: 0.6,
      })
    ).toEqual({ duration: 200, maxZoom: 0.6 });
  });

  it('never raises the zoom cap of a static canvas', () => {
    expect(getInitialFitOptions({ interactive: false, nodeIds, initialMaxZoom: 0.6 }).maxZoom).toBe(
      0.6
    );
    expect(getInitialFitOptions({ interactive: false, nodeIds, initialMaxZoom: 1 }).maxZoom).toBe(
      0.85
    );
  });
});
