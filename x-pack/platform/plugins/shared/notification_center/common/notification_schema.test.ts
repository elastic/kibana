/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  notificationWriteSchema,
  notificationReadSchema,
  notificationQueryParamsSchema,
} from './notification_schema';
import type { Notification, NotificationInput, NotificationDocument } from './types';

/** A producer submission — no `@timestamp` (NC stamps it on ingest). */
const validInput = {
  notification_id: 'inference:modelStatus:my-endpoint:deprecated',
  event_timestamp: '2026-06-17T00:00:00.000Z',
  namespace: 'inference',
  type: 'modelStatus',
  title: 'Inference endpoint deprecated',
  severity: 'warning',
  cta: {
    link: '/app/management/data/inference_endpoints',
    linkText: 'View inference endpoints',
  },
} satisfies NotificationInput;

/** The same notification as stored in the data stream, with the ingest `@timestamp`. */
const validDocument: Notification = {
  '@timestamp': '2026-06-17T00:00:00.123Z',
  ...validInput,
};

describe('notificationWriteSchema', () => {
  it('accepts a valid notification', () => {
    expect(notificationWriteSchema.parse(validInput)).toEqual(validInput);
  });

  it('rejects @timestamp (stamped by the Notification Center, not the producer)', () => {
    expect(() => notificationWriteSchema.parse(validDocument)).toThrow();
  });

  it('rejects a non-ISO event_timestamp', () => {
    expect(() =>
      notificationWriteSchema.parse({ ...validInput, event_timestamp: 'not-a-date' })
    ).toThrow();
  });

  it.each(['notification_id', 'namespace', 'type', 'title'] as const)(
    'rejects an empty %s',
    (field) => {
      expect(() => notificationWriteSchema.parse({ ...validInput, [field]: '' })).toThrow();
    }
  );

  it.each(['notification_id', 'namespace', 'type', 'title'] as const)('requires %s', (field) => {
    const { [field]: _omitted, ...rest } = validInput;
    expect(() => notificationWriteSchema.parse(rest)).toThrow();
  });

  it('accepts an omitted event_timestamp (state notifications carry none)', () => {
    const { event_timestamp: _omitted, ...rest } = validInput;
    expect(() => notificationWriteSchema.parse(rest)).not.toThrow();
  });

  it('rejects unknown top-level fields (strict)', () => {
    expect(() => notificationWriteSchema.parse({ ...validInput, unexpected: 'nope' })).toThrow();
  });

  describe('namespace / type registry', () => {
    it('rejects a namespace not in the registry', () => {
      expect(() => notificationWriteSchema.parse({ ...validInput, namespace: 'nope' })).toThrow();
    });

    it('rejects a type not registered under its namespace', () => {
      expect(() =>
        notificationWriteSchema.parse({ ...validInput, type: 'notARegisteredType' })
      ).toThrow();
    });
  });

  describe('severity', () => {
    it.each(['info', 'warning', 'error', 'critical'] as const)('accepts %s', (severity) => {
      expect(notificationWriteSchema.parse({ ...validInput, severity })).toEqual({
        ...validInput,
        severity,
      });
    });

    it('is optional and defaults to info when omitted', () => {
      const { severity: _severity, ...withoutSeverity } = validInput;
      expect(notificationWriteSchema.parse(withoutSeverity)).toEqual({
        ...withoutSeverity,
        severity: 'info',
      });
    });

    it('rejects an unknown severity', () => {
      expect(() => notificationWriteSchema.parse({ ...validInput, severity: 'fatal' })).toThrow();
    });
  });

  describe('cta', () => {
    it('is optional', () => {
      const { cta: _cta, ...withoutCta } = validInput;
      expect(notificationWriteSchema.parse(withoutCta)).toEqual(withoutCta);
    });

    it.each(['link', 'linkText'] as const)('rejects an empty %s', (field) => {
      expect(() =>
        notificationWriteSchema.parse({
          ...validInput,
          cta: { ...validInput.cta, [field]: '' },
        })
      ).toThrow();
    });

    it.each(['link', 'linkText'] as const)('rejects a %s longer than 200 characters', (field) => {
      expect(() =>
        notificationWriteSchema.parse({
          ...validInput,
          cta: { ...validInput.cta, [field]: 'x'.repeat(201) },
        })
      ).toThrow();
    });

    it.each(['link', 'linkText'] as const)('requires %s', (field) => {
      const { [field]: _omitted, ...partialCta } = validInput.cta;
      expect(() => notificationWriteSchema.parse({ ...validInput, cta: partialCta })).toThrow();
    });

    it('rejects unknown cta fields (strict)', () => {
      expect(() =>
        notificationWriteSchema.parse({
          ...validInput,
          cta: { ...validInput.cta, unexpected: 'nope' },
        })
      ).toThrow();
    });

    it('accepts an internal path link', () => {
      const cta = { link: '/app/management/data/inference_endpoints', linkText: 'View' };
      expect(notificationWriteSchema.parse({ ...validInput, cta }).cta).toEqual(cta);
    });

    it('accepts a per-notification models page search link', () => {
      const cta = {
        link: '/app/management/modelManagement/elastic_inference_service?q=gemini',
        linkText: 'View model',
      };
      expect(notificationWriteSchema.parse({ ...validInput, cta }).cta).toEqual(cta);
    });

    it('accepts a locator without an internal path', () => {
      const cta = { linkText: 'View', locator: { id: 'SEARCH_INFERENCE_ENDPOINTS' } };
      expect(notificationWriteSchema.parse({ ...validInput, cta }).cta).toEqual(cta);
    });

    it('rejects a locator id that is empty', () => {
      expect(() =>
        notificationWriteSchema.parse({
          ...validInput,
          cta: { linkText: 'View', locator: { id: '' } },
        })
      ).toThrow();
    });

    it('rejects a locator with more than 20 params', () => {
      const params = Object.fromEntries(
        Array.from({ length: 21 }, (_value, index) => [`key${index}`, 'value'])
      );
      expect(() =>
        notificationWriteSchema.parse({
          ...validInput,
          cta: { linkText: 'View', locator: { id: 'SEARCH_INFERENCE_ENDPOINTS', params } },
        })
      ).toThrow();
    });

    it.each([
      'http://evil.com',
      'https://evil.com',
      '//evil.com',
      '/\\evil.com',
      'app/management/data/inference_endpoints',
    ])('rejects a non-internal link (%s)', (link) => {
      expect(() =>
        notificationWriteSchema.parse({
          ...validInput,
          cta: { ...validInput.cta, link },
        })
      ).toThrow();
    });
  });

  it('accepts title segments that join to the title', () => {
    const title = 'assigned you to a case Phishing today';
    const titleSegments = [
      { text: 'assigned you to a case ' },
      { text: 'Phishing', style: 'bold' as const },
      { text: ' today' },
    ];
    expect(
      notificationWriteSchema.parse({ ...validInput, title, title_segments: titleSegments })
    ).toEqual({ ...validInput, title, title_segments: titleSegments });
  });

  it('rejects a description (title is the only body field)', () => {
    expect(() =>
      notificationWriteSchema.parse({ ...validInput, description: 'not supported' })
    ).toThrow();
  });

  describe('sender', () => {
    it('is optional', () => {
      expect(notificationWriteSchema.parse(validInput)).not.toHaveProperty('sender');
    });

    it('accepts an id and an optional name', () => {
      const sender = { id: 'inference.lifecycle', name: 'Inference' };
      expect(notificationWriteSchema.parse({ ...validInput, sender }).sender).toEqual(sender);
    });

    it('rejects an empty sender id', () => {
      expect(() => notificationWriteSchema.parse({ ...validInput, sender: { id: '' } })).toThrow();
    });

    it('rejects unknown sender fields', () => {
      expect(() =>
        notificationWriteSchema.parse({ ...validInput, sender: { id: 'svc', extra: true } })
      ).toThrow();
    });
  });

  describe('targeting', () => {
    it('omits profile_uid and space_ids when the notification is a broadcast', () => {
      const parsed = notificationWriteSchema.parse(validInput);
      expect(parsed).not.toHaveProperty('profile_uid');
      expect(parsed).not.toHaveProperty('space_ids');
    });

    it('accepts "*" alone and rejects it mixed with named spaces', () => {
      expect(notificationWriteSchema.parse({ ...validInput, space_ids: ['*'] }).space_ids).toEqual([
        '*',
      ]);
      expect(() =>
        notificationWriteSchema.parse({ ...validInput, space_ids: ['*', 'ops'] })
      ).toThrow();
    });

    it('accepts recipients and spaces', () => {
      const targeted = {
        ...validInput,
        profile_uid: ['u_abc123'],
        space_ids: ['default', 'ops'],
      };
      expect(notificationWriteSchema.parse(targeted)).toEqual(targeted);
    });

    it('accepts several recipients', () => {
      const input = { ...validInput, profile_uid: ['u_a', 'u_b'] };
      expect(notificationWriteSchema.parse(input).profile_uid).toEqual(['u_a', 'u_b']);
    });

    it('rejects a string, an empty array, an empty uid, and more than 100 recipients', () => {
      expect(() =>
        notificationWriteSchema.parse({ ...validInput, profile_uid: 'u_abc' })
      ).toThrow();
      expect(() => notificationWriteSchema.parse({ ...validInput, profile_uid: [] })).toThrow();
      expect(() => notificationWriteSchema.parse({ ...validInput, profile_uid: [''] })).toThrow();
      expect(() =>
        notificationWriteSchema.parse({
          ...validInput,
          profile_uid: Array.from({ length: 101 }, (_, i) => `u_${i}`),
        })
      ).toThrow();
    });

    it('rejects a profile uid longer than 256 characters', () => {
      expect(() =>
        notificationWriteSchema.parse({ ...validInput, profile_uid: ['x'.repeat(257)] })
      ).toThrow();
    });

    // An empty array would read as "targeted at no space", which no producer can mean.
    it('rejects an empty space_ids array', () => {
      expect(() => notificationWriteSchema.parse({ ...validInput, space_ids: [] })).toThrow();
    });

    it('rejects a space id longer than 1024 characters', () => {
      expect(() =>
        notificationWriteSchema.parse({ ...validInput, space_ids: ['x'.repeat(1025)] })
      ).toThrow();
    });

    it('rejects more than 100 space ids', () => {
      expect(() =>
        notificationWriteSchema.parse({
          ...validInput,
          space_ids: Array.from({ length: 101 }, (_unused, i) => `space-${i}`),
        })
      ).toThrow();
    });
  });
});

describe('notificationReadSchema', () => {
  it('accepts a valid stored document', () => {
    expect(notificationReadSchema.parse(validDocument)).toEqual(validDocument);
  });

  it('preserves unknown top-level fields written by a newer node (loose)', () => {
    const fromNewerNode = { ...validDocument, future_field: 'kept' };
    expect(notificationReadSchema.parse(fromNewerNode)).toEqual(fromNewerNode);
  });

  it('still reads a namespace/type no longer in the registry', () => {
    const removed = { ...validDocument, namespace: 'retiredApp', type: 'retiredType' };
    expect(notificationReadSchema.parse(removed)).toEqual(removed);
  });

  it('requires @timestamp', () => {
    const { '@timestamp': _omitted, ...withoutTimestamp } = validDocument;
    expect(() => notificationReadSchema.parse(withoutTimestamp)).toThrow();
  });

  it.each(['@timestamp', 'event_timestamp'] as const)('still rejects a non-ISO %s', (field) => {
    expect(() =>
      notificationReadSchema.parse({ ...validDocument, [field]: 'not-a-date' })
    ).toThrow();
  });

  describe('title_segments', () => {
    it('drops an unknown style instead of failing the read', () => {
      expect(
        notificationReadSchema.parse({
          ...validDocument,
          title_segments: [{ text: validDocument.title, style: 'italic' }],
        }).title_segments
      ).toEqual([{ text: validDocument.title }]);
    });
  });

  describe('severity', () => {
    it('falls back to info when an older node reads an unrecognised severity', () => {
      expect(notificationReadSchema.parse({ ...validDocument, severity: 'fatal' })).toEqual({
        ...validDocument,
        severity: 'info',
      });
    });

    it('defaults to info when omitted', () => {
      const { severity: _severity, ...withoutSeverity } = validDocument;
      expect(notificationReadSchema.parse(withoutSeverity)).toEqual({
        ...withoutSeverity,
        severity: 'info',
      });
    });
  });
});

describe('NotificationDocument typing', () => {
  // compile-time guard: a validated write payload is not a document without @timestamp
  it('requires @timestamp that a producer NotificationInput does not carry', () => {
    const stamped: NotificationDocument = {
      ...notificationWriteSchema.parse(validInput),
      '@timestamp': '2026-06-17T00:00:00.123Z',
    };
    expect(stamped['@timestamp']).toBeDefined();

    // @ts-expect-error — write payload lacks @timestamp, so it is not a NotificationDocument
    const unstamped: NotificationDocument = notificationWriteSchema.parse(validInput);
    expect(unstamped).toBeDefined();
  });
});

describe('notificationQueryParamsSchema', () => {
  it('accepts the document-level filters', () => {
    expect(
      notificationQueryParamsSchema.parse({
        namespace: 'inference',
        type: 'modelStatus',
        from: '2026-07-01T00:00:00.000Z',
        to: '2026-07-20T00:00:00.000Z',
      })
    ).toEqual({
      namespace: 'inference',
      type: 'modelStatus',
      from: '2026-07-01T00:00:00.000Z',
      to: '2026-07-20T00:00:00.000Z',
    });
  });

  it('rejects unknown params (strict)', () => {
    expect(() => notificationQueryParamsSchema.parse({ nope: 'value' })).toThrow();
  });
});
