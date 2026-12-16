/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { httpServiceMock, docLinksServiceMock } from '@kbn/core/public/mocks';
import { connectorsSpecs } from '@kbn/connector-specs';
import { serializeConnectorSpec } from '@kbn/connector-specs/src/lib/serialize_connector_spec';
import type { ConnectorSpecWireResponse } from '../apis/fetch_connector_spec';
import {
  fetchConnectorSpec,
  transformSpecToActionTypeModel,
  type ConnectorSpecResponse,
} from './action_type_model_utils';

type LooseConnectorFormTransform = (data: Record<string, unknown>) => Record<string, unknown>;

const docLinks = docLinksServiceMock.createStartContract();

function minimalConnectorSpecForForm(): ConnectorSpecResponse {
  return {
    metadata: {
      id: 'test-connector',
      displayName: 'Test',
      description: 'Test',
      minimumLicense: 'basic',
      supportedFeatureIds: ['alerting'],
    },
    schema: { type: 'object', properties: {} },
    isTestable: false,
  };
}

describe('action_type_model_utils', () => {
  describe('fetchConnectorSpec', () => {
    const http = httpServiceMock.createStartContract();

    const mockWireResponse = (): ConnectorSpecWireResponse => ({
      metadata: {
        id: 'test-connector',
        display_name: 'Test Connector',
        description: 'A test connector',
        minimum_license: 'basic',
        supported_feature_ids: ['alerting'],
      },
      schema: { type: 'object', properties: {} },
      is_testable: true,
    });

    const expectedClientSpec = (): ConnectorSpecResponse => ({
      metadata: {
        id: 'test-connector',
        displayName: 'Test Connector',
        description: 'A test connector',
        minimumLicense: 'basic',
        supportedFeatureIds: ['alerting'],
      },
      schema: { type: 'object', properties: {} },
      isTestable: true,
    });

    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('calls the connector spec API and returns the response', async () => {
      http.get.mockResolvedValue(mockWireResponse());

      const result = await fetchConnectorSpec(http, 'test-connector');

      expect(http.get.mock.calls[0][0]).toBe(
        '/internal/actions/connector_types/test-connector/spec'
      );
      expect(result).toEqual(expectedClientSpec());
    });
  });

  describe('transformSpecToActionTypeModel', () => {
    const baseSpec: ConnectorSpecResponse = {
      metadata: {
        id: 'test-connector',
        displayName: 'Test Connector',
        description: 'A test connector description',
        minimumLicense: 'basic',
        supportedFeatureIds: ['alerting'],
      },
      schema: {
        type: 'object',
        properties: {
          config: { type: 'object', properties: {} },
          secrets: { type: 'object', properties: {} },
        },
      },
      isTestable: false,
    };

    it('maps base spec metadata, subtype, and validateParams', async () => {
      const model = transformSpecToActionTypeModel(baseSpec, docLinks);
      expect(model.id).toBe('test-connector');
      expect(model.actionTypeTitle).toBe('Test Connector');
      expect(model.selectMessage).toBe('A test connector description');
      expect(model.subtype).toBeUndefined();
      expect(await model.validateParams({}, null)).toEqual({ errors: {} });
    });

    it.each([undefined, '1.3'])(
      'preserves the served spec version %s in the form model',
      (specVersion) => {
        const model = transformSpecToActionTypeModel(
          { ...baseSpec, metadata: { ...baseSpec.metadata, specVersion } },
          docLinks
        );
        expect(model.specVersion).toBe(specVersion);
      }
    );

    it('sets isTestable from the spec response', () => {
      const testableModel = transformSpecToActionTypeModel(
        { ...baseSpec, isTestable: true },
        docLinks
      );
      expect(testableModel.isTestable).toBe(true);

      const nonTestableModel = transformSpecToActionTypeModel(
        { ...baseSpec, isTestable: false },
        docLinks
      );
      expect(nonTestableModel.isTestable).toBe(false);
    });

    it('sets isExperimental from is_technical_preview metadata', () => {
      const validSchema = serializeConnectorSpec(connectorsSpecs.AlienVaultOTXConnector)
        .schema as Record<string, unknown>;
      const modelDefault = transformSpecToActionTypeModel(
        { ...baseSpec, schema: validSchema },
        docLinks
      );
      expect(modelDefault.isExperimental).toBe(false);

      const modelPreview = transformSpecToActionTypeModel(
        {
          ...baseSpec,
          schema: validSchema,
          metadata: { ...baseSpec.metadata, isTechnicalPreview: true },
        },
        docLinks
      );
      expect(modelPreview.isExperimental).toBe(true);
    });

    it('uses metadata icon when set, otherwise plugs when id is not in the icon map', () => {
      const withIcon = transformSpecToActionTypeModel(
        {
          ...baseSpec,
          metadata: { ...baseSpec.metadata, icon: 'custom-icon' },
        },
        docLinks
      );
      expect(withIcon.iconClass).toBe('custom-icon');
      expect(transformSpecToActionTypeModel(baseSpec, docLinks).iconClass).toBe('plugs');
    });

    describe('docsUrl derivation', () => {
      const DOCS_BASE = 'https://www.elastic.co/docs/reference/kibana/connectors-kibana/';

      it('derives the docs url from a dot-prefixed connector id', () => {
        const model = transformSpecToActionTypeModel(
          {
            ...baseSpec,
            metadata: { ...baseSpec.metadata, id: '.box' },
          },
          docLinks
        );
        expect(model.docsUrl).toBe(`${DOCS_BASE}box-action-type`);
      });

      it('converts underscores in the connector id to hyphens', () => {
        const model = transformSpecToActionTypeModel(
          {
            ...baseSpec,
            metadata: { ...baseSpec.metadata, id: '.google_drive' },
          },
          docLinks
        );
        expect(model.docsUrl).toBe(`${DOCS_BASE}google-drive-action-type`);
      });

      it('converts camelCase in the connector id to kebab-case', () => {
        const model = transformSpecToActionTypeModel(
          {
            ...baseSpec,
            metadata: { ...baseSpec.metadata, id: '.myFancyConnector' },
          },
          docLinks
        );
        expect(model.docsUrl).toBe(`${DOCS_BASE}my-fancy-connector-action-type`);
      });

      it('uses the explicit docsUrl from spec metadata when provided', () => {
        const model = transformSpecToActionTypeModel(
          {
            ...baseSpec,
            metadata: {
              ...baseSpec.metadata,
              id: '.box',
              docsUrl: 'https://example.com/custom-docs',
            },
          },
          docLinks
        );
        expect(model.docsUrl).toBe('https://example.com/custom-docs');
      });

      it('links to the connectors index from the doc-links service when docsUrl is an empty string', () => {
        const model = transformSpecToActionTypeModel(
          {
            ...baseSpec,
            metadata: { ...baseSpec.metadata, id: '.aws_lambda', docsUrl: '' },
          },
          docLinks
        );
        expect(model.docsUrl).toBe(docLinks.links.alerting.connectors);
      });
    });
  });

  describe('connectorForm serializer and deserializer', () => {
    const formModel = () => transformSpecToActionTypeModel(minimalConnectorSpecForForm(), docLinks);

    it('serializer copies secrets.authType into config or returns data unchanged', () => {
      const serializer = formModel().connectorForm?.serializer as
        | LooseConnectorFormTransform
        | undefined;

      const withAuthType = {
        name: 'My Connector',
        config: { someField: 'value' },
        secrets: { authType: 'api_key', apiKey: 'secret' },
      };
      expect(serializer?.(withAuthType)).toEqual({
        ...withAuthType,
        config: { someField: 'value', authType: 'api_key' },
      });

      const withoutAuthType = {
        name: 'My Connector',
        config: { someField: 'value' },
        secrets: { apiKey: 'secret' },
      };
      expect(serializer?.(withoutAuthType)).toEqual(withoutAuthType);
    });

    it('serializer strips selectedActions from config when null or undefined', () => {
      const serializer = formModel().connectorForm?.serializer as
        | LooseConnectorFormTransform
        | undefined;

      const withNull = {
        name: 'My Connector',
        config: { someField: 'value', selectedActions: null },
        secrets: {},
      };
      const nullResult = serializer?.(withNull);
      expect(nullResult?.config).toEqual({ someField: 'value' });
      expect((nullResult?.config as Record<string, unknown>)?.selectedActions).toBeUndefined();

      const withUndefined = {
        name: 'My Connector',
        config: { someField: 'value', selectedActions: undefined },
        secrets: {},
      };
      const undefinedResult = serializer?.(withUndefined);
      expect(undefinedResult?.config).toEqual({ someField: 'value' });
      expect((undefinedResult?.config as Record<string, unknown>)?.selectedActions).toBeUndefined();
    });

    it('serializer preserves selectedActions in config when set to a non-empty array', () => {
      const serializer = formModel().connectorForm?.serializer as
        | LooseConnectorFormTransform
        | undefined;

      const withSelected = {
        name: 'My Connector',
        config: { someField: 'value', selectedActions: ['action1', 'action2'] },
        secrets: {},
      };
      expect(serializer?.(withSelected)).toEqual(withSelected);
    });

    it('copies auth fields marked persistInConfig into config and prefills them from config on edit', () => {
      const specWithPersistedField: ConnectorSpecResponse = {
        ...minimalConnectorSpecForForm(),
        schema: {
          type: 'object',
          properties: {
            config: { type: 'object', properties: {} },
            secrets: {
              oneOf: [
                {
                  type: 'object',
                  properties: {
                    authType: { const: 'aws_identity_federation' },
                    roleArn: { type: 'string', persistInConfig: true },
                  },
                },
                {
                  type: 'object',
                  properties: {
                    authType: { const: 'aws_credentials' },
                    secretAccessKey: { type: 'string', sensitive: true },
                  },
                },
              ],
            },
          },
        },
      };
      const model = transformSpecToActionTypeModel(specWithPersistedField, docLinks);
      const serializer = model.connectorForm?.serializer as unknown as LooseConnectorFormTransform;
      const deserializer = model.connectorForm
        ?.deserializer as unknown as LooseConnectorFormTransform;
      const roleArn = 'arn:aws:iam::123456789012:role/ElasticWorkloadIdentity';

      expect(
        serializer({
          config: { region: 'eu-west-1' },
          secrets: { authType: 'aws_identity_federation', roleArn },
        })
      ).toEqual({
        config: { region: 'eu-west-1', authType: 'aws_identity_federation', roleArn },
        secrets: { authType: 'aws_identity_federation', roleArn },
      });
      // Switching to stored keys drops the stale copy.
      expect(
        serializer({
          config: { region: 'eu-west-1', roleArn },
          secrets: { authType: 'aws_credentials', secretAccessKey: 'x' },
        }).config
      ).toEqual({ region: 'eu-west-1', authType: 'aws_credentials' });

      expect(
        deserializer({
          config: { region: 'eu-west-1', authType: 'aws_identity_federation', roleArn },
          secrets: {},
        }).secrets
      ).toEqual({ authType: 'aws_identity_federation', roleArn });
      // The secret entered by the user wins over the stored copy.
      expect(
        deserializer({
          config: { authType: 'aws_identity_federation', roleArn },
          secrets: { authType: 'aws_identity_federation', roleArn: 'arn:aws:iam::1:role/new' },
        }).secrets
      ).toEqual({ authType: 'aws_identity_federation', roleArn: 'arn:aws:iam::1:role/new' });
    });

    it('deserializer merges config.authType into secrets when absent, preserves existing secrets.authType, or no-ops', () => {
      const deserializer = formModel().connectorForm?.deserializer as
        | LooseConnectorFormTransform
        | undefined;

      const emptySecrets = {
        name: 'My Connector',
        config: { someField: 'value', authType: 'api_key' },
        secrets: {},
      };
      expect(deserializer?.(emptySecrets)?.secrets).toEqual({ authType: 'api_key' });
      expect(deserializer?.(emptySecrets)?.config).toEqual({
        someField: 'value',
        authType: 'api_key',
      });

      const mergeSecrets = {
        name: 'My Connector',
        config: { authType: 'api_key' },
        secrets: { apiKey: 'stored-secret' },
      };
      expect(deserializer?.(mergeSecrets)?.secrets).toEqual({
        apiKey: 'stored-secret',
        authType: 'api_key',
      });

      const secretsAlreadyHasAuth = {
        name: 'My Connector',
        config: { authType: 'api_key' },
        secrets: { authType: 'bearer_token' },
      };
      expect(deserializer?.(secretsAlreadyHasAuth)).toEqual(secretsAlreadyHasAuth);

      const noAuthInConfig = {
        name: 'My Connector',
        config: { someField: 'value' },
        secrets: { apiKey: 'secret' },
      };
      expect(deserializer?.(noAuthInConfig)).toEqual(noAuthInConfig);
    });
  });

  describe('hideSettingsTitle', () => {
    it('hides the generic settings heading for inbound-only connectors', () => {
      const model = transformSpecToActionTypeModel(
        {
          metadata: {
            id: '.inboundWebhook',
            displayName: 'Inbound Webhook',
            description: 'Test',
            minimumLicense: 'gold',
            supportedFeatureIds: ['workflows'],
          },
          schema: { type: 'object', properties: {} },
          isTestable: false,
        },
        docLinks
      );
      expect(model.connectorForm?.hideSettingsTitle).toBe(true);
    });

    it('keeps the settings heading for outbound and dual spec connectors', () => {
      expect(
        transformSpecToActionTypeModel(minimalConnectorSpecForForm(), docLinks).connectorForm
          ?.hideSettingsTitle
      ).toBe(false);
    });
  });
});
