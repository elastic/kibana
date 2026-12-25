/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AxiosError, AxiosResponse } from 'axios';
import axios from 'axios';

import { createExternalService } from './service';
import { request, createAxiosResponse } from '@kbn/actions-plugin/server/lib/axios_utils';
import type { CasesWebhookPublicConfigurationType } from '@kbn/connector-schemas/cases_webhook';
import type { Logger } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { actionsConfigMock } from '@kbn/actions-plugin/server/actions_config.mock';
import { getBasicAuthHeader } from '@kbn/actions-plugin/server/lib';
import { ConnectorUsageCollector } from '@kbn/actions-plugin/server/types';
import { AuthType, WebhookMethods, SSLCertType } from '@kbn/connector-schemas/common/auth';
import { CRT_FILE, KEY_FILE } from '@kbn/connector-schemas/common/auth/mocks';
import type { ExternalService } from './types';

const logger = loggingSystemMock.create().get() as jest.Mocked<Logger>;

jest.mock('@kbn/actions-plugin/server/lib/axios_utils', () => {
  const originalUtils = jest.requireActual('@kbn/actions-plugin/server/lib/axios_utils');
  return {
    ...originalUtils,
    request: jest.fn(),
  };
});

axios.create = jest.fn(() => axios);

const requestMock = request as jest.Mock;
const configurationUtilities = actionsConfigMock.create();

const config: CasesWebhookPublicConfigurationType = {
  createCommentJson: '{"body":{{{case.comment}}}}',
  createCommentMethod: WebhookMethods.POST,
  createCommentUrl: 'https://coolsite.net/issue/{{{external.system.id}}}/comment',
  createIncidentJson:
    '{"fields":{"title":{{{case.title}}},"description":{{{case.description}}},"tags":{{{case.tags}}},"project":{"key":"ROC"},"issuetype":{"id":"10024"}}}',
  createIncidentMethod: WebhookMethods.POST,
  createIncidentResponseKey: 'id',
  createIncidentUrl: 'https://coolsite.net/issue',
  getIncidentResponseExternalTitleKey: 'key',
  hasAuth: true,
  headers: { ['content-type']: 'application/json', foo: 'bar' },
  viewIncidentUrl: 'https://coolsite.net/browse/{{{external.system.title}}}',
  getIncidentUrl: 'https://coolsite.net/issue/{{{external.system.id}}}',
  getIncidentMethod: WebhookMethods.GET,
  getIncidentJson: null,
  updateIncidentJson:
    '{"fields":{"title":{{{case.title}}},"description":{{{case.description}}},"tags":{{{case.tags}}},"project":{"key":"ROC"},"issuetype":{"id":"10024"}}}',
  updateIncidentMethod: WebhookMethods.PUT,
  updateIncidentUrl: 'https://coolsite.net/issue/{{{external.system.id}}}',
};
const secrets = {
  user: 'user',
  password: 'pass',
  crt: null,
  key: null,
  pfx: null,
  clientSecret: null,
  secretHeaders: null,
};
const defaultSSLOverrides = {};
const actionId = '1234';
const mockTime = new Date('2021-10-20T19:41:02.754+0300');

const sslConfig: CasesWebhookPublicConfigurationType = {
  ...config,
  authType: AuthType.SSL,
  certType: SSLCertType.CRT,
  hasAuth: true,
};
const sslSecrets = {
  crt: CRT_FILE,
  key: KEY_FILE,
  password: 'foobar',
  user: null,
  pfx: null,
  clientSecret: null,
  secretHeaders: null,
};
let connectorUsageCollector: ConnectorUsageCollector;

describe('Cases webhook service', () => {
  let service: ExternalService;
  let sslService: ExternalService;

  beforeAll(() => {
    connectorUsageCollector = new ConnectorUsageCollector({
      logger,
      connectorId: 'test-connector-id',
    });
    service = createExternalService(
      actionId,
      {
        config,
        secrets,
      },
      logger,
      configurationUtilities,
      connectorUsageCollector
    );

    sslService = createExternalService(
      actionId,
      {
        config: sslConfig,
        secrets: sslSecrets,
      },
      logger,
      configurationUtilities,
      connectorUsageCollector
    );
    jest.useFakeTimers();
    jest.setSystemTime(mockTime);
  });

  afterAll(() => {
    jest.useRealTimers();
  });
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('createExternalService', () => {
    const requiredUrls = [
      'createIncidentUrl',
      'viewIncidentUrl',
      'getIncidentUrl',
      'updateIncidentUrl',
    ];
    test.each(requiredUrls)('throws without url %p', (url) => {
      expect(() =>
        createExternalService(
          actionId,
          {
            config: { ...config, [url]: '' },
            secrets,
          },
          logger,
          configurationUtilities,
          connectorUsageCollector
        )
      ).toThrow();
    });

    it('throws if hasAuth and no user/pass', () => {
      expect(() =>
        createExternalService(
          actionId,
          {
            config,
            secrets: { ...secrets, user: '', password: '' },
          },
          logger,
          configurationUtilities,
          connectorUsageCollector
        )
      ).toThrow();
    });

    it('does not throw if hasAuth=false and no user/pass', () => {
      expect(() =>
        createExternalService(
          actionId,
          {
            config: { ...config, hasAuth: false },
            secrets: { ...secrets, user: '', password: '' },
          },
          logger,
          configurationUtilities,
          connectorUsageCollector
        )
      ).not.toThrow();
    });

    it('uses the basic auth header for authentication', () => {
      createExternalService(
        actionId,
        {
          config,
          secrets: { ...secrets, user: 'username', password: 'password' },
        },
        logger,
        configurationUtilities,
        connectorUsageCollector
      );

      expect(axios.create).toHaveBeenCalledWith({
        headers: {
          ...getBasicAuthHeader({ username: 'username', password: 'password' }),
          'content-type': 'application/json',
          foo: 'bar',
        },
      });
    });

    it('adds the secret headers correctly', () => {
      createExternalService(
        actionId,
        {
          config,
          secrets: {
            ...secrets,
            user: 'username',
            password: 'password',
            secretHeaders: { secretKey: 'secretValue' },
          },
        },
        logger,
        configurationUtilities,
        connectorUsageCollector
      );

      expect(axios.create).toHaveBeenCalledWith({
        headers: {
          ...getBasicAuthHeader({ username: 'username', password: 'password' }),
          'content-type': 'application/json',
          foo: 'bar',
          secretKey: 'secretValue',
        },
      });
    });

    it('secretHeaders should override configHeaders when keys overlap', () => {
      createExternalService(
        actionId,
        {
          config,
          secrets: {
            ...secrets,
            user: 'username',
            password: 'password',
            secretHeaders: { Authorization: 'secretAuthorizationValue' },
          },
        },
        logger,
        configurationUtilities,
        connectorUsageCollector
      );

      expect(axios.create).toHaveBeenCalledWith({
        headers: {
          Authorization: 'secretAuthorizationValue',
          'content-type': 'application/json',
          foo: 'bar',
        },
      });
    });

    it('does not add the basic auth header for authentication if hasAuth=false', () => {
      createExternalService(
        actionId,
        {
          config: { ...config, hasAuth: false },
          secrets: { ...secrets, user: 'username', password: 'password' },
        },
        logger,
        configurationUtilities,
        connectorUsageCollector
      );

      expect(axios.create).toHaveBeenCalledWith({
        headers: {
          'content-type': 'application/json',
          foo: 'bar',
        },
      });
    });

    it('headers work as expected if secrets are undefined', () => {
      createExternalService(
        actionId,
        {
          config: { ...config, hasAuth: false },
          // @ts-expect-error: should not happen but it does with very old SOs
          secrets: undefined,
        },
        logger,
        configurationUtilities,
        connectorUsageCollector
      );

      expect(axios.create).toHaveBeenCalledWith({
        headers: {
          'content-type': 'application/json',
          foo: 'bar',
        },
      });
    });

    it('headers work as expected if secrets are null', () => {
      createExternalService(
        actionId,
        {
          config: { ...config, hasAuth: false },
          // @ts-expect-error: should not happen but it does with very old SOs
          secrets: null,
        },
        logger,
        configurationUtilities,
        connectorUsageCollector
      );

      expect(axios.create).toHaveBeenCalledWith({
        headers: {
          'content-type': 'application/json',
          foo: 'bar',
        },
      });
    });
  });

  describe('getIncident', () => {
    const axiosRes = {
      data: {
        id: '1',
        key: 'CK-1',
        fields: {
          title: 'title',
          description: 'description',
        },
      },
    };

    it('it returns the incident correctly', async () => {
      requestMock.mockImplementation(() => createAxiosResponse(axiosRes));
      const res = await service.getIncident('1');
      expect(res).toEqual({
        id: '1',
        title: 'CK-1',
      });
    });

    it('it should call request with correct arguments', async () => {
      requestMock.mockImplementation(() => createAxiosResponse(axiosRes));

      await service.getIncident('1');
      expect(requestMock).toHaveBeenCalledWith({
        axios,
        url: 'https://coolsite.net/issue/1',
        logger,
        configurationUtilities,
        sslOverrides: defaultSSLOverrides,
        connectorUsageCollector: expect.any(ConnectorUsageCollector),
        secretHeaderNames: [],
        method: WebhookMethods.GET,
      });
    });

    it('passes the secret header names so redirects can drop them', async () => {
      requestMock.mockImplementation(() => createAxiosResponse(axiosRes));
      const serviceWithSecretHeaders = createExternalService(
        actionId,
        { config, secrets: { ...secrets, secretHeaders: { 'User-Agent': 'secret-value' } } },
        logger,
        configurationUtilities,
        connectorUsageCollector
      );

      await serviceWithSecretHeaders.getIncident('1');

      expect(requestMock).toHaveBeenCalledWith(
        expect.objectContaining({ secretHeaderNames: ['User-Agent'] })
      );
    });

    it('it should call request with correct arguments when authType=SSL', async () => {
      requestMock.mockImplementation(() => createAxiosResponse(axiosRes));

      await sslService.getIncident('1');

      // irrelevant snapshot content
      delete requestMock.mock.calls[0][0].configurationUtilities;
      expect(requestMock.mock.calls[0][0]).toMatchInlineSnapshot(`
        Object {
          "axios": [Function],
          "connectorUsageCollector": ConnectorUsageCollector {
            "connectorId": "test-connector-id",
            "connectorTypeId": undefined,
            "logger": Object {
              "context": Array [],
              "debug": [MockFunction],
              "error": [MockFunction],
              "fatal": [MockFunction],
              "get": [MockFunction],
              "info": [MockFunction],
              "isLevelEnabled": [MockFunction],
              "log": [MockFunction],
              "trace": [MockFunction],
              "warn": [MockFunction],
            },
            "operation": undefined,
            "subAction": undefined,
            "usage": Object {
              "requestBodyBytes": 0,
            },
          },
          "logger": Object {
            "context": Array [],
            "debug": [MockFunction],
            "error": [MockFunction],
            "fatal": [MockFunction],
            "get": [MockFunction],
            "info": [MockFunction],
            "isLevelEnabled": [MockFunction],
            "log": [MockFunction],
            "trace": [MockFunction],
            "warn": [MockFunction],
          },
          "method": "get",
          "secretHeaderNames": Array [],
          "sslOverrides": Object {
            "cert": Object {
              "data": Array [
                10,
                45,
                45,
                45,
                45,
                45,
                66,
                69,
                71,
                73,
                78,
                32,
                67,
                69,
                82,
                84,
                73,
                70,
                73,
                67,
                65,
                84,
                69,
                45,
                45,
                45,
                45,
                45,
                10,
                45,
                45,
                45,
                45,
                45,
                69,
                78,
                68,
                32,
                67,
                69,
                82,
                84,
                73,
                70,
                73,
                67,
                65,
                84,
                69,
                45,
                45,
                45,
                45,
                45,
                10,
              ],
              "type": "Buffer",
            },
            "key": Object {
              "data": Array [
                10,
                45,
                45,
                45,
                45,
                45,
                66,
                69,
                71,
                73,
                78,
                32,
                80,
                82,
                73,
                86,
                65,
                84,
                69,
                32,
                75,
                69,
                89,
                45,
                45,
                45,
                45,
                45,
                10,
                45,
                45,
                45,
                45,
                45,
                69,
                78,
                68,
                32,
                80,
                82,
                73,
                86,
                65,
                84,
                69,
                32,
                75,
                69,
                89,
                45,
                45,
                45,
                45,
                45,
                10,
              ],
              "type": "Buffer",
            },
            "passphrase": "foobar",
          },
          "url": "https://coolsite.net/issue/1",
        }
      `);
    });

    it('it should throw an error', async () => {
      requestMock.mockImplementation(() => {
        const error: AxiosError = new Error('An error has occurred') as AxiosError;
        error.response = { statusText: 'Required field' } as AxiosResponse;
        throw error;
      });
      await expect(service.getIncident('1')).rejects.toThrow(
        '[Action][Webhook - Case Management]: Unable to get case with id 1. Error: An error has occurred.  Reason: Required field'
      );
    });

    it('it should throw if the request is not a JSON', async () => {
      requestMock.mockImplementation(() =>
        createAxiosResponse({ ...axiosRes, headers: { ['content-type']: 'text/html' } })
      );

      await expect(service.getIncident('1')).rejects.toThrow(
        '[Action][Webhook - Case Management]: Unable to get case with id 1. Error: Unsupported content type: text/html in GET https://example.com. Supported content types: application/json'
      );
    });

    it('it should throw if the required attributes are not there', async () => {
      requestMock.mockImplementation(() =>
        createAxiosResponse({ data: { fields: { notRequired: 'test' } } })
      );

      await expect(service.getIncident('1')).rejects.toThrow(
        '[Action][Webhook - Case Management]: Unable to get case with id 1. Error: Response is missing the expected field: key'
      );
    });

    it('it returns the incident correctly with POST', async () => {
      const postService: ExternalService = createExternalService(
        actionId,
        {
          config: {
            ...config,
            getIncidentMethod: WebhookMethods.POST,
            getIncidentJson: '{"id": {{{external.system.id}}} }',
            getIncidentUrl: 'https://coolsite.net/issue',
          },
          secrets,
        },
        logger,
        configurationUtilities,
        connectorUsageCollector
      );

      requestMock.mockImplementation(() => createAxiosResponse(axiosRes));
      const res = await postService.getIncident('1');
      expect(res).toEqual({
        id: '1',
        title: 'CK-1',
      });
    });

    it('it should call request with correct arguments using POST', async () => {
      const postService: ExternalService = createExternalService(
        actionId,
        {
          config: {
            ...config,
            getIncidentMethod: WebhookMethods.POST,
            getIncidentJson: '{"id": {{{external.system.id}}} }',
            getIncidentUrl: 'https://coolsite.net/issue',
          },
          secrets,
        },
        logger,
        configurationUtilities,
        connectorUsageCollector
      );

      requestMock.mockImplementation(() => createAxiosResponse(axiosRes));

      await postService.getIncident('1');
      expect(requestMock).toHaveBeenCalledWith({
        axios,
        url: 'https://coolsite.net/issue',
        logger,
        configurationUtilities,
        sslOverrides: defaultSSLOverrides,
        connectorUsageCollector: expect.any(ConnectorUsageCollector),
        secretHeaderNames: [],
        method: WebhookMethods.POST,
        data: '{"id": "1" }',
      });
    });

    it('it should call request with correct arguments when authType=SSL using POST', async () => {
      const postSslService = createExternalService(
        actionId,
        {
          config: {
            ...sslConfig,
            getIncidentMethod: WebhookMethods.POST,
            getIncidentJson: '{"id": {{{external.system.id}}} }',
            getIncidentUrl: 'https://coolsite.net/issue',
          },
          secrets: sslSecrets,
        },
        logger,
        configurationUtilities,
        connectorUsageCollector
      );

      requestMock.mockImplementation(() => createAxiosResponse(axiosRes));

      await postSslService.getIncident('1');

      // irrelevant snapshot content
      delete requestMock.mock.calls[0][0].configurationUtilities;
      expect(requestMock.mock.calls[0][0]).toMatchInlineSnapshot(`
        Object {
          "axios": [Function],
          "connectorUsageCollector": ConnectorUsageCollector {
            "connectorId": "test-connector-id",
            "connectorTypeId": undefined,
            "logger": Object {
              "context": Array [],
              "debug": [MockFunction],
              "error": [MockFunction],
              "fatal": [MockFunction],
              "get": [MockFunction],
              "info": [MockFunction],
              "isLevelEnabled": [MockFunction],
              "log": [MockFunction],
              "trace": [MockFunction],
              "warn": [MockFunction],
            },
            "operation": undefined,
            "subAction": undefined,
            "usage": Object {
              "requestBodyBytes": 0,
            },
          },
          "data": "{\\"id\\": \\"1\\" }",
          "logger": Object {
            "context": Array [],
            "debug": [MockFunction],
            "error": [MockFunction],
            "fatal": [MockFunction],
            "get": [MockFunction],
            "info": [MockFunction],
            "isLevelEnabled": [MockFunction],
            "log": [MockFunction],
            "trace": [MockFunction],
            "warn": [MockFunction],
          },
          "method": "post",
          "secretHeaderNames": Array [],
          "sslOverrides": Object {
            "cert": Object {
              "data": Array [
                10,
                45,
                45,
                45,
                45,
                45,
                66,
                69,
                71,
                73,
                78,
                32,
                67,
                69,
                82,
                84,
                73,
                70,
                73,
                67,
                65,
                84,
                69,
                45,
                45,
                45,
                45,
                45,
                10,
                45,
                45,
                45,
                45,
                45,
                69,
                78,
                68,
                32,
                67,
                69,
                82,
                84,
                73,
                70,
                73,
                67,
                65,
                84,
                69,
                45,
                45,
                45,
                45,
                45,
                10,
              ],
              "type": "Buffer",
            },
            "key": Object {
              "data": Array [
                10,
                45,
                45,
                45,
                45,
                45,
                66,
                69,
                71,
                73,
                78,
                32,
                80,
                82,
                73,
                86,
                65,
                84,
                69,
                32,
                75,
                69,
                89,
                45,
                45,
                45,
                45,
                45,
                10,
                45,
                45,
                45,
                45,
                45,
                69,
                78,
                68,
                32,
                80,
                82,
                73,
                86,
                65,
                84,
                69,
                32,
                75,
                69,
                89,
                45,
                45,
                45,
                45,
                45,
                10,
              ],
              "type": "Buffer",
            },
            "passphrase": "foobar",
          },
          "url": "https://coolsite.net/issue",
        }
      `);
    });

    it('it should throw if the request payload is not a valid JSON for POST', async () => {
      const newService = createExternalService(
        actionId,
        {
          config: {
            ...config,
            getIncidentMethod: WebhookMethods.POST,
            getIncidentJson: '{"id": }',
            getIncidentUrl: 'https://coolsite.net/issue',
          },
          secrets,
        },
        logger,
        configurationUtilities,
        connectorUsageCollector
      );

      await expect(newService.getIncident('1')).rejects.toThrow(
        '[Action][Webhook - Case Management]: Unable to get case with id 1. Error: JSON Error: Get case JSON body must be valid JSON.  '
      );
    });
  });

  describe('createIncident', () => {
    const incident = {
      incident: {
        title: 'title',
        description: 'desc',
        tags: ['hello', 'world'],
        id: '10006',
        severity: 'High',
        status: 'Open',
      },
    };

    it('it creates the incident correctly', async () => {
      requestMock.mockImplementationOnce(() =>
        createAxiosResponse({
          data: { id: '1', key: 'CK-1', fields: { title: 'title', description: 'description' } },
        })
      );

      requestMock.mockImplementationOnce(() =>
        createAxiosResponse({
          data: {
            id: '1',
            key: 'CK-1',
          },
        })
      );

      const res = await service.createIncident(incident);

      expect(requestMock.mock.calls[0][0].data).toEqual(
        `{"fields":{"title":"title","description":"desc","tags":["hello","world"],"project":{"key":"ROC"},"issuetype":{"id":"10024"}}}`
      );

      expect(res).toEqual({
        title: 'CK-1',
        id: '1',
        pushedDate: mockTime.toISOString(),
        url: 'https://coolsite.net/browse/CK-1',
      });
    });

    it('it should call request with correct arguments', async () => {
      requestMock.mockImplementationOnce(() =>
        createAxiosResponse({
          data: {
            id: '1',
            key: 'CK-1',
          },
        })
      );

      requestMock.mockImplementationOnce(() =>
        createAxiosResponse({
          data: {
            id: '1',
            key: 'CK-1',
          },
        })
      );

      await service.createIncident(incident);

      expect(requestMock.mock.calls[0][0]).toEqual({
        axios,
        url: 'https://coolsite.net/issue',
        logger,
        method: WebhookMethods.POST,
        configurationUtilities,
        sslOverrides: defaultSSLOverrides,
        data: `{"fields":{"title":"title","description":"desc","tags":["hello","world"],"project":{"key":"ROC"},"issuetype":{"id":"10024"}}}`,
        connectorUsageCollector: expect.any(ConnectorUsageCollector),
        secretHeaderNames: [],
      });
    });

    it('it should call request with correct arguments when authType=SSL', async () => {
      requestMock.mockImplementationOnce(() =>
        createAxiosResponse({
          data: {
            id: '1',
            key: 'CK-1',
          },
        })
      );

      requestMock.mockImplementationOnce(() =>
        createAxiosResponse({
          data: {
            id: '1',
            key: 'CK-1',
          },
        })
      );

      await sslService.createIncident(incident);

      // irrelevant snapshot content
      delete requestMock.mock.calls[0][0].configurationUtilities;
      expect(requestMock.mock.calls[0][0]).toMatchInlineSnapshot(`
        Object {
          "axios": [Function],
          "connectorUsageCollector": ConnectorUsageCollector {
            "connectorId": "test-connector-id",
            "connectorTypeId": undefined,
            "logger": Object {
              "context": Array [],
              "debug": [MockFunction] {
                "calls": Array [
                  Array [
                    "response from webhook action \\"1234\\": [HTTP 200] OK",
                  ],
                ],
                "results": Array [
                  Object {
                    "type": "return",
                    "value": undefined,
                  },
                ],
              },
              "error": [MockFunction],
              "fatal": [MockFunction],
              "get": [MockFunction],
              "info": [MockFunction],
              "isLevelEnabled": [MockFunction],
              "log": [MockFunction],
              "trace": [MockFunction],
              "warn": [MockFunction],
            },
            "operation": undefined,
            "subAction": undefined,
            "usage": Object {
              "requestBodyBytes": 0,
            },
          },
          "data": "{\\"fields\\":{\\"title\\":\\"title\\",\\"description\\":\\"desc\\",\\"tags\\":[\\"hello\\",\\"world\\"],\\"project\\":{\\"key\\":\\"ROC\\"},\\"issuetype\\":{\\"id\\":\\"10024\\"}}}",
          "logger": Object {
            "context": Array [],
            "debug": [MockFunction] {
              "calls": Array [
                Array [
                  "response from webhook action \\"1234\\": [HTTP 200] OK",
                ],
              ],
              "results": Array [
                Object {
                  "type": "return",
                  "value": undefined,
                },
              ],
            },
            "error": [MockFunction],
            "fatal": [MockFunction],
            "get": [MockFunction],
            "info": [MockFunction],
            "isLevelEnabled": [MockFunction],
            "log": [MockFunction],
            "trace": [MockFunction],
            "warn": [MockFunction],
          },
          "method": "post",
          "secretHeaderNames": Array [],
          "sslOverrides": Object {
            "cert": Object {
              "data": Array [
                10,
                45,
                45,
                45,
                45,
                45,
                66,
                69,
                71,
                73,
                78,
                32,
                67,
                69,
                82,
                84,
                73,
                70,
                73,
                67,
                65,
                84,
                69,
                45,
                45,
                45,
                45,
                45,
                10,
                45,
                45,
                45,
                45,
                45,
                69,
                78,
                68,
                32,
                67,
                69,
                82,
                84,
                73,
                70,
                73,
                67,
                65,
                84,
                69,
                45,
                45,
                45,
                45,
                45,
                10,
              ],
              "type": "Buffer",
            },
            "key": Object {
              "data": Array [
                10,
                45,
                45,
                45,
                45,
                45,
                66,
                69,
                71,
                73,
                78,
                32,
                80,
                82,
                73,
                86,
                65,
                84,
                69,
                32,
                75,
                69,
                89,
                45,
                45,
                45,
                45,
                45,
                10,
                45,
                45,
                45,
                45,
                45,
                69,
                78,
                68,
                32,
                80,
                82,
                73,
                86,
                65,
                84,
                69,
                32,
                75,
                69,
                89,
                45,
                45,
                45,
                45,
                45,
                10,
              ],
              "type": "Buffer",
            },
            "passphrase": "foobar",
          },
          "url": "https://coolsite.net/issue",
        }
      `);
    });

    it('it should throw an error', async () => {
      requestMock.mockImplementation(() => {
        const error: AxiosError = new Error('An error has occurred') as AxiosError;
        error.response = { statusText: 'Required field' } as AxiosResponse;
        throw error;
      });

      await expect(service.createIncident(incident)).rejects.toThrow(
        '[Action][Webhook - Case Management]: Unable to create case. Error: An error has occurred.  Reason: Required field'
      );
    });

    it('it should throw if the request is not a JSON', async () => {
      requestMock.mockImplementation(() =>
        createAxiosResponse({ data: { id: '1' }, headers: { ['content-type']: 'text/html' } })
      );

      await expect(service.createIncident(incident)).rejects.toThrow(
        '[Action][Webhook - Case Management]: Unable to create case. Error: Unsupported content type: text/html in GET https://example.com. Supported content types: application/json.'
      );
    });

    it('it should throw if the required attributes are not there', async () => {
      requestMock.mockImplementation(() => createAxiosResponse({ data: { notRequired: 'test' } }));

      await expect(service.createIncident(incident)).rejects.toThrow(
        '[Action][Webhook - Case Management]: Unable to create case. Error: Response is missing the expected field: id.'
      );
    });
  });

  describe('updateIncident', () => {
    const incident = {
      incidentId: '1',
      incident: {
        title: 'title',
        description: 'desc',
        tags: ['hello', 'world'],
        id: '10006',
        severity: 'High',
        status: 'Open',
      },
    };

    it('it updates the incident correctly', async () => {
      requestMock.mockImplementation(() =>
        createAxiosResponse({
          data: {
            id: '1',
            key: 'CK-1',
          },
        })
      );

      const res = await service.updateIncident(incident);

      expect(res).toEqual({
        title: 'CK-1',
        id: '1',
        pushedDate: mockTime.toISOString(),
        url: 'https://coolsite.net/browse/CK-1',
      });
    });

    it('it should call request with correct arguments', async () => {
      requestMock.mockImplementation(() =>
        createAxiosResponse({
          data: {
            id: '1',
            key: 'CK-1',
          },
        })
      );

      await service.updateIncident(incident);

      expect(requestMock.mock.calls[0][0]).toEqual({
        axios,
        logger,
        method: WebhookMethods.PUT,
        configurationUtilities,
        sslOverrides: defaultSSLOverrides,
        url: 'https://coolsite.net/issue/1',
        data: JSON.stringify({
          fields: {
            title: 'title',
            description: 'desc',
            tags: ['hello', 'world'],
            project: { key: 'ROC' },
            issuetype: { id: '10024' },
          },
        }),
        connectorUsageCollector: expect.any(ConnectorUsageCollector),
        secretHeaderNames: [],
      });
    });

    it('it should call request with correct arguments when authType=SSL', async () => {
      requestMock.mockImplementation(() =>
        createAxiosResponse({
          data: {
            id: '1',
            key: 'CK-1',
          },
        })
      );

      await sslService.updateIncident(incident);

      // irrelevant snapshot content
      delete requestMock.mock.calls[0][0].configurationUtilities;
      expect(requestMock.mock.calls[0][0]).toMatchInlineSnapshot(`
        Object {
          "axios": [Function],
          "connectorUsageCollector": ConnectorUsageCollector {
            "connectorId": "test-connector-id",
            "connectorTypeId": undefined,
            "logger": Object {
              "context": Array [],
              "debug": [MockFunction],
              "error": [MockFunction],
              "fatal": [MockFunction],
              "get": [MockFunction],
              "info": [MockFunction],
              "isLevelEnabled": [MockFunction],
              "log": [MockFunction],
              "trace": [MockFunction],
              "warn": [MockFunction],
            },
            "operation": undefined,
            "subAction": undefined,
            "usage": Object {
              "requestBodyBytes": 0,
            },
          },
          "data": "{\\"fields\\":{\\"title\\":\\"title\\",\\"description\\":\\"desc\\",\\"tags\\":[\\"hello\\",\\"world\\"],\\"project\\":{\\"key\\":\\"ROC\\"},\\"issuetype\\":{\\"id\\":\\"10024\\"}}}",
          "logger": Object {
            "context": Array [],
            "debug": [MockFunction],
            "error": [MockFunction],
            "fatal": [MockFunction],
            "get": [MockFunction],
            "info": [MockFunction],
            "isLevelEnabled": [MockFunction],
            "log": [MockFunction],
            "trace": [MockFunction],
            "warn": [MockFunction],
          },
          "method": "put",
          "secretHeaderNames": Array [],
          "sslOverrides": Object {
            "cert": Object {
              "data": Array [
                10,
                45,
                45,
                45,
                45,
                45,
                66,
                69,
                71,
                73,
                78,
                32,
                67,
                69,
                82,
                84,
                73,
                70,
                73,
                67,
                65,
                84,
                69,
                45,
                45,
                45,
                45,
                45,
                10,
                45,
                45,
                45,
                45,
                45,
                69,
                78,
                68,
                32,
                67,
                69,
                82,
                84,
                73,
                70,
                73,
                67,
                65,
                84,
                69,
                45,
                45,
                45,
                45,
                45,
                10,
              ],
              "type": "Buffer",
            },
            "key": Object {
              "data": Array [
                10,
                45,
                45,
                45,
                45,
                45,
                66,
                69,
                71,
                73,
                78,
                32,
                80,
                82,
                73,
                86,
                65,
                84,
                69,
                32,
                75,
                69,
                89,
                45,
                45,
                45,
                45,
                45,
                10,
                45,
                45,
                45,
                45,
                45,
                69,
                78,
                68,
                32,
                80,
                82,
                73,
                86,
                65,
                84,
                69,
                32,
                75,
                69,
                89,
                45,
                45,
                45,
                45,
                45,
                10,
              ],
              "type": "Buffer",
            },
            "passphrase": "foobar",
          },
          "url": "https://coolsite.net/issue/1",
        }
      `);
    });

    it('it should throw an error', async () => {
      requestMock.mockImplementation(() => {
        const error: AxiosError = new Error('An error has occurred') as AxiosError;
        error.response = { statusText: 'Required field' } as AxiosResponse;
        throw error;
      });

      await expect(service.updateIncident(incident)).rejects.toThrow(
        '[Action][Webhook - Case Management]: Unable to update case with id 1. Error: An error has occurred.  Reason: Required field'
      );
    });

    it('it should throw if the request is not a JSON', async () => {
      requestMock.mockImplementation(() =>
        createAxiosResponse({ data: { id: '1' }, headers: { ['content-type']: 'text/html' } })
      );

      await expect(service.updateIncident(incident)).rejects.toThrow(
        '[Action][Webhook - Case Management]: Unable to update case with id 1. Error: Unsupported content type: text/html in GET https://example.com. Supported content types: application/json.'
      );
    });

    it('it should throw if the request status is a 204 and has data', async () => {
      requestMock.mockImplementation(() =>
        createAxiosResponse({
          data: 'some data',
          headers: { ['content-type']: 'text/html' },
          status: 204,
        })
      );

      await expect(service.updateIncident(incident)).rejects.toThrow(
        '[Action][Webhook - Case Management]: Unable to update case with id 1. Error: Unsupported content type: text/html in GET https://example.com. Supported content types: application/json.'
      );
    });

    it('it should NOT throw if the request status is a 204 and is empty', async () => {
      // Initial mock for the update call
      requestMock.mockImplementationOnce(() =>
        createAxiosResponse({
          data: undefined,
          headers: { ['content-type']: 'text/html' },
          status: 204,
        })
      );

      // Second mock for the getIncident call inside updateIncident
      requestMock.mockImplementationOnce(() =>
        createAxiosResponse({
          data: {
            id: '1',
            key: 'CK-1',
          },
        })
      );

      await expect(service.updateIncident(incident)).resolves.toEqual({
        id: '1',
        title: 'CK-1',
        pushedDate: mockTime.toISOString(),
        url: 'https://coolsite.net/browse/CK-1',
      });
    });
  });

  describe('createComment', () => {
    const commentReq = {
      incidentId: '1',
      comment: {
        comment: 'comment',
        commentId: 'comment-1',
      },
    };
    it('it creates the comment correctly', async () => {
      requestMock.mockImplementation(() =>
        createAxiosResponse({
          data: {
            id: '1',
            key: 'CK-1',
          },
        })
      );

      await service.createComment(commentReq);

      expect(requestMock.mock.calls[0][0].data).toEqual('{"body":"comment"}');
    });

    it('it should call request with correct arguments', async () => {
      requestMock.mockImplementation(() =>
        createAxiosResponse({
          data: {
            id: '1',
            key: 'CK-1',
          },
        })
      );

      await service.createComment(commentReq);

      expect(requestMock).toHaveBeenCalledWith({
        axios,
        logger,
        method: WebhookMethods.POST,
        configurationUtilities,
        sslOverrides: defaultSSLOverrides,
        url: 'https://coolsite.net/issue/1/comment',
        data: `{"body":"comment"}`,
        connectorUsageCollector: expect.any(ConnectorUsageCollector),
        secretHeaderNames: [],
      });
    });

    it('it should call request with correct arguments when authType=SSL', async () => {
      requestMock.mockImplementation(() =>
        createAxiosResponse({
          data: {
            id: '1',
            key: 'CK-1',
          },
        })
      );

      await sslService.createComment(commentReq);

      // irrelevant snapshot content
      delete requestMock.mock.calls[0][0].configurationUtilities;
      expect(requestMock.mock.calls[0][0]).toMatchInlineSnapshot(`
        Object {
          "axios": [Function],
          "connectorUsageCollector": ConnectorUsageCollector {
            "connectorId": "test-connector-id",
            "connectorTypeId": undefined,
            "logger": Object {
              "context": Array [],
              "debug": [MockFunction],
              "error": [MockFunction],
              "fatal": [MockFunction],
              "get": [MockFunction],
              "info": [MockFunction],
              "isLevelEnabled": [MockFunction],
              "log": [MockFunction],
              "trace": [MockFunction],
              "warn": [MockFunction],
            },
            "operation": undefined,
            "subAction": undefined,
            "usage": Object {
              "requestBodyBytes": 0,
            },
          },
          "data": "{\\"body\\":\\"comment\\"}",
          "logger": Object {
            "context": Array [],
            "debug": [MockFunction],
            "error": [MockFunction],
            "fatal": [MockFunction],
            "get": [MockFunction],
            "info": [MockFunction],
            "isLevelEnabled": [MockFunction],
            "log": [MockFunction],
            "trace": [MockFunction],
            "warn": [MockFunction],
          },
          "method": "post",
          "secretHeaderNames": Array [],
          "sslOverrides": Object {
            "cert": Object {
              "data": Array [
                10,
                45,
                45,
                45,
                45,
                45,
                66,
                69,
                71,
                73,
                78,
                32,
                67,
                69,
                82,
                84,
                73,
                70,
                73,
                67,
                65,
                84,
                69,
                45,
                45,
                45,
                45,
                45,
                10,
                45,
                45,
                45,
                45,
                45,
                69,
                78,
                68,
                32,
                67,
                69,
                82,
                84,
                73,
                70,
                73,
                67,
                65,
                84,
                69,
                45,
                45,
                45,
                45,
                45,
                10,
              ],
              "type": "Buffer",
            },
            "key": Object {
              "data": Array [
                10,
                45,
                45,
                45,
                45,
                45,
                66,
                69,
                71,
                73,
                78,
                32,
                80,
                82,
                73,
                86,
                65,
                84,
                69,
                32,
                75,
                69,
                89,
                45,
                45,
                45,
                45,
                45,
                10,
                45,
                45,
                45,
                45,
                45,
                69,
                78,
                68,
                32,
                80,
                82,
                73,
                86,
                65,
                84,
                69,
                32,
                75,
                69,
                89,
                45,
                45,
                45,
                45,
                45,
                10,
              ],
              "type": "Buffer",
            },
            "passphrase": "foobar",
          },
          "url": "https://coolsite.net/issue/1/comment",
        }
      `);
    });

    it('it should throw an error', async () => {
      requestMock.mockImplementation(() => {
        const error: AxiosError = new Error('An error has occurred') as AxiosError;
        error.response = { statusText: 'Required field' } as AxiosResponse;
        throw error;
      });

      await expect(service.createComment(commentReq)).rejects.toThrow(
        '[Action][Webhook - Case Management]: Unable to create comment at case with id 1. Error: An error has occurred.  Reason: Required field'
      );
    });

    it('it should throw if the request is not a JSON', async () => {
      requestMock.mockImplementation(() =>
        createAxiosResponse({ data: { id: '1' }, headers: { ['content-type']: 'text/html' } })
      );

      await expect(service.createComment(commentReq)).rejects.toThrow(
        '[Action][Webhook - Case Management]: Unable to create comment at case with id 1. Error: Unsupported content type: text/html in GET https://example.com. Supported content types: application/json.'
      );
    });

    it('it fails silently if createCommentUrl is missing', async () => {
      service = createExternalService(
        actionId,
        {
          config: { ...config, createCommentUrl: '' },
          secrets,
        },
        logger,
        configurationUtilities,
        connectorUsageCollector
      );
      const res = await service.createComment(commentReq);
      expect(requestMock).not.toHaveBeenCalled();
      expect(res).toBeUndefined();
    });

    it('it fails silently if createCommentJson is missing', async () => {
      service = createExternalService(
        actionId,
        {
          config: { ...config, createCommentJson: '' },
          secrets,
        },
        logger,
        configurationUtilities,
        connectorUsageCollector
      );
      const res = await service.createComment(commentReq);
      expect(requestMock).not.toHaveBeenCalled();
      expect(res).toBeUndefined();
    });

    it('properly encodes external system id as string in request body', async () => {
      requestMock.mockImplementation(() =>
        createAxiosResponse({
          data: {
            id: '1',
            key: 'CK-1',
          },
        })
      );
      service = createExternalService(
        actionId,
        {
          config: {
            ...config,
            createCommentJson: '{"body":{{{case.comment}}},"id":{{{external.system.id}}}}',
          },
          secrets,
        },
        logger,
        configurationUtilities,
        connectorUsageCollector
      );
      await service.createComment(commentReq);
      expect(requestMock).toHaveBeenCalledWith({
        axios,
        logger,
        method: WebhookMethods.POST,
        configurationUtilities,
        url: 'https://coolsite.net/issue/1/comment',
        data: `{"body":"comment","id":"1"}`,
        sslOverrides: defaultSSLOverrides,
        connectorUsageCollector: expect.any(ConnectorUsageCollector),
        secretHeaderNames: [],
      });
    });

    it('properly encodes external system id as number in request body', async () => {
      const commentReq2 = {
        incidentId: 1 as unknown as string,
        comment: {
          comment: 'comment',
          commentId: 'comment-1',
        },
      };
      requestMock.mockImplementation(() =>
        createAxiosResponse({
          data: {
            id: '1',
            key: 'CK-1',
          },
        })
      );
      service = createExternalService(
        actionId,
        {
          config: {
            ...config,
            createCommentJson: '{"body":{{{case.comment}}},"id":{{{external.system.id}}}}',
          },
          secrets,
        },
        logger,
        configurationUtilities,
        connectorUsageCollector
      );
      await service.createComment(commentReq2);
      expect(requestMock).toHaveBeenCalledWith({
        axios,
        logger,
        method: WebhookMethods.POST,
        configurationUtilities,
        url: 'https://coolsite.net/issue/1/comment',
        data: `{"body":"comment","id":1}`,
        sslOverrides: defaultSSLOverrides,
        connectorUsageCollector: expect.any(ConnectorUsageCollector),
        secretHeaderNames: [],
      });
    });
  });

  describe('bad urls', () => {
    beforeAll(() => {
      service = createExternalService(
        actionId,
        {
          config,
          secrets,
        },
        logger,
        {
          ...configurationUtilities,
          ensureUriAllowed: jest.fn().mockImplementation(() => {
            throw new Error('Uri not allowed');
          }),
        },
        connectorUsageCollector
      );
    });

    beforeEach(() => {
      jest.clearAllMocks();
    });
    it('getIncident- throws for bad url', async () => {
      await expect(service.getIncident('whack')).rejects.toThrow(
        '[Action][Webhook - Case Management]: Unable to get case with id whack. Error: Invalid Get case URL: Error: error configuring connector action: Uri not allowed.'
      );
    });
    it('createIncident- throws for bad url', async () => {
      const incident = {
        incident: {
          title: 'title',
          description: 'desc',
          tags: ['hello', 'world'],
          id: '10006',
          severity: 'High',
          status: 'Open',
        },
      };

      await expect(service.createIncident(incident)).rejects.toThrow(
        '[Action][Webhook - Case Management]: Unable to create case. Error: Invalid Create case URL: Error: error configuring connector action: Uri not allowed.'
      );
    });
    it('updateIncident- throws for bad url', async () => {
      const incident = {
        incidentId: '123',
        incident: {
          title: 'title',
          description: 'desc',
          tags: ['hello', 'world'],
          id: '10006',
          severity: 'High',
          status: 'Open',
        },
      };

      await expect(service.updateIncident(incident)).rejects.toThrow(
        '[Action][Webhook - Case Management]: Unable to update case with id 123. Error: Invalid Update case URL: Error: error configuring connector action: Uri not allowed.'
      );
    });
    it('createComment- throws for bad url', async () => {
      const commentReq = {
        incidentId: '1',
        comment: {
          comment: 'comment',
          commentId: 'comment-1',
        },
      };
      await expect(service.createComment(commentReq)).rejects.toThrow(
        '[Action][Webhook - Case Management]: Unable to create comment at case with id 1. Error: Invalid Create comment URL: Error: error configuring connector action: Uri not allowed.'
      );
    });
  });

  describe('bad protocol', () => {
    beforeAll(() => {
      service = createExternalService(
        actionId,
        {
          config: {
            ...config,
            getIncidentUrl: 'ftp://bad.com',
            createIncidentUrl: 'ftp://bad.com',
            updateIncidentUrl: 'ftp://bad.com',
            createCommentUrl: 'ftp://bad.com',
          },
          secrets,
        },
        logger,
        configurationUtilities,
        connectorUsageCollector
      );
    });

    beforeEach(() => {
      jest.clearAllMocks();
    });
    it('getIncident- throws for bad protocol', async () => {
      await expect(service.getIncident('whack')).rejects.toThrow(
        '[Action][Webhook - Case Management]: Unable to get case with id whack. Error: Invalid Get case URL: Error: Invalid protocol.'
      );
    });
    it('createIncident- throws for bad protocol', async () => {
      const incident = {
        incident: {
          title: 'title',
          description: 'desc',
          tags: ['hello', 'world'],
          id: '10006',
          severity: 'High',
          status: 'Open',
        },
      };

      await expect(service.createIncident(incident)).rejects.toThrow(
        '[Action][Webhook - Case Management]: Unable to create case. Error: Invalid Create case URL: Error: Invalid protocol.'
      );
    });
    it('updateIncident- throws for bad protocol', async () => {
      const incident = {
        incidentId: '123',
        incident: {
          title: 'title',
          description: 'desc',
          tags: ['hello', 'world'],
          id: '10006',
          severity: 'High',
          status: 'Open',
        },
      };

      await expect(service.updateIncident(incident)).rejects.toThrow(
        '[Action][Webhook - Case Management]: Unable to update case with id 123. Error: Invalid Update case URL: Error: Invalid protocol.'
      );
    });
    it('createComment- throws for bad protocol', async () => {
      const commentReq = {
        incidentId: '1',
        comment: {
          comment: 'comment',
          commentId: 'comment-1',
        },
      };
      await expect(service.createComment(commentReq)).rejects.toThrow(
        '[Action][Webhook - Case Management]: Unable to create comment at case with id 1. Error: Invalid Create comment URL: Error: Invalid protocol.'
      );
    });
  });

  describe('escape urls', () => {
    beforeAll(() => {
      service = createExternalService(
        actionId,
        {
          config,
          secrets,
        },
        logger,
        {
          ...configurationUtilities,
        },
        connectorUsageCollector
      );
      requestMock.mockImplementation(() =>
        createAxiosResponse({
          data: {
            id: '../../malicious-app/malicious-endpoint/',
            key: '../../malicious-app/malicious-endpoint/',
          },
        })
      );
    });

    beforeEach(() => {
      jest.clearAllMocks();
    });
    it('getIncident- escapes url', async () => {
      await service.getIncident('../../malicious-app/malicious-endpoint/');
      expect(requestMock.mock.calls[0][0].url).toEqual(
        'https://coolsite.net/issue/..%2F..%2Fmalicious-app%2Fmalicious-endpoint%2F'
      );
    });

    it('createIncident- escapes url', async () => {
      const incident = {
        incident: {
          title: 'title',
          description: 'desc',
          tags: ['hello', 'world'],
          id: '10006',
          severity: 'High',
          status: 'Open',
        },
      };
      const res = await service.createIncident(incident);
      expect(res.url).toEqual(
        'https://coolsite.net/browse/..%2F..%2Fmalicious-app%2Fmalicious-endpoint%2F'
      );
    });

    it('updateIncident- escapes url', async () => {
      const incident = {
        incidentId: '../../malicious-app/malicious-endpoint/',
        incident: {
          title: 'title',
          description: 'desc',
          tags: ['hello', 'world'],
          id: '10006',
          severity: 'High',
          status: 'Open',
        },
      };

      await service.updateIncident(incident);
      expect(requestMock.mock.calls[0][0].url).toEqual(
        'https://coolsite.net/issue/..%2F..%2Fmalicious-app%2Fmalicious-endpoint%2F'
      );
    });
    it('createComment- escapes url', async () => {
      const commentReq = {
        incidentId: '../../malicious-app/malicious-endpoint/',
        comment: {
          comment: 'comment',
          commentId: 'comment-1',
        },
      };

      await service.createComment(commentReq);
      expect(requestMock.mock.calls[0][0].url).toEqual(
        'https://coolsite.net/issue/..%2F..%2Fmalicious-app%2Fmalicious-endpoint%2F/comment'
      );
    });
  });
});
