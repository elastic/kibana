/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useEuiTheme } from '@elastic/eui';

/**
 * One colour per source, assigned in the order the sources are given and cycling through the
 * palette, so the same list always gives the same colours. Sources are sorted first, so the colour
 * of a source does not depend on which one was seen first.
 */
export const assignSourceColors = (
  sources: readonly string[],
  palette: readonly string[]
): Map<string, string> => {
  const colors = new Map<string, string>();
  [...new Set(sources)]
    .sort((a, b) => a.localeCompare(b))
    .forEach((source, index) => colors.set(source, palette[index % palette.length]));
  return colors;
};

/** The colours of the given sources, from the EUI visualisation palette. */
export const useSourceColors = (sources: readonly string[]): Map<string, string> => {
  const { euiTheme } = useEuiTheme();
  const vis = euiTheme.colors.vis;
  const key = [...new Set(sources)].sort().join('\u0000');
  return useMemo(
    () =>
      assignSourceColors(key ? key.split('\u0000') : [], [
        vis.euiColorVis0,
        vis.euiColorVis1,
        vis.euiColorVis2,
        vis.euiColorVis3,
        vis.euiColorVis4,
        vis.euiColorVis5,
        vis.euiColorVis6,
        vis.euiColorVis7,
        vis.euiColorVis8,
        vis.euiColorVis9,
      ]),
    [key, vis]
  );
};
