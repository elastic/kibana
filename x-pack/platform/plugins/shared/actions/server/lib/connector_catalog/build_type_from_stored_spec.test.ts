/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ACTION_TYPE_SOURCES } from '@kbn/actions-types';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { serializeConnectorSpec } from '@kbn/connector-specs/src/lib/serialize_connector_spec';
import type { PluginSetupContract } from '../../plugin';
import { actionsConfigMock } from '../../actions_config.mock';
import { DeclarativeConnectorSpecError } from '../declarative_connectors';
import { loadFixture } from '../declarative_connectors/__fixtures__/load_fixture';
import { getAuthTypeIds } from '../../specs_client/lib/serialize_spec_summary';
import { validateSecrets } from '../validate_with_schema';
import { buildTypeFromStoredSpec } from './build_type_from_stored_spec';
import type { StoredCatalogDefinition } from './types';

const actions = {
  getActionsConfigurationUtilities: () => actionsConfigMock.create(),
  getAxiosInstanceWithAuth: jest.fn(),
  getCredential: jest.fn(),
  getClientLeasePool: jest.fn(),
  getRelayClient: jest.fn(),
  getConnectorJwtSigner: jest.fn(),
} as unknown as PluginSetupContract;

const createDefinition = (
  yaml: string,
  { connectorId = '.abuseipdb', version = '1.1' } = {}
): StoredCatalogDefinition => ({
  connectorId,
  version,
  yaml,
  contentHash: 'sha256:test',
  catalogVersion: '2026.11.1',
});

describe('buildTypeFromStoredSpec', () => {
  const logger = loggingSystemMock.createLogger();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('takes the id, name, description and feature ids from the YAML', () => {
    const type = buildTypeFromStoredSpec(
      createDefinition(loadFixture('abuseipdb-1.1.yaml')),
      actions,
      logger
    );

    expect(type.id).toBe('.abuseipdb');
    expect(type.name).toBe('AbuseIPDB (Declarative PoC)');
    expect(type.description).toBe(
      'IP reputation checking with optional verbose reports and abuse reporting'
    );
    expect(type.supportedFeatureIds).toEqual(['workflows', 'agentBuilder']);
    expect(type.isExperimental).toBe(true);
  });

  it('preserves the license from the YAML', () => {
    const yaml = loadFixture('abuseipdb-1.1.yaml');
    expect(yaml).toContain('minimumLicense: gold');

    const type = buildTypeFromStoredSpec(createDefinition(yaml), actions, logger);

    expect(type.minimumLicenseRequired).toBe('gold');
  });

  it('builds the real actions from the YAML', () => {
    const type = buildTypeFromStoredSpec(
      createDefinition(loadFixture('abuseipdb-1.1.yaml')),
      actions,
      logger
    );

    const actionNames = Object.keys(type.spec?.actions ?? {});
    expect(actionNames).toEqual(expect.arrayContaining(['checkIp', 'reportIp']));
    expect(actionNames).not.toContain('placeholder');
  });

  it('marks the type as a spec source', () => {
    const type = buildTypeFromStoredSpec(
      createDefinition(loadFixture('abuseipdb-1.1.yaml')),
      actions,
      logger
    );

    expect(type.source).toBe(ACTION_TYPE_SOURCES.spec);
  });

  it('does not make a network call while building', () => {
    buildTypeFromStoredSpec(createDefinition(loadFixture('abuseipdb-1.1.yaml')), actions, logger);

    expect(actions.getAxiosInstanceWithAuth).not.toHaveBeenCalled();
  });

  it('throws for invalid YAML', () => {
    expect(() =>
      buildTypeFromStoredSpec(createDefinition('id: [unclosed'), actions, logger)
    ).toThrow(DeclarativeConnectorSpecError);
  });

  it('throws for a definition the parser rejects', () => {
    expect(() =>
      buildTypeFromStoredSpec(createDefinition(loadFixture('okta-1.0.yaml')), actions, logger)
    ).toThrow(DeclarativeConnectorSpecError);
  });

  it('throws for a YAML that does not match the contract', () => {
    expect(() =>
      buildTypeFromStoredSpec(createDefinition('id: .only-an-id'), actions, logger)
    ).toThrow(DeclarativeConnectorSpecError);
  });

  it('throws when the stored version differs from the version in the YAML', () => {
    expect(() =>
      buildTypeFromStoredSpec(
        createDefinition(loadFixture('abuseipdb-1.1.yaml'), { version: '1.0' }),
        actions,
        logger
      )
    ).toThrow(
      'Stored catalog row ".abuseipdb" version 1.0 holds a spec for ".abuseipdb" version 1.1.'
    );
  });

  it('throws when the stored connector id differs from the id in the YAML', () => {
    expect(() =>
      buildTypeFromStoredSpec(
        createDefinition(loadFixture('abuseipdb-1.1.yaml'), { connectorId: '.declarative-other' }),
        actions,
        logger
      )
    ).toThrow(
      'Stored catalog row ".declarative-other" version 1.1 holds a spec for ".abuseipdb" version 1.1.'
    );
  });

  describe('unsupported auth types', () => {
    const mixedYaml = loadFixture('abuseipdb-1.1.yaml').replace(
      '    - type: api_key_header\n',
      '    - not_a_type\n    - type: api_key_header\n'
    );
    const configurationUtilities = actionsConfigMock.create();

    it('builds with the supported auth types and warns for the dropped one', () => {
      expect(mixedYaml).toContain('- not_a_type');

      const type = buildTypeFromStoredSpec(createDefinition(mixedYaml), actions, logger);

      expect(type.spec?.auth?.types).toEqual([
        expect.objectContaining({
          type: 'api_key_header',
          defaults: { headerField: 'Key' },
          overrides: {
            meta: { Key: { label: 'API key', placeholder: 'local-poc-key' } },
          },
        }),
      ]);
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('"not_a_type"'));
    });

    it('throws when no auth type is supported', () => {
      const yaml = loadFixture('abuseipdb-1.1.yaml').replace(
        /auth:\n {2}types:\n(?: {4}.*\n| {6}.*\n| {8}.*\n| {10}.*\n| {12}.*\n)+/,
        'auth:\n  types:\n    - not_a_type\n    - ears\n'
      );

      expect(() => buildTypeFromStoredSpec(createDefinition(yaml), actions, logger)).toThrow(
        DeclarativeConnectorSpecError
      );
      expect(() => buildTypeFromStoredSpec(createDefinition(yaml), actions, logger)).toThrow(
        /has no auth type that this Kibana version supports/
      );
    });

    it('rejects secrets for the dropped auth type and accepts a remaining one', () => {
      const type = buildTypeFromStoredSpec(createDefinition(mixedYaml), actions, logger);

      expect(() =>
        validateSecrets(type, { authType: 'not_a_type' }, { configurationUtilities })
      ).toThrow('error validating connector type secrets');
      expect(
        validateSecrets(type, { authType: 'api_key_header', Key: 'x' }, { configurationUtilities })
      ).toEqual(expect.objectContaining({ authType: 'api_key_header' }));
    });

    it('lists only the remaining auth type in the spec summary and the form schema', () => {
      const type = buildTypeFromStoredSpec(createDefinition(mixedYaml), actions, logger);
      const { spec } = type;
      if (!spec) {
        throw new Error('Expected the built type to carry its spec.');
      }

      expect(getAuthTypeIds(spec)).toEqual(['api_key_header']);

      const { schema } = serializeConnectorSpec(spec);
      const serialized = JSON.stringify(schema);
      expect(serialized).toContain('api_key_header');
      expect(serialized).not.toContain('not_a_type');
    });
  });
});
