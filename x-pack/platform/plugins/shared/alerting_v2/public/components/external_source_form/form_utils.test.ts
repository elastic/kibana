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
    const initial: ExternalSourceFormValues = {
      ...values,
      tags: ['prod'],
      routingTags: ['sre'],
    };

    it('returns undefined when nothing changed', () => {
      expect(toUpdatePayload(initial, initial)).toBeUndefined();
    });

    it('returns undefined when the only change is whitespace that trimming removes', () => {
      expect(
        toUpdatePayload({ ...initial, name: '  Datadog production  ' }, initial)
      ).toBeUndefined();
    });

    it('sends only the changed fields, so the server keeps the others', () => {
      expect(toUpdatePayload({ ...initial, name: '  Datadog EU  ' }, initial)).toEqual({
        metadata: { name: 'Datadog EU' },
      });
    });

    it('sends the whole tag list when a tag is added or removed', () => {
      expect(
        toUpdatePayload({ ...initial, tags: ['prod', 'eu'], routingTags: [] }, initial)
      ).toEqual({ metadata: { tags: ['prod', 'eu'], routing_tags: null } });
    });

    it('sends null for a description and tags that were cleared', () => {
      expect(toUpdatePayload({ ...initial, description: '   ', tags: [] }, initial)).toEqual({
        metadata: { description: null, tags: null },
      });
    });

    it('sends a description that was added to a source without one', () => {
      expect(
        toUpdatePayload(
          { ...initial, description: 'Owned by SRE' },
          { ...initial, description: '' }
        )
      ).toEqual({ metadata: { description: 'Owned by SRE' } });
    });

    it('never sends routing tags for a signal source', () => {
      const signal: ExternalSourceFormValues = { ...initial, kind: 'signal', routingTags: [] };

      expect(
        toUpdatePayload({ ...signal, name: 'Datadog EU', routingTags: ['sre'] }, signal)
      ).toEqual({ metadata: { name: 'Datadog EU' } });
    });

    it.each([
      ['a renamed alert', { ...initial, name: 'Datadog EU' }],
      [
        'an alert with every optional field cleared',
        { ...initial, description: '', tags: [], routingTags: [] },
      ],
      [
        'a signal with a new description',
        { ...initial, kind: 'signal' as const, description: 'New' },
      ],
    ])('builds a body the update schema accepts for %s', (_label, input) => {
      expect(
        updateExternalSourceDataSchema.safeParse(toUpdatePayload(input, initial)).success
      ).toBe(true);
    });
  });
});
