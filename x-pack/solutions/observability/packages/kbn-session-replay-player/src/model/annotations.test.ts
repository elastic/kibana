/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toReplayEvent, T0 } from '../test_helpers/replay_events';
import { captionTextOf, deriveAnnotationMarkers, isAnnotationEvent } from './annotations';
import { deriveReplayMarkers } from './derive_markers';
import { withDefaultMarkerStyles, DEFAULT_ANNOTATION_STYLE } from './marker_default_styles';

const annotation = (timestamp: number, data: unknown) =>
  toReplayEvent({ type: 8, timestamp, data });

describe('annotations', () => {
  it('derives a marker for each timeline marker annotation, in recording order', () => {
    const markers = deriveAnnotationMarkers([
      annotation(T0 + 1_000, { type: 'timelineMarker', text: 'Rage click on Pay now' }),
      annotation(T0 + 2_000, { type: 'caption', text: 'Payment API returned 502' }),
      annotation(T0 + 3_000, { type: 'timelineMarker', text: 'Payment succeeded' }),
    ]);

    expect(markers.map(({ kind, timestamp, label }) => [kind, timestamp, label])).toEqual([
      ['annotation', T0 + 1_000, 'Rage click on Pay now'],
      ['annotation', T0 + 3_000, 'Payment succeeded'],
    ]);
  });

  it('gives markers at the same time distinct ids', () => {
    const markers = deriveAnnotationMarkers([
      annotation(T0, { type: 'timelineMarker', text: 'a' }),
      annotation(T0, { type: 'timelineMarker', text: 'b' }),
    ]);

    expect(new Set(markers.map(({ id }) => id)).size).toBe(2);
  });

  it('ignores a marker without text and events that are not annotations', () => {
    expect(
      deriveAnnotationMarkers([annotation(T0, { type: 'timelineMarker', text: '' })])
    ).toEqual([]);
    expect(deriveAnnotationMarkers([])).toEqual([]);
  });

  it('reads a caption, and nothing from a cleared caption or another kind of annotation', () => {
    expect(captionTextOf(annotation(T0, { type: 'caption', text: 'Hello' }))).toBe('Hello');
    expect(captionTextOf(annotation(T0, { type: 'caption', text: null }))).toBeUndefined();
    expect(captionTextOf(annotation(T0, { type: 'caption', text: false }))).toBeUndefined();
    expect(captionTextOf(annotation(T0, { type: 'timelineMarker', text: 'x' }))).toBeUndefined();
  });

  it('recognises annotation events by type', () => {
    expect(isAnnotationEvent(annotation(T0, { type: 'caption', text: 'x' }))).toBe(true);
  });

  it('is included in the markers derived from a recording', () => {
    const kinds = deriveReplayMarkers([
      annotation(T0, { type: 'timelineMarker', text: 'x' }),
    ]).map(({ kind }) => kind);

    expect(kinds).toEqual(['annotation']);
  });

  it('puts the host styles over the defaults of the annotation kind', () => {
    expect(withDefaultMarkerStyles(undefined).annotation).toBe(DEFAULT_ANNOTATION_STYLE);
    expect(withDefaultMarkerStyles({ annotation: { icon: 'bell' } }).annotation).toEqual({
      icon: 'bell',
    });
    expect(withDefaultMarkerStyles({ click: { size: 's' } })).toEqual({
      annotation: DEFAULT_ANNOTATION_STYLE,
      click: { size: 's' },
    });
  });
});
