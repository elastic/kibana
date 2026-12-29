/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ACTION_TYPE_SOURCES } from '@kbn/actions-types';
import type { PluginSetupContract } from '../../plugin';
import { actionsConfigMock } from '../../actions_config.mock';
import { DeclarativeConnectorSpecError } from '../declarative_connectors';
import { loadFixture } from '../declarative_connectors/__fixtures__/load_fixture';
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
  { connectorId = '.abuseipdb', version = '1.1.0' } = {}
): StoredCatalogDefinition => ({
  connectorId,
  version,
  yaml,
  contentHash: 'sha256:test',
  catalogVersion: '2026.11.1',
});

describe('buildTypeFromStoredSpec', () => {
  it('takes the id, name, description and feature ids from the YAML', () => {
    const type = buildTypeFromStoredSpec(
      createDefinition(loadFixture('abuseipdb-1.1.0.yaml')),
      actions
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
    const yaml = loadFixture('abuseipdb-1.1.0.yaml');
    expect(yaml).toContain('minimumLicense: gold');

    const type = buildTypeFromStoredSpec(createDefinition(yaml), actions);

    expect(type.minimumLicenseRequired).toBe('gold');
  });

  it('builds the real actions from the YAML', () => {
    const type = buildTypeFromStoredSpec(
      createDefinition(loadFixture('abuseipdb-1.1.0.yaml')),
      actions
    );

    const actionNames = Object.keys(type.spec?.actions ?? {});
    expect(actionNames).toEqual(expect.arrayContaining(['checkIp', 'reportIp']));
    expect(actionNames).not.toContain('placeholder');
  });

  it('marks the type as a spec source', () => {
    const type = buildTypeFromStoredSpec(
      createDefinition(loadFixture('abuseipdb-1.1.0.yaml')),
      actions
    );

    expect(type.source).toBe(ACTION_TYPE_SOURCES.spec);
  });

  it('does not make a network call while building', () => {
    buildTypeFromStoredSpec(createDefinition(loadFixture('abuseipdb-1.1.0.yaml')), actions);

    expect(actions.getAxiosInstanceWithAuth).not.toHaveBeenCalled();
  });

  it('throws for invalid YAML', () => {
    expect(() => buildTypeFromStoredSpec(createDefinition('id: [unclosed'), actions)).toThrow(
      DeclarativeConnectorSpecError
    );
  });

  it('throws for a definition the parser rejects', () => {
    expect(() =>
      buildTypeFromStoredSpec(createDefinition(loadFixture('okta-1.0.0.yaml')), actions)
    ).toThrow(DeclarativeConnectorSpecError);
  });

  it('throws for a YAML that does not match the contract', () => {
    expect(() => buildTypeFromStoredSpec(createDefinition('id: .only-an-id'), actions)).toThrow(
      DeclarativeConnectorSpecError
    );
  });

  it('throws when the stored version differs from the version in the YAML', () => {
    expect(() =>
      buildTypeFromStoredSpec(
        createDefinition(loadFixture('abuseipdb-1.1.0.yaml'), { version: '1.0.0' }),
        actions
      )
    ).toThrow(
      'Stored catalog row ".abuseipdb" version 1.0.0 holds a spec for ".abuseipdb" version 1.1.0.'
    );
  });

  it('throws when the stored connector id differs from the id in the YAML', () => {
    expect(() =>
      buildTypeFromStoredSpec(
        createDefinition(loadFixture('abuseipdb-1.1.0.yaml'), {
          connectorId: '.declarative-other',
        }),
        actions
      )
    ).toThrow(
      'Stored catalog row ".declarative-other" version 1.1.0 holds a spec for ".abuseipdb" version 1.1.0.'
    );
  });
});
