/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import {
  PACK_DESCRIPTION,
  PACK_ID_DESCRIPTION,
  PREBUILT_PACK_DESCRIPTION,
  runPackInputSchema,
  runPackStepCommonDefinition,
} from '../step_types/run_pack/run_pack_common';
import {
  runQueryInputSchema,
  SAVED_QUERY_DESCRIPTION,
} from '../step_types/run_query/run_query_common';
import {
  DEFAULT_MAX_ROWS,
  DEFAULT_WAIT_MS,
  MAX_AGENT_IDS,
  MAX_AGENT_POLICY_IDS,
  MAX_ROWS,
  MAX_WAIT_MS,
} from './budget';
import { COMMON_INPUT_DESCRIPTIONS } from './schemas';

describe.each([
  ['runPackInputSchema', runPackInputSchema],
  ['runQueryInputSchema', runQueryInputSchema],
] as const)('%s', (_name, schema) => {
  const properties = z.toJSONSchema(schema).properties ?? {};

  describe('input descriptions', () => {
    it('describes every property with 1 to 120 characters', () => {
      expect(Object.keys(properties).length).toBeGreaterThan(0);
      for (const property of Object.values(properties)) {
        expect(property.description).toEqual(expect.any(String));
        expect(property.description?.length).toBeGreaterThanOrEqual(1);
        expect(property.description?.length).toBeLessThanOrEqual(120);
      }
    });

    it.each(Object.entries(COMMON_INPUT_DESCRIPTIONS))(
      'includes the shared description for %s',
      (field, description) => {
        expect(properties[field]?.description).toBe(description);
      }
    );

    it.each([
      ['agent_ids', MAX_AGENT_IDS],
      ['agent_policy_ids', MAX_AGENT_POLICY_IDS],
      ['max_rows', MAX_ROWS],
      ['max_rows', DEFAULT_MAX_ROWS],
    ] as const)('states the real %s bound of %s', (field, bound) => {
      expect(properties[field]?.description).toContain(String(bound));
    });

    it('states the default and maximum wait from the budget in minutes', () => {
      expect(properties.wait_timeout?.description).toContain(`Default ${DEFAULT_WAIT_MS / 60000}m`);
      expect(properties.wait_timeout?.description).toContain(`maximum ${MAX_WAIT_MS / 60000}m`);
    });
  });
});

describe('runPackInputSchema', () => {
  const properties = z.toJSONSchema(runPackInputSchema).properties;

  describe('pack descriptions', () => {
    it.each([
      [
        'pack',
        PACK_DESCRIPTION,
        'Name of the pack in this space. Prefer it in saved workflows. Set exactly one of pack, pack_id or prebuilt_pack.',
      ],
      [
        'pack_id',
        PACK_ID_DESCRIPTION,
        'Saved-object id of the pack in this space. Ids differ per space; use it when the caller already has the id.',
      ],
      [
        'prebuilt_pack',
        PREBUILT_PACK_DESCRIPTION,
        'Elastic prebuilt pack: package name (e.g. forensic-persistence) or asset id. Must be loaded in this space.',
      ],
    ])('uses the approved text for %s', (field, description, expected) => {
      expect(description).toBe(expected);
      expect(properties?.[field]?.description).toBe(description);
    });
  });

  describe('documentation', () => {
    const { documentation } = runPackStepCommonDefinition;

    it('names all three pack inputs and prefers names in saved workflows', () => {
      expect(documentation?.details).toContain('Runs the pack named `pack` in the current space');
      expect(documentation?.details).toContain('saved-object id is `pack_id`');
      expect(documentation?.details).toContain('prefer `pack` in saved workflows');
      expect(documentation?.details).toContain(
        'Set exactly one of `pack`, `pack_id` or `prebuilt_pack`'
      );
    });

    it('includes an example selecting a custom pack by name', () => {
      expect(documentation?.examples).toEqual(
        expect.arrayContaining([expect.stringContaining('pack: linux-triage')])
      );
    });

    it('includes an example selecting a pack by saved-object id', () => {
      expect(documentation?.examples).toEqual(
        expect.arrayContaining([expect.stringContaining('pack_id: "{{ inputs.pack_id }}"')])
      );
    });
  });
});

describe('runQueryInputSchema', () => {
  describe('saved query description', () => {
    it('maps the saved query public id to the API saved_query_id', () => {
      const { properties } = z.toJSONSchema(runQueryInputSchema);

      expect(SAVED_QUERY_DESCRIPTION).toBe(
        'ID of the saved query in this space, as shown in Osquery (e.g. processes_elastic). Same value as API saved_query_id.'
      );
      expect(properties?.saved_query?.description).toBe(SAVED_QUERY_DESCRIPTION);
      expect(properties?.saved_query?.description).toContain('saved_query_id');
    });
  });
});
