/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createExternalSourceDataSchema,
  MAX_DESCRIPTION_LENGTH,
  MAX_NAME_LENGTH,
} from '@kbn/alerting-v2-schemas';
import {
  DEFAULT_EXTERNAL_SOURCE_FORM_STATE,
  externalSourceFormResolver,
  hasSourceType,
  toCreatePayload,
  validateExternalSourceForm,
} from './form_utils';
import type { ExternalSourceFormValues } from './types';

describe('external source form utils', () => {
  const values: ExternalSourceFormValues = {
    type: 'datadog',
    kind: 'alert',
    name: 'Datadog production',
    description: 'Production monitors',
  };

  describe('DEFAULT_EXTERNAL_SOURCE_FORM_STATE', () => {
    it('starts without a type, so a type has to be chosen, and defaults the kind to alert', () => {
      expect(DEFAULT_EXTERNAL_SOURCE_FORM_STATE).toEqual({
        type: null,
        kind: 'alert',
        name: '',
        description: '',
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

  describe('validateExternalSourceForm', () => {
    it('has no errors for valid values', () => {
      expect(validateExternalSourceForm(values)).toEqual({});
    });

    it('has no errors for the optional description left empty', () => {
      expect(validateExternalSourceForm({ ...values, description: '' })).toEqual({});
    });

    it('requires a type', () => {
      expect(validateExternalSourceForm({ ...values, type: null })).toEqual({
        type: { type: 'required', message: 'Source type is required.' },
      });
    });

    it.each([
      ['empty', ''],
      ['blank', '   '],
    ])('requires a name that is not %s', (_label, name) => {
      expect(validateExternalSourceForm({ ...values, name })).toEqual({
        name: { type: 'required', message: 'Name is required.' },
      });
    });

    it('accepts a name at the maximum length and rejects one above it', () => {
      expect(validateExternalSourceForm({ ...values, name: 'a'.repeat(MAX_NAME_LENGTH) })).toEqual(
        {}
      );
      expect(
        validateExternalSourceForm({ ...values, name: 'a'.repeat(MAX_NAME_LENGTH + 1) }).name?.type
      ).toBe('maxLength');
    });

    it('measures the name without surrounding whitespace, as the payload is trimmed', () => {
      expect(
        validateExternalSourceForm({ ...values, name: ` ${'a'.repeat(MAX_NAME_LENGTH)} ` })
      ).toEqual({});
    });

    it('rejects a description above the maximum length', () => {
      expect(
        validateExternalSourceForm({
          ...values,
          description: 'a'.repeat(MAX_DESCRIPTION_LENGTH + 1),
        }).description?.type
      ).toBe('maxLength');
    });

    it('reports every invalid field at once', () => {
      expect(
        Object.keys(validateExternalSourceForm({ ...values, type: null, name: '' })).sort()
      ).toEqual(['name', 'type']);
    });
  });

  describe('externalSourceFormResolver', () => {
    const resolve = async (state: Parameters<typeof externalSourceFormResolver>[0]) =>
      externalSourceFormResolver(state, undefined, {
        fields: {},
        shouldUseNativeValidation: false,
      });

    it('returns the values for a valid form', async () => {
      expect(await resolve(values)).toEqual({ values, errors: {} });
    });

    it('returns the errors and no values for an invalid form', async () => {
      const result = await resolve({ ...values, type: null, name: '' });

      expect(result.values).toEqual({});
      expect(Object.keys(result.errors).sort()).toEqual(['name', 'type']);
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

    it('never sends an id, tags or routing tags', () => {
      const payload = toCreatePayload(values);

      expect(payload).not.toHaveProperty('id');
      expect(payload.metadata).not.toHaveProperty('tags');
      expect(payload.metadata).not.toHaveProperty('routing_tags');
    });

    it.each([
      ['an alert with a description', values],
      ['a signal without a description', { ...values, kind: 'signal' as const, description: '' }],
    ])('builds a body the create schema accepts for %s', (_label, input) => {
      expect(createExternalSourceDataSchema.safeParse(toCreatePayload(input)).success).toBe(true);
    });
  });
});
