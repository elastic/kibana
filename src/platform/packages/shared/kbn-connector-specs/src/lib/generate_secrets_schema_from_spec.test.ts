/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import { generateSecretsSchemaFromSpec } from './generate_secrets_schema_from_spec';
import type { AuthMode } from '../connector_spec';

describe('generateSecretsSchemaFromSpec', () => {
  test('correctly generates schemas for array of auth types', () => {
    const schema = generateSecretsSchemaFromSpec({
      types: [
        'none',
        'basic',
        'bearer',
        'oauth_client_credentials',
        {
          type: 'api_key_header',
          defaults: {
            headerField: 'custom-api-key-field',
          },
        },
      ],
      headers: {
        'X-Custom-Header': 'CustomValue',
      },
    });
    expect(z.toJSONSchema(schema)).toMatchSnapshot();
  });

  // Uncomment when PFX support is added back
  // test('correctly generates schemas when pfx is disabled', () => {
  //   const schema1 = generateSecretsSchemaFromSpec(['basic', 'bearer', 'pfx_certificate'], {
  //     isPfxEnabled: false,
  //   });
  //   expect(z.toJSONSchema(schema1)).toMatchSnapshot();
  //   const schema2 = generateSecretsSchemaFromSpec(['pfx_certificate'], {
  //     isPfxEnabled: false,
  //   });
  //   expect(z.toJSONSchema(schema2)).toMatchSnapshot();
  // });

  test('returns empty object schema when no auth types are provided', () => {
    const schema = generateSecretsSchemaFromSpec({ types: [] });
    expect(z.toJSONSchema(schema)).toMatchSnapshot();
  });

  test('filters out per-user auth types when authMode is shared', () => {
    const schema = generateSecretsSchemaFromSpec(
      {
        types: ['basic', 'bearer', 'oauth_authorization_code'],
      },
      { isPfxEnabled: true, authMode: 'shared' }
    );
    const jsonSchema = z.toJSONSchema(schema) as {
      oneOf?: Array<{ properties?: { authType?: { const?: string } } }>;
    };

    const oneOfOptions = jsonSchema.oneOf || [];
    const authTypes = oneOfOptions
      .map((opt) => opt.properties?.authType?.const)
      .filter(Boolean) as string[];

    expect(authTypes).toContain('basic');
    expect(authTypes).toContain('bearer');
    expect(authTypes).not.toContain('oauth_authorization_code');
  });

  test('filters out shared auth types when authMode is per-user', () => {
    const schema = generateSecretsSchemaFromSpec(
      {
        types: ['basic', 'bearer', 'oauth_authorization_code'],
      },
      { isPfxEnabled: true, authMode: 'per-user' }
    );
    const jsonSchema = z.toJSONSchema(schema) as {
      oneOf?: Array<{ properties?: { authType?: { const?: string } } }>;
    };

    const oneOfOptions = jsonSchema.oneOf || [];
    const authTypes = oneOfOptions
      .map((opt) => opt.properties?.authType?.const)
      .filter(Boolean) as string[];

    expect(authTypes).not.toContain('basic');
    expect(authTypes).not.toContain('bearer');
    expect(authTypes).toContain('oauth_authorization_code');
  });

  test('returns empty schema when authMode is an unrecognised value', () => {
    const schema = generateSecretsSchemaFromSpec(
      {
        types: ['basic', 'bearer', 'oauth_authorization_code'],
      },

      { isPfxEnabled: true, authMode: 'unknown' as AuthMode }
    );
    const jsonSchema = z.toJSONSchema(schema) as {
      oneOf?: Array<{ properties?: { authType?: { const?: string } } }>;
    };

    // All types are filtered out because none match the unrecognised mode
    expect(jsonSchema.oneOf).toBeUndefined();
  });

  test('includes all auth types when authMode is not specified', () => {
    const schema = generateSecretsSchemaFromSpec({
      types: ['basic', 'bearer', 'oauth_authorization_code'],
    });
    const jsonSchema = z.toJSONSchema(schema) as {
      oneOf?: Array<{ properties?: { authType?: { const?: string } } }>;
    };

    const oneOfOptions = jsonSchema.oneOf || [];
    const authTypes = oneOfOptions
      .map((opt) => opt.properties?.authType?.const)
      .filter(Boolean) as string[];

    expect(authTypes).toContain('basic');
    expect(authTypes).toContain('bearer');
    expect(authTypes).toContain('oauth_authorization_code');
  });

  describe('experimental EARS filtering', () => {
    const authSpecWithExperimentalEars = {
      types: [
        'bearer',
        {
          type: 'ears',
          isExperimental: true,
          defaults: { provider: 'google', scope: 'https://www.googleapis.com/auth/calendar' },
        },
      ],
    };

    const authSpecWithStableEars = {
      types: [
        'bearer',
        {
          type: 'ears',
          defaults: { provider: 'slack', scope: 'channels:read' },
        },
      ],
    };

    test('excludes experimental EARS when isEarsEnabled but isEarsExperimentalEnabled is false', () => {
      const schema = generateSecretsSchemaFromSpec(authSpecWithExperimentalEars, {
        isEarsEnabled: true,
        isEarsExperimentalEnabled: false,
      });
      const jsonSchema = z.toJSONSchema(schema) as {
        oneOf?: Array<{ properties?: { authType?: { const?: string } } }>;
      };
      const oneOfOptions = jsonSchema.oneOf || [];
      const authTypes = oneOfOptions
        .map((opt) => opt.properties?.authType?.const)
        .filter(Boolean) as string[];

      expect(authTypes).toContain('bearer');
      expect(authTypes).not.toContain('ears');
    });

    test('includes experimental EARS when both isEarsEnabled and isEarsExperimentalEnabled are true', () => {
      const schema = generateSecretsSchemaFromSpec(authSpecWithExperimentalEars, {
        isEarsEnabled: true,
        isEarsExperimentalEnabled: true,
      });
      const jsonSchema = z.toJSONSchema(schema) as {
        oneOf?: Array<{ properties?: { authType?: { const?: string } } }>;
      };
      const oneOfOptions = jsonSchema.oneOf || [];
      const authTypes = oneOfOptions
        .map((opt) => opt.properties?.authType?.const)
        .filter(Boolean) as string[];

      expect(authTypes).toContain('bearer');
      expect(authTypes).toContain('ears');
    });

    test('includes stable EARS when isEarsEnabled is true regardless of isEarsExperimentalEnabled', () => {
      const schema = generateSecretsSchemaFromSpec(authSpecWithStableEars, {
        isEarsEnabled: true,
        isEarsExperimentalEnabled: false,
      });
      const jsonSchema = z.toJSONSchema(schema) as {
        oneOf?: Array<{ properties?: { authType?: { const?: string } } }>;
      };
      const oneOfOptions = jsonSchema.oneOf || [];
      const authTypes = oneOfOptions
        .map((opt) => opt.properties?.authType?.const)
        .filter(Boolean) as string[];

      expect(authTypes).toContain('bearer');
      expect(authTypes).toContain('ears');
    });

    test('excludes all EARS when isEarsEnabled is false even if isEarsExperimentalEnabled is true', () => {
      const schema = generateSecretsSchemaFromSpec(authSpecWithExperimentalEars, {
        isEarsEnabled: false,
        isEarsExperimentalEnabled: true,
      });
      const jsonSchema = z.toJSONSchema(schema) as {
        oneOf?: Array<{ properties?: { authType?: { const?: string } } }>;
      };
      const oneOfOptions = jsonSchema.oneOf || [];
      const authTypes = oneOfOptions
        .map((opt) => opt.properties?.authType?.const)
        .filter(Boolean) as string[];

      expect(authTypes).toContain('bearer');
      expect(authTypes).not.toContain('ears');
    });
  });

  describe('aws_identity_federation', () => {
    const getAuthTypeIds = (schema: ReturnType<typeof generateSecretsSchemaFromSpec>) => {
      const jsonSchema = z.toJSONSchema(schema) as {
        oneOf?: Array<{ properties: { authType: { const: string } } }>;
      };
      return (jsonSchema.oneOf ?? []).map((option) => option.properties.authType.const);
    };
    const getRoleArnMeta = (schema: ReturnType<typeof generateSecretsSchemaFromSpec>) => {
      const jsonSchema = z.toJSONSchema(schema) as unknown as {
        oneOf: Array<{
          properties: { authType: { const: string }; roleArn?: Record<string, unknown> };
        }>;
      };
      return jsonSchema.oneOf.find(
        (option) => option.properties.authType.const === 'aws_identity_federation'
      )?.properties.roleArn;
    };

    test('is offered by default, without a launch link', () => {
      const schema = generateSecretsSchemaFromSpec({
        types: ['aws_credentials', 'aws_identity_federation'],
      });
      expect(getAuthTypeIds(schema)).toEqual(['aws_credentials', 'aws_identity_federation']);
      const roleArn = getRoleArnMeta(schema);
      expect(roleArn).toMatchObject({ widget: 'launchLinkText' });
      expect(roleArn).not.toHaveProperty('launchUrl');
    });

    test('is dropped when identity federation is disabled', () => {
      const schema = generateSecretsSchemaFromSpec(
        { types: ['aws_credentials', 'aws_identity_federation'] },
        { awsIdentityFederation: { enabled: false } }
      );
      expect(getAuthTypeIds(schema)).toEqual(['aws_credentials']);
    });

    test('carries the launch URL on the role ARN field when one is given', () => {
      const launchUrl =
        'https://console.aws.amazon.com/cloudformation/home#/stacks/quickcreate?templateURL=x';
      const schema = generateSecretsSchemaFromSpec(
        { types: ['aws_identity_federation'] },
        { awsIdentityFederation: { enabled: true, launchUrl } }
      );
      expect(getRoleArnMeta(schema)).toMatchObject({
        widget: 'launchLinkText',
        launchUrl,
        launchLabel: 'Launch CloudFormation',
      });
    });

    test('does not leak the launch URL into later schemas built without one', () => {
      generateSecretsSchemaFromSpec(
        { types: ['aws_identity_federation'] },
        { awsIdentityFederation: { enabled: true, launchUrl: 'https://example.com/launch' } }
      );
      const schema = generateSecretsSchemaFromSpec({ types: ['aws_identity_federation'] });
      expect(getRoleArnMeta(schema)).not.toHaveProperty('launchUrl');
    });
  });

  describe('runtime parse behavior', () => {
    test('parses valid secrets for none auth type', () => {
      const schema = generateSecretsSchemaFromSpec({ types: ['none'] });
      expect(schema.parse({ authType: 'none' })).toEqual({ authType: 'none' });
    });

    test('parses valid secrets for basic auth type', () => {
      const schema = generateSecretsSchemaFromSpec({ types: ['basic'] });
      const secrets = { authType: 'basic', username: 'user', password: 'pass' };
      expect(schema.parse(secrets)).toEqual(secrets);
    });

    test('parses valid secrets for bearer auth type', () => {
      const schema = generateSecretsSchemaFromSpec({ types: ['bearer'] });
      const secrets = { authType: 'bearer', token: 'my-token' };
      expect(schema.parse(secrets)).toEqual(secrets);
    });

    test('throws for invalid authType', () => {
      const schema = generateSecretsSchemaFromSpec({ types: ['basic'] });
      expect(() =>
        schema.parse({ authType: 'invalid_type', username: 'u', password: 'p' })
      ).toThrow();
    });

    test('throws for missing required fields in basic auth', () => {
      const schema = generateSecretsSchemaFromSpec({ types: ['basic'] });
      expect(() => schema.parse({ authType: 'basic', username: 'user' })).toThrow(
        /password|Required/
      );
    });

    test('parses empty object when no auth types', () => {
      const schema = generateSecretsSchemaFromSpec({ types: [] });
      expect(schema.parse({})).toEqual({});
    });
  });
});
