/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FitViewOptions } from '@xyflow/react';

const FIT_VIEW_OPTIONS: FitViewOptions = { duration: 200 };
const STATIC_FIT_VIEW_OPTIONS: FitViewOptions = { ...FIT_VIEW_OPTIONS, maxZoom: 0.85 };

/** The options that fit EVERY node: used by the "fit view" control and, without an initial subset, on mount. */
export const getFitAllOptions = (interactive: boolean): FitViewOptions =>
  interactive ? FIT_VIEW_OPTIONS : STATIC_FIT_VIEW_OPTIONS;

interface InitialFitParams {
  interactive: boolean;
  /** Ids of the nodes the canvas currently holds. */
  nodeIds: readonly string[];
  initialFitNodeIds?: readonly string[];
  initialMaxZoom?: number;
}

/**
 * The options of the INITIAL fit (on mount and when the node ids change). With no `initialFitNodeIds`
 * (or none of them in the graph) and no `initialMaxZoom` they are exactly the fit-all options; otherwise
 * the view is centered on the given nodes that exist and its zoom is capped at `initialMaxZoom`.
 */
export const getInitialFitOptions = ({
  interactive,
  nodeIds,
  initialFitNodeIds,
  initialMaxZoom,
}: InitialFitParams): FitViewOptions => {
  const fitAll = getFitAllOptions(interactive);
  const known = new Set(nodeIds);
  const subset = (initialFitNodeIds ?? []).filter((id) => known.has(id));
  const zoomCaps = [fitAll.maxZoom, initialMaxZoom].filter(
    (zoom): zoom is number => zoom !== undefined
  );
  const maxZoom = zoomCaps.length > 0 ? Math.min(...zoomCaps) : undefined;

  return {
    ...fitAll,
    ...(subset.length > 0 ? { nodes: subset.map((id) => ({ id })) } : {}),
    ...(maxZoom !== undefined ? { maxZoom } : {}),
  };
};
