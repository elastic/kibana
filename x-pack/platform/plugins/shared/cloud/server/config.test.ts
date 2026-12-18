/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { config } from './config';
import { KIBANA_PRODUCT_TIERS, KIBANA_SOLUTIONS } from '@kbn/projects-solutions-groups';

describe('Cloud plugin config', () => {
  it('evicts unknown properties under the `serverless` structure', () => {
    const output = config.schema.validate({
      serverless: {
        project_id: 'project_id',
        unknown_prop: 'some unknown prop',
      },
    });

    expect(output.serverless).toEqual({
      project_id: 'project_id',
    });
  });

  describe('serverless.project_switcher', () => {
    test('is absent unless configured', () => {
      const output = config.schema.validate({ serverless: { project_id: 'project_id' } });
      expect(output.serverless?.project_switcher).toBeUndefined();
    });

    test('defaults to disabled', () => {
      const output = config.schema.validate({ serverless: { project_switcher: {} } });
      expect(output.serverless?.project_switcher).toEqual({ enabled: false });
    });

    test('accepts the enabled flag and an API URL', () => {
      const output = config.schema.validate({
        serverless: {
          project_switcher: { enabled: true, api_url: 'https://cloud.elastic.co/api/v1' },
        },
      });
      expect(output.serverless?.project_switcher).toEqual({
        enabled: true,
        api_url: 'https://cloud.elastic.co/api/v1',
      });
    });

    test('rejects an API URL that is not http or https', () => {
      expect(() =>
        config.schema.validate({
          serverless: { project_switcher: { api_url: 'ftp://cloud.elastic.co' } },
        })
      ).toThrow(/project_switcher\.api_url/);
    });

    test('is not exposed to the browser', () => {
      expect(config.exposeToBrowser?.serverless).not.toHaveProperty('project_switcher');
    });
  });

  describe('created_at', () => {
    test('Accepts created_at as a string and exposes it to the browser', () => {
      const output = config.schema.validate({ created_at: '2026-11-04T14:16:56.000Z' });
      expect(output.created_at).toBe('2026-11-04T14:16:56.000Z');
      expect(config.exposeToBrowser).toEqual(expect.objectContaining({ created_at: true }));
    });

    test('Coerces a numeric created_at, which YAML reads from an unquoted year, to a string', () => {
      const output = config.schema.validate({ created_at: 2026 });
      expect(output.created_at).toBe('2026');
    });
  });

  describe('Serverless config', () => {
    test('Fails on invalid project_type', () => {
      expect(() =>
        config.schema.validate({
          serverless: {
            project_type: 'invalid_solution',
          },
        })
      ).toThrowErrorMatchingSnapshot();
    });

    describe.each(KIBANA_SOLUTIONS)('For Kibana Solution "%s"', (solution) => {
      test('Accepts valid project_type without product_tier', () => {
        const output = config.schema.validate({
          serverless: {
            project_type: solution,
          },
        });

        expect(output.serverless).toEqual({
          project_type: solution,
        });
      });

      if (KIBANA_PRODUCT_TIERS[solution].length) {
        test.each(KIBANA_PRODUCT_TIERS[solution])('Validates product tier "%s"', (productTier) => {
          const output = config.schema.validate({
            serverless: {
              product_tier: productTier,
              project_type: solution,
            },
          });

          expect(output.serverless).toEqual({
            product_tier: productTier,
            project_type: solution,
          });
        });
      } else {
        test('Does not allow product tier for this solution', () => {
          expect(() =>
            config.schema.validate({
              serverless: {
                product_tier: 'complete', // Using 'complete' because it is a valid product tier
                project_type: solution,
              },
            })
          ).toThrow("[serverless.product_tier]: a value wasn't expected to be present");
        });
      }

      test('Throws when any other product tier is provided', () => {
        expect(() =>
          config.schema.validate({
            serverless: {
              product_tier: 'anything invalid here',
              project_type: solution,
            },
          })
        ).toThrowErrorMatchingSnapshot();
      });
    });
  });
});
