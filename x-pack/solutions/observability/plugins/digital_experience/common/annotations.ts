/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Annotations are the markers an application's team puts on its charts: a deployment, an outage, a
 * campaign, a holiday. They are stored by the Observability annotations API
 * (`/api/observability/annotation`), scoped to the application by `service.name`; this module is
 * the application's view of that wire format.
 */

export const ANNOTATIONS_API_PATH = '/api/observability/annotation';

/** Tags every annotation created here, so they can be told from those made elsewhere. */
export const ANNOTATION_SOURCE_TAG = 'digital-experience';

export const ANNOTATION_TYPES = ['deployment', 'outage', 'campaign', 'holiday'] as const;

export type AnnotationType = (typeof ANNOTATION_TYPES)[number];

export const isAnnotationType = (value: unknown): value is AnnotationType =>
  ANNOTATION_TYPES.some((type) => type === value);

/** How the markers of each type are drawn: a colour and an EUI icon. */
export const ANNOTATION_TYPE_STYLES: Readonly<
  Record<AnnotationType, { color: string; icon: string }>
> = {
  deployment: { color: '#6092C0', icon: 'package' },
  outage: { color: '#BD271E', icon: 'warning' },
  campaign: { color: '#9170B8', icon: 'megaphone' },
  holiday: { color: '#54B399', icon: 'calendar' },
};

/** An annotation of one application. A range has an `end`, a point in time has none. */
export interface ApplicationAnnotation {
  id: string;
  title: string;
  description?: string;
  type: AnnotationType;
  /** Epoch milliseconds. */
  start: number;
  /** Epoch milliseconds, after `start`. */
  end?: number;
  serviceName: string;
  environment?: string;
}

/** What the annotations API stores and returns, as far as the application reads it. */
export interface StoredAnnotation {
  id: string;
  '@timestamp': string;
  message: string;
  annotation: { title?: string; type?: string };
  event?: { start?: string; end?: string };
  service?: { name?: string; environment?: string };
}

export interface FindAnnotationsResponse {
  items: StoredAnnotation[];
  total: number;
}

export interface NewAnnotation {
  serviceName: string;
  environment?: string;
  title: string;
  description?: string;
  type: AnnotationType;
  start: number;
  end?: number;
}

const toMs = (timestamp: string | undefined): number | undefined => {
  if (timestamp === undefined) {
    return undefined;
  }
  const ms = Date.parse(timestamp);
  return Number.isFinite(ms) ? ms : undefined;
};

/**
 * The application's annotation of a stored one, or `undefined` when it has no usable time or no
 * application. A stored annotation whose type is not one of `ANNOTATION_TYPES` (made by another
 * tool) reads as a `deployment`, the neutral marker.
 */
export const toApplicationAnnotation = (stored: StoredAnnotation): ApplicationAnnotation | undefined => {
  const start = toMs(stored.event?.start) ?? toMs(stored['@timestamp']);
  const serviceName = stored.service?.name;
  if (start === undefined || !serviceName) {
    return undefined;
  }
  const end = toMs(stored.event?.end);
  const title = stored.annotation.title || stored.message;
  return {
    id: stored.id,
    title,
    ...(stored.message && stored.message !== title ? { description: stored.message } : {}),
    type: isAnnotationType(stored.annotation.type) ? stored.annotation.type : 'deployment',
    start,
    ...(end !== undefined && end > start ? { end } : {}),
    serviceName,
    ...(stored.service?.environment ? { environment: stored.service.environment } : {}),
  };
};

/** The annotations of the application, earliest first. */
export const toApplicationAnnotations = (
  stored: readonly StoredAnnotation[]
): ApplicationAnnotation[] =>
  stored
    .flatMap((item) => toApplicationAnnotation(item) ?? [])
    .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));

/** The request body of the annotations API for a new annotation. */
export const toCreateAnnotationBody = ({
  serviceName,
  environment,
  title,
  description,
  type,
  start,
  end,
}: NewAnnotation) => {
  const { color, icon } = ANNOTATION_TYPE_STYLES[type];
  const isRange = end !== undefined && end > start;
  return {
    '@timestamp': new Date(start).toISOString(),
    message: description?.trim() || title,
    annotation: {
      title,
      type,
      style: {
        color,
        icon,
        line: { width: 2, style: 'dashed' as const },
        ...(isRange ? { rect: { fill: 'inside' as const } } : {}),
      },
    },
    ...(isRange ? { event: { start: new Date(start).toISOString(), end: new Date(end).toISOString() } } : {}),
    tags: [ANNOTATION_SOURCE_TAG],
    service: { name: serviceName, ...(environment ? { environment } : {}) },
  };
};

/** Whether the annotation's title and range are fit to store. */
export const validateNewAnnotation = ({ title, start, end }: Pick<NewAnnotation, 'title' | 'start' | 'end'>):
  | 'titleRequired'
  | 'invalidStart'
  | 'endBeforeStart'
  | undefined => {
  if (!title.trim()) {
    return 'titleRequired';
  }
  if (!Number.isFinite(start)) {
    return 'invalidStart';
  }
  if (end !== undefined && !(end > start)) {
    return 'endBeforeStart';
  }
  return undefined;
};
