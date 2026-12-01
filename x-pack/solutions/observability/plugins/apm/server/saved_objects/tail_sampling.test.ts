/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  tailSampling,
  tailSamplingCreateSchema,
  tailSamplingForwardCompatibilitySchema,
  tailSamplingUpdateSchema,
} from './tail_sampling';

const validAttributes = {
  enabled: true,
  processor: 'tail_sampling',
  configJson: JSON.stringify({ policies: [{ name: 'keep-errors', type: 'status_code' }] }),
  configHash: 'abc123',
  policyState: 'pending',
};

describe('tailSampling saved object type', () => {
  it('is one hidden document for the whole project', () => {
    expect(tailSampling.name).toBe('tail_sampling_config');
    expect(tailSampling.hidden).toBe(true);
    expect(tailSampling.namespaceType).toBe('agnostic');
  });

  it('does not map any attribute', () => {
    expect(tailSampling.mappings).toEqual({ dynamic: false, properties: {} });
  });

  describe('create schema', () => {
    it('accepts a valid document with and without updatedBy', () => {
      expect(() => tailSamplingCreateSchema.validate(validAttributes)).not.toThrow();
      expect(() =>
        tailSamplingCreateSchema.validate({ ...validAttributes, updatedBy: 'elastic' })
      ).not.toThrow();
    });

    it.each(['enabled', 'processor', 'configJson', 'configHash', 'policyState'])(
      'rejects a missing %s',
      (key) => {
        const { [key]: _removed, ...rest } = validAttributes as Record<string, unknown>;
        expect(() => tailSamplingCreateSchema.validate(rest)).toThrow();
      }
    );

    it('accepts any processor name, so a new processor needs no model version', () => {
      expect(() =>
        tailSamplingCreateSchema.validate({
          ...validAttributes,
          processor: 'adaptive_tail_sampling',
          configJson: JSON.stringify({ rules: [] }),
        })
      ).not.toThrow();
    });

    it('rejects a processor name over the length limit', () => {
      expect(() =>
        tailSamplingCreateSchema.validate({ ...validAttributes, processor: 'p'.repeat(65) })
      ).toThrow();
    });

    it.each(['pending', 'synced', 'failed'])('accepts policyState %s', (policyState) => {
      expect(() =>
        tailSamplingCreateSchema.validate({ ...validAttributes, policyState })
      ).not.toThrow();
    });

    it('rejects an unknown policyState', () => {
      expect(() =>
        tailSamplingCreateSchema.validate({ ...validAttributes, policyState: 'bogus' })
      ).toThrow();
    });

    it('rejects unknown keys', () => {
      expect(() => tailSamplingCreateSchema.validate({ ...validAttributes, extra: 1 })).toThrow();
    });
  });

  describe('update schema', () => {
    it('is the one registered for update and bulkUpdate', () => {
      const modelVersions = tailSampling.modelVersions as Record<
        string,
        { schemas?: { update?: unknown } }
      >;
      expect(modelVersions['1'].schemas?.update).toBe(tailSamplingUpdateSchema);
    });

    it('rejects an unknown policyState', () => {
      expect(() =>
        tailSamplingUpdateSchema.validate({ ...validAttributes, policyState: 'bogus' })
      ).toThrow();
    });

    it('ignores unknown keys instead of throwing', () => {
      expect(() =>
        tailSamplingUpdateSchema.validate({ ...validAttributes, extra: 1 })
      ).not.toThrow();
    });
  });

  describe('forwardCompatibility schema', () => {
    it('drops unknown keys written by a newer Kibana instead of throwing', () => {
      expect(
        tailSamplingForwardCompatibilitySchema.validate({
          ...validAttributes,
          fromNewerVersion: 'x',
        })
      ).toEqual(validAttributes);
    });

    it('accepts a policyState added by a newer Kibana instead of throwing', () => {
      expect(
        tailSamplingForwardCompatibilitySchema.validate({
          ...validAttributes,
          policyState: 'rolling_back',
        })
      ).toEqual({ ...validAttributes, policyState: 'rolling_back' });
    });
  });
});
