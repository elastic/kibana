/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { euiPaletteColorBlind, euiPaletteCool, euiPaletteForStatus } from '@elastic/eui';
import type {
  ReplayMarker,
  ReplayMarkerPlacement,
  ReplayMarkerShape,
  ReplayMarkerStyles,
  ReplayMarkerSize,
} from '../..';
import { deriveReplayMarkers } from '../..';
import { FIXTURES, ReplayStory } from './story_data';
import type { ReplayStoryProps } from './story_data';

/** Palettes a host could pass; the first is the one the session timeline colours its pages with. */
export const SEGMENT_PALETTES = {
  'Color-blind (as the session timeline)': euiPaletteColorBlind({ rotations: 2 }),
  Status: euiPaletteForStatus(5),
  Cool: euiPaletteCool(6),
  'None (solid colour)': undefined,
} as const;

export type SegmentPaletteName = keyof typeof SEGMENT_PALETTES;

export const SEGMENT_PLACEMENTS: readonly ReplayMarkerPlacement[] = ['below', 'above', 'behind'];
export const SEGMENT_SHAPES: readonly ReplayMarkerShape[] = ['square', 'dot', 'tick'];
export const SEGMENT_SIZES: readonly ReplayMarkerSize[] = ['xxs', 'xs', 's', 'm', 'l'];
export const SEGMENT_ICONS = ['document', 'documentation', 'pin', 'dot', 'none'] as const;
export const SEGMENT_CLUSTER_ICONS = ['documents', 'document', 'pin', 'none'] as const;

export interface SegmentMarkersArgs extends Omit<ReplayStoryProps, 'events' | 'markers'> {
  splitsLine: boolean;
  breakOffsetPx: number;
  placement: ReplayMarkerPlacement;
  /** Pixels from the seekbar, for pages above or below it. */
  placementOffsetPx: number;
  shape: ReplayMarkerShape;
  /** Size of the page markers that are not icons. */
  size: ReplayMarkerSize;
  /** Where the clicks and errors sit. */
  eventPlacement: ReplayMarkerPlacement;
  eventPlacementOffsetPx: number;
  eventShape: ReplayMarkerShape;
  eventSize: ReplayMarkerSize;
  palette: SegmentPaletteName;
  /** Used by every page marker when there is no palette. */
  color: string;
  icon: (typeof SEGMENT_ICONS)[number];
  clusterIcon: (typeof SEGMENT_CLUSTER_ICONS)[number];
  /** Empty means the last colour of the palette. */
  clusterColor: string;
}

export const SEGMENT_MARKERS_DEFAULTS: Omit<SegmentMarkersArgs, 'events'> = {
  splitsLine: true,
  breakOffsetPx: 1,
  placement: 'below',
  placementOffsetPx: 12,
  shape: 'square',
  size: 'xs',
  eventPlacement: 'below',
  eventPlacementOffsetPx: 8,
  eventShape: 'square',
  eventSize: 'xxs',
  palette: 'Color-blind (as the session timeline)',
  color: '#6092C0',
  icon: 'document',
  clusterIcon: 'documents',
  clusterColor: '',
  withMeta: true,
};

/** The pages of a one-minute visit; three of them follow each other within a second and merge. */
const PAGES: ReadonlyArray<{ offsetMs: number; label: string }> = [
  { offsetMs: 0, label: '/search' },
  { offsetMs: 11_000, label: '/' },
  { offsetMs: 19_000, label: '/products/hydration-vest' },
  { offsetMs: 31_000, label: '/cart' },
  { offsetMs: 31_300, label: '/checkout' },
  { offsetMs: 31_600, label: '/checkout/confirm' },
  { offsetMs: 37_000, label: '/orders' },
];

const ERRORS: ReadonlyArray<{ offsetMs: number; label: string }> = [
  { offsetMs: 24_300, label: 'POST /api/orders 500' },
];

const markersFor = (events: ReplayStoryProps['events']): ReplayMarker[] => {
  const start = events[0].timestamp;
  return [
    ...deriveReplayMarkers(events).filter(({ kind }) => kind === 'click'),
    ...PAGES.map(({ offsetMs, label }, index) => ({
      id: `page-${index}`,
      kind: 'navigation' as const,
      timestamp: start + offsetMs,
      label,
    })),
    ...ERRORS.map(({ offsetMs, label }, index) => ({
      id: `error-${index}`,
      kind: 'error' as const,
      timestamp: start + offsetMs,
      label,
    })),
  ];
};

const orUndefined = <T extends string>(value: T | 'none'): T | undefined =>
  value === 'none' ? undefined : value;

type StyleArgs = Pick<
  SegmentMarkersArgs,
  | 'splitsLine'
  | 'breakOffsetPx'
  | 'placement'
  | 'placementOffsetPx'
  | 'shape'
  | 'size'
  | 'eventPlacement'
  | 'eventPlacementOffsetPx'
  | 'eventShape'
  | 'eventSize'
  | 'palette'
  | 'color'
  | 'icon'
  | 'clusterIcon'
  | 'clusterColor'
>;

/** The styles a host would pass: the pages divide the seekbar, the events only take a look. */
const markerStylesFor = (args: StyleArgs): ReplayMarkerStyles => {
  const eventStyle = {
    placement: args.eventPlacement,
    placementOffsetPx: args.eventPlacementOffsetPx,
    shape: args.eventShape,
    size: args.eventSize,
  };
  return {
    navigation: {
      splitsLine: args.splitsLine,
      breakOffsetPx: args.breakOffsetPx,
      placement: args.placement,
      placementOffsetPx: args.placementOffsetPx,
      shape: args.shape,
      size: args.size,
      palette: SEGMENT_PALETTES[args.palette],
      color: args.color,
      icon: orUndefined(args.icon),
      clusterIcon: orUndefined(args.clusterIcon),
      clusterColor: args.clusterColor || undefined,
    },
    click: eventStyle,
    error: eventStyle,
  };
};

/**
 * The player with page markers styled from the story's controls: dividing the seekbar into
 * segments, coloured from a palette, placed above, below or behind the line.
 */
export const SegmentMarkersStory = ({
  splitsLine,
  breakOffsetPx,
  placement,
  placementOffsetPx,
  shape,
  size,
  eventPlacement,
  eventPlacementOffsetPx,
  eventShape,
  eventSize,
  palette,
  color,
  icon,
  clusterIcon,
  clusterColor,
  ...props
}: SegmentMarkersArgs) => {
  const events = FIXTURES.idleTailVaried;
  const markers = useMemo(() => markersFor(events), [events]);
  const markerStyles = markerStylesFor({
    splitsLine,
    breakOffsetPx,
    placement,
    placementOffsetPx,
    shape,
    size,
    eventPlacement,
    eventPlacementOffsetPx,
    eventShape,
    eventSize,
    palette,
    color,
    icon,
    clusterIcon,
    clusterColor,
  });

  return <ReplayStory {...props} events={events} markers={markers} markerStyles={markerStyles} />;
};
