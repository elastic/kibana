/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EventType } from '@rrweb/types';
import type { ReplayEvent, ReplayMarker } from '../types';

type AnnotationEvent = Extract<ReplayEvent, { type: EventType.Annotation }>;

export const isAnnotationEvent = (event: ReplayEvent): event is AnnotationEvent =>
  event.type === EventType.Annotation;

/**
 * The timeline markers the recorder flagged with `addAnnotation({ type: 'timelineMarker' })`.
 * Captions are not markers: they show over the recording while it plays.
 */
export const deriveAnnotationMarkers = (events: readonly ReplayEvent[]): ReplayMarker[] =>
  events.flatMap((event, position): ReplayMarker[] =>
    isAnnotationEvent(event) && event.data.type === 'timelineMarker' && event.data.text
      ? [
          {
            id: `annotation-${event.timestamp}-${position}`,
            kind: 'annotation',
            timestamp: event.timestamp,
            label: event.data.text,
          },
        ]
      : []
  );

/**
 * The caption a `caption` annotation sets, or `undefined` when it clears the caption (the recorder
 * sends `null` or `false` for that). Events of any other kind are not captions.
 */
export const captionTextOf = (event: ReplayEvent): string | undefined =>
  isAnnotationEvent(event) && event.data.type === 'caption' && event.data.text
    ? event.data.text
    : undefined;
