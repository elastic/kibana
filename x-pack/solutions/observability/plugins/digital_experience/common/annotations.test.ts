/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ANNOTATION_SOURCE_TAG,
  toApplicationAnnotation,
  toApplicationAnnotations,
  toCreateAnnotationBody,
  validateNewAnnotation,
} from './annotations';
import type { StoredAnnotation } from './annotations';

const stored = (overrides: Partial<StoredAnnotation> = {}): StoredAnnotation => ({
  id: 'a1',
  '@timestamp': '2026-12-11T07:00:00.000Z',
  message: 'Payment provider degraded',
  annotation: { title: 'Payment outage', type: 'outage' },
  service: { name: 'checkout-web' },
  ...overrides,
});

describe('toApplicationAnnotation', () => {
  it('maps a point annotation, keeping the message as the description when it differs from the title', () => {
    expect(toApplicationAnnotation(stored())).toEqual({
      id: 'a1',
      title: 'Payment outage',
      description: 'Payment provider degraded',
      type: 'outage',
      start: Date.parse('2026-12-11T07:00:00.000Z'),
      serviceName: 'checkout-web',
    });
  });

  it('maps a range from the event start and end, and the environment', () => {
    const annotation = toApplicationAnnotation(
      stored({
        event: { start: '2026-12-11T07:10:00.000Z', end: '2026-12-11T07:30:00.000Z' },
        service: { name: 'checkout-web', environment: 'production' },
      })
    );

    expect(annotation).toMatchObject({
      start: Date.parse('2026-12-11T07:10:00.000Z'),
      end: Date.parse('2026-12-11T07:30:00.000Z'),
      environment: 'production',
    });
  });

  it('drops an end that is not after the start, so the marker stays a point', () => {
    expect(
      toApplicationAnnotation(
        stored({ event: { start: '2026-12-11T07:10:00.000Z', end: '2026-12-11T07:10:00.000Z' } })
      )?.end
    ).toBeUndefined();
  });

  it('falls back to the message for a missing title and has no description then', () => {
    const annotation = toApplicationAnnotation(stored({ annotation: { type: 'outage' } }));

    expect(annotation?.title).toBe('Payment provider degraded');
    expect(annotation?.description).toBeUndefined();
  });

  it('reads an unknown type as a deployment', () => {
    expect(toApplicationAnnotation(stored({ annotation: { title: 't', type: 'line' } }))?.type).toBe(
      'deployment'
    );
  });

  it('leaves out an annotation with no usable time or no application', () => {
    expect(toApplicationAnnotation(stored({ '@timestamp': 'not a date' }))).toBeUndefined();
    expect(toApplicationAnnotation(stored({ service: {} }))).toBeUndefined();
  });
});

describe('toApplicationAnnotations', () => {
  it('orders by start and skips what cannot be shown', () => {
    const result = toApplicationAnnotations([
      stored({ id: 'late', '@timestamp': '2026-12-11T09:00:00.000Z' }),
      stored({ id: 'broken', service: undefined }),
      stored({ id: 'early', '@timestamp': '2026-12-11T05:00:00.000Z' }),
    ]);

    expect(result.map(({ id }) => id)).toEqual(['early', 'late']);
  });
});

describe('toCreateAnnotationBody', () => {
  const base = {
    serviceName: 'checkout-web',
    title: 'Deployed v2.4.1',
    type: 'deployment' as const,
    start: Date.parse('2026-12-11T06:00:00.000Z'),
  };

  it('writes a point in time with the application, the type style and the source tag', () => {
    const body = toCreateAnnotationBody(base);

    expect(body).toMatchObject({
      '@timestamp': '2026-12-11T06:00:00.000Z',
      message: 'Deployed v2.4.1',
      annotation: { title: 'Deployed v2.4.1', type: 'deployment' },
      tags: [ANNOTATION_SOURCE_TAG],
      service: { name: 'checkout-web' },
    });
    expect(body.event).toBeUndefined();
    expect(body.annotation.style.rect).toBeUndefined();
  });

  it('writes a range with its event start and end and a filled rectangle', () => {
    const body = toCreateAnnotationBody({
      ...base,
      type: 'outage',
      end: Date.parse('2026-12-11T06:20:00.000Z'),
      description: '  Gateway down  ',
      environment: 'production',
    });

    expect(body.event).toEqual({
      start: '2026-12-11T06:00:00.000Z',
      end: '2026-12-11T06:20:00.000Z',
    });
    expect(body.annotation.style.rect).toEqual({ fill: 'inside' });
    expect(body.message).toBe('Gateway down');
    expect(body.service.environment).toBe('production');
  });

  it('treats an end that is not after the start as a point in time', () => {
    expect(toCreateAnnotationBody({ ...base, end: base.start }).event).toBeUndefined();
  });
});

describe('validateNewAnnotation', () => {
  it('accepts a titled annotation with a point or a proper range', () => {
    expect(validateNewAnnotation({ title: 'x', start: 1 })).toBeUndefined();
    expect(validateNewAnnotation({ title: 'x', start: 1, end: 2 })).toBeUndefined();
  });

  it('names what is wrong', () => {
    expect(validateNewAnnotation({ title: '  ', start: 1 })).toBe('titleRequired');
    expect(validateNewAnnotation({ title: 'x', start: NaN })).toBe('invalidStart');
    expect(validateNewAnnotation({ title: 'x', start: 5, end: 5 })).toBe('endBeforeStart');
  });
});
