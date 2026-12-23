/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SLO_DEFINITION_ATTACHMENT_TYPE } from '../../common/agent_builder/slo_definition_attachment';
import { createSloDefinitionAttachmentType } from './slo_definition_attachment_type';

const definition = {
  name: 'Checkout availability',
  description: 'Successful checkout requests over 30 days',
  indicator: {
    type: 'sli.kql.custom',
    params: {
      index: 'logs-checkout-*',
      good: 'http.response.status_code < 500',
      total: 'http.response.status_code: *',
      timestampField: '@timestamp',
    },
  },
  timeWindow: { duration: '30d', type: 'rolling' },
  budgetingMethod: 'occurrences',
  objective: { target: 0.995 },
};

describe('createSloDefinitionAttachmentType', () => {
  const attachmentType = createSloDefinitionAttachmentType();

  it('registers under the SLO definition attachment type id', () => {
    expect(attachmentType.id).toBe(SLO_DEFINITION_ATTACHMENT_TYPE);
  });

  it('describes the attachment to the agent', () => {
    expect(attachmentType.getAgentDescription?.()).toContain('SLO');
  });

  describe('validate', () => {
    it('accepts a proposal for a new SLO', async () => {
      expect(await attachmentType.validate({ definition })).toEqual({
        valid: true,
        data: { definition },
      });
    });

    it('accepts a proposal to update an existing SLO', async () => {
      expect(await attachmentType.validate({ sloId: 'checkout-availability', definition })).toEqual(
        { valid: true, data: { sloId: 'checkout-availability', definition } }
      );
    });

    it('keeps durations in their wire form', async () => {
      const result = await attachmentType.validate({
        definition: {
          ...definition,
          settings: { syncDelay: '5m', frequency: '1m' },
        },
      });

      expect(result).toEqual({
        valid: true,
        data: {
          definition: expect.objectContaining({
            timeWindow: { duration: '30d', type: 'rolling' },
            settings: expect.objectContaining({ syncDelay: '5m', frequency: '1m' }),
          }),
        },
      });
    });

    it('strips the fields of a saved SLO that are not part of its definition', async () => {
      const result = await attachmentType.validate({
        sloId: 'checkout-availability',
        definition: {
          ...definition,
          summary: { status: 'HEALTHY', sliValue: 0.999 },
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-02T00:00:00.000Z',
          version: 2,
          enabled: true,
        },
      });

      expect(result).toEqual({
        valid: true,
        data: { sloId: 'checkout-availability', definition },
      });
    });

    it('rejects a definition without an indicator', async () => {
      const { indicator, ...withoutIndicator } = definition;

      expect(await attachmentType.validate({ definition: withoutIndicator })).toEqual({
        valid: false,
        error: expect.stringContaining('definition.indicator'),
      });
    });

    it('rejects an invalid duration', async () => {
      expect(
        await attachmentType.validate({
          definition: { ...definition, timeWindow: { duration: 'a month', type: 'rolling' } },
        })
      ).toEqual({
        valid: false,
        error: expect.stringContaining('definition.timeWindow'),
      });
    });

    it('rejects an invalid SLO id', async () => {
      expect(await attachmentType.validate({ sloId: 'not a valid id', definition })).toEqual({
        valid: false,
        error: expect.stringContaining('sloId'),
      });
    });

    it('rejects input that is not an object', async () => {
      expect(await attachmentType.validate('a definition')).toEqual({
        valid: false,
        error: expect.any(String),
      });
    });

    it('reports at most five issues', async () => {
      const result = await attachmentType.validate({ definition: {} });

      expect(result.valid).toBe(false);
      expect(result.valid ? [] : result.error.split('\n')).toHaveLength(5);
    });
  });
});
