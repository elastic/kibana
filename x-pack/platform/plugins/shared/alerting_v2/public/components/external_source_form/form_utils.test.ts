/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createExternalSourceDataSchema,
  updateExternalSourceDataSchema,
} from '@kbn/alerting-v2-schemas';
import {
  DEFAULT_EXTERNAL_SOURCE_FORM_STATE,
  hasSourceType,
  toCreatePayload,
  toFormState,
  toUpdatePayload,
} from './form_utils';
import type { ExternalSourceFormValues } from './types';

describe('external source form utils', () => {
  const values: ExternalSourceFormValues = {
    type: 'datadog',
    kind: 'alert',
    name: 'Datadog production',
    description: 'Production monitors',
    tags: [],
    routingTags: [],
  };

  describe('DEFAULT_EXTERNAL_SOURCE_FORM_STATE', () => {
    it('starts without a type, so a type has to be chosen, and defaults the kind to alert', () => {
      expect(DEFAULT_EXTERNAL_SOURCE_FORM_STATE).toEqual({
        type: null,
        kind: 'alert',
        name: '',
        description: '',
        tags: [],
        routingTags: [],
      });
    });
  });

  describe('hasSourceType', () => {
    it('is false while no type is chosen', () => {
      expect(hasSourceType(DEFAULT_EXTERNAL_SOURCE_FORM_STATE)).toBe(false);
    });

    it('is true once a type is chosen', () => {
      expect(hasSourceType(values)).toBe(true);
    });
  });

  describe('toCreatePayload', () => {
    it('maps the form values to the create request body', () => {
      expect(toCreatePayload(values)).toEqual({
        type: 'datadog',
        kind: 'alert',
        metadata: { name: 'Datadog production', description: 'Production monitors' },
      });
    });

    it('trims the name and the description', () => {
      expect(
        toCreatePayload({ ...values, name: '  Datadog  ', description: '  Monitors  ' })
      ).toEqual({
        type: 'datadog',
        kind: 'alert',
        metadata: { name: 'Datadog', description: 'Monitors' },
      });
    });

    it.each([
      ['an empty description', ''],
      ['a blank description', '   '],
    ])(
      'omits the description for %s, because the API rejects an empty string',
      (_label, description) => {
        const { metadata } = toCreatePayload({ ...values, description });

        expect(metadata).toEqual({ name: 'Datadog production' });
        expect(metadata).not.toHaveProperty('description');
      }
    );

    it('keeps the chosen kind', () => {
      expect(toCreatePayload({ ...values, kind: 'signal' }).kind).toBe('signal');
    });

    it('sends the tags when there are any', () => {
      expect(toCreatePayload({ ...values, tags: ['prod', 'sre'] }).metadata.tags).toEqual([
        'prod',
        'sre',
      ]);
    });

    it('omits the tags when there are none, because the API rejects an empty list', () => {
      expect(toCreatePayload(values).metadata).not.toHaveProperty('tags');
    });

    it('sends the routing tags for an alert source', () => {
      expect(toCreatePayload({ ...values, routingTags: ['sre'] }).metadata.routing_tags).toEqual([
        'sre',
      ]);
    });

    it('omits the routing tags when there are none', () => {
      expect(toCreatePayload(values).metadata).not.toHaveProperty('routing_tags');
    });

    it('omits the routing tags for a signal source, because the API only accepts them for alerts', () => {
      expect(
        toCreatePayload({ ...values, kind: 'signal', routingTags: ['sre'] }).metadata
      ).not.toHaveProperty('routing_tags');
    });

    it('never sends an id', () => {
      expect(toCreatePayload(values)).not.toHaveProperty('id');
    });

    it.each([
      ['an alert with a description', values],
      ['an alert with tags and routing tags', { ...values, tags: ['prod'], routingTags: ['sre'] }],
      [
        'a signal with leftover routing tags',
        { ...values, kind: 'signal' as const, routingTags: ['sre'] },
      ],
      ['a signal without a description', { ...values, kind: 'signal' as const, description: '' }],
    ])('builds a body the create schema accepts for %s', (_label, input) => {
      expect(createExternalSourceDataSchema.safeParse(toCreatePayload(input)).success).toBe(true);
    });
  });

  describe('toFormState', () => {
    it('maps an external source to the form state', () => {
      expect(
        toFormState({
          id: 'source-1',
          name: 'Datadog production',
          type: 'datadog',
          kind: 'alert',
          description: 'Production monitors',
          tags: ['prod'],
          routingTags: ['sre'],
          connectorId: 'connector-1',
        })
      ).toEqual({
        type: 'datadog',
        kind: 'alert',
        name: 'Datadog production',
        description: 'Production monitors',
        tags: ['prod'],
        routingTags: ['sre'],
      });
    });

    it('uses an empty description when the source has none', () => {
      expect(
        toFormState({
          id: 'source-1',
          name: 'Datadog production',
          type: 'datadog',
          kind: 'signal',
          tags: [],
          routingTags: [],
          connectorId: 'connector-1',
        }).description
      ).toBe('');
    });
  });

  describe('toUpdatePayload', () => {
    it('sends only the metadata, because the type and kind cannot change', () => {
      expect(toUpdatePayload({ ...values, tags: ['prod'], routingTags: ['sre'] })).toEqual({
        metadata: {
          name: 'Datadog production',
          description: 'Production monitors',
          tags: ['prod'],
          routing_tags: ['sre'],
        },
      });
    });

    it('trims the name and the description', () => {
      expect(
        toUpdatePayload({ ...values, name: '  Datadog  ', description: '  Monitors  ' }).metadata
      ).toMatchObject({ name: 'Datadog', description: 'Monitors' });
    });

    it('sends null for a blank description and empty tag lists, which clears them', () => {
      expect(toUpdatePayload({ ...values, description: '   ' })).toEqual({
        metadata: {
          name: 'Datadog production',
          description: null,
          tags: null,
          routing_tags: null,
        },
      });
    });

    it('omits the routing tags for a signal source', () => {
      expect(
        toUpdatePayload({ ...values, kind: 'signal', routingTags: ['sre'] }).metadata
      ).not.toHaveProperty('routing_tags');
    });

    it.each([
      ['an alert with every field', { ...values, tags: ['prod'], routingTags: ['sre'] }],
      ['an alert with every optional field cleared', { ...values, description: '' }],
      [
        'a signal with leftover routing tags',
        { ...values, kind: 'signal' as const, routingTags: ['sre'] },
      ],
    ])('builds a body the update schema accepts for %s', (_label, input) => {
      expect(updateExternalSourceDataSchema.safeParse(toUpdatePayload(input)).success).toBe(true);
    });
  });
});
