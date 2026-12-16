/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EuiThemeComputed } from '@elastic/eui';
import { range, sortBy } from 'lodash';
import type { MobileReleaseRow } from '../../../../../common/types/mobile';

type VisColors = EuiThemeComputed['colors']['vis'];

const categoricalColors = (vis: VisColors): string[] => [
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
];

/**
 * A colour per release, by its rank among every release so it keeps it when filtered. Ranks a
 * palette apart share a colour, so of two shown together the better ranked keeps it, and the other,
 * as a release the ranking misses (e.g. while the OS changes), takes one no shown release has.
 */
export const getReleaseColors = (
  releases: readonly MobileReleaseRow[],
  vis: VisColors,
  rankedReleases: readonly string[] = []
): Map<string, string> => {
  const palette = categoricalColors(vis);
  const named = releases.filter(({ isOther }) => !isOther).map(({ release }) => release);
  const rankOf = (release: string) => rankedReleases.indexOf(release);
  const colorIndexes = new Map<string, number>();
  sortBy(
    named.filter((release) => rankOf(release) >= 0),
    rankOf
  ).forEach((release) => {
    const index = rankOf(release) % palette.length;
    if (![...colorIndexes.values()].includes(index)) {
      colorIndexes.set(release, index);
    }
  });
  const taken = new Set(colorIndexes.values());
  const free = range(palette.length).filter((index) => !taken.has(index));
  const colors = new Map<string, string>();
  named.forEach((release) => {
    // More releases than colours share them, once none is free.
    const index =
      colorIndexes.get(release) ?? free.shift() ?? Math.max(rankOf(release), 0) % palette.length;
    colors.set(release, palette[index]);
  });
  releases
    .filter(({ isOther }) => isOther)
    .forEach(({ release }) => colors.set(release, vis.euiColorVisGrey2));
  return colors;
};
