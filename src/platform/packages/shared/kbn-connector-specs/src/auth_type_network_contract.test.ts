/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { webcrypto } from 'crypto';
import { readdirSync, readFileSync } from 'fs';
import { join, relative } from 'path';
import axios from 'axios';
import type { InternalAxiosRequestConfig } from 'axios';
import nock from 'nock';
import ts from 'typescript';
import { loggerMock } from '@kbn/logging-mocks';
import { authTypeSpecs } from '../server';
import type { AuthContext, NormalizedAuthType } from './connector_spec';
import { isDeclaredTokenUrl } from './declared_token_urls';
import { getSchemaForAuthType } from './lib/get_schema_for_auth_type';
import { sampleAuthSecrets } from './test/sample_auth_secrets';

const authDirectory = join(__dirname, 'auth_types');
const directNetworkModules =
  /^(?:node:)?(?:axios|node-fetch|undici|got|http|https|http2|net|tls|dgram)(?:\/|$)/;
const directNetworkGlobals = new Set(['fetch', 'WebSocket', 'XMLHttpRequest']);
const globalObjects = new Set(['globalThis', 'global', 'window', 'self']);

const getDirectNetworkUses = (name: string): string[] => {
  const file = ts.createSourceFile(
    name,
    readFileSync(join(authDirectory, name), 'utf8'),
    ts.ScriptTarget.Latest,
    true
  );
  const violations: string[] = [];
  const report = (node: ts.Node) => {
    const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
    violations.push(`${name}:${line + 1} uses ${node.getText(file)} directly`);
  };

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const importClause = ts.isImportDeclaration(node) ? node.importClause : undefined;
      const namedBindings = importClause?.namedBindings;
      const typeOnlyImport =
        importClause?.isTypeOnly ||
        (!importClause?.name &&
          namedBindings &&
          ts.isNamedImports(namedBindings) &&
          namedBindings.elements.length > 0 &&
          namedBindings.elements.every((element) => element.isTypeOnly));
      const isTypeOnly = ts.isExportDeclaration(node) ? node.isTypeOnly : typeOnlyImport;
      const moduleName = node.moduleSpecifier;
      if (
        !isTypeOnly &&
        moduleName &&
        ts.isStringLiteral(moduleName) &&
        directNetworkModules.test(moduleName.text)
      ) {
        report(moduleName);
      }
    }

    if (ts.isCallExpression(node)) {
      const { expression, arguments: args } = node;
      const [firstArg] = args;
      const isImportOrRequire =
        expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(expression) && expression.text === 'require');
      if (
        isImportOrRequire &&
        firstArg &&
        ts.isStringLiteralLike(firstArg) &&
        directNetworkModules.test(firstArg.text)
      ) {
        report(firstArg);
      }
    }

    if (ts.isIdentifier(node) && directNetworkGlobals.has(node.text)) {
      const { parent } = node;
      const isProperty = ts.isPropertyAccessExpression(parent) && parent.name === node;
      if (
        !ts.isTypeQueryNode(parent) &&
        (!isProperty ||
          (ts.isIdentifier(parent.expression) && globalObjects.has(parent.expression.text)))
      ) {
        report(node);
      }
    }
    if (
      ts.isElementAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      globalObjects.has(node.expression.text) &&
      ts.isStringLiteralLike(node.argumentExpression) &&
      directNetworkGlobals.has(node.argumentExpression.text)
    ) {
      report(node);
    }

    ts.forEachChild(node, visit);
  };

  visit(file);
  return violations;
};

const authTypes = Object.values(authTypeSpecs) as NormalizedAuthType[];
const tokenAuthTypes = new Set([
  'ears',
  'kubernetes_aks',
  'oauth_authorization_code',
  'oauth_client_credentials',
  'oauth_client_credentials_private_key_jwt',
  'oauth_jwt_bearer',
  'oauth_password',
]);
// These send their token request through the supplied client while configuring it, to a token
// URL they declare, so it follows Kibana's proxy settings and skips allowedHosts (#310665).
const clientTokenAuthTypes = new Set(['gcp_service_account', 'kubernetes_gke']);
const clientTokenResponse = JSON.stringify({ access_token: 'test-token', expires_in: 3600 });

// Forescout exchanges credentials through the supplied client before the first request (#309026).
const basicLogin = {
  path: '/api/login',
  token: 'test.header.signature',
};
// Cisco FMC exchanges credentials through the supplied client before the first request (#309587, #310730).
const basicHeaderLogin = {
  path: '/api/fmc_platform/v1/auth/generatetoken',
  tokenHeader: 'X-auth-access-token',
  token: 'test-session-token',
};
const testOrigin = 'https://connector-auth.invalid';
const vendorUrl = `${testOrigin}/`;
const loginUrl = `${testOrigin}${basicLogin.path}`;
const headerLoginUrl = `${testOrigin}${basicHeaderLogin.path}`;

describe('auth type network contract', () => {
  it('uses the supplied clients for network requests', () => {
    const authSources = readdirSync(authDirectory, { recursive: true, withFileTypes: true })
      .filter(
        (entry) => entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')
      )
      .map((entry) => relative(authDirectory, join(entry.parentPath, entry.name)))
      .sort();

    expect(authSources.flatMap(getDirectNetworkUses)).toEqual([]);
  });

  describe('while configuring and using auth', () => {
    const unmockedRequest = jest.fn();
    const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');

    beforeAll(() => {
      Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
      nock.disableNetConnect();
      nock.emitter.on('no match', unmockedRequest);
    });

    afterAll(() => {
      nock.emitter.off('no match', unmockedRequest);
      nock.enableNetConnect();
      if (originalCrypto) {
        Object.defineProperty(globalThis, 'crypto', originalCrypto);
      } else {
        Reflect.deleteProperty(globalThis, 'crypto');
      }
    });

    beforeEach(() => {
      unmockedRequest.mockClear();
      jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
        throw new Error('Use the auth context for outbound requests');
      });
    });

    afterEach(() => {
      try {
        expect(globalThis.fetch).not.toHaveBeenCalled();
        expect(unmockedRequest).not.toHaveBeenCalled();
      } finally {
        jest.restoreAllMocks();
      }
    });

    it.each(authTypes)('$id uses only the supplied clients', async (authType) => {
      const { schema } = getSchemaForAuthType(authType.id);
      const usesBasicLogin = authType.id === 'basic_login_token';
      const usesHeaderLogin = authType.id === 'basic_login_header_token';
      const secrets = sampleAuthSecrets(schema, {
        authType: authType.id,
        ...(usesBasicLogin ? { loginPath: basicLogin.path } : {}),
        ...(usesHeaderLogin
          ? { loginPath: basicHeaderLogin.path, tokenHeader: basicHeaderLogin.tokenHeader }
          : {}),
        ...(authType.id === 'kubernetes_eks' ? { region: 'us-east-1' } : {}),
        // The sampler leaves the optional TLS settings out, and some auth types only set up TLS
        // when one of them is there.
        ...('caCert' in schema.shape ? { caCert: 'test-ca', verificationMode: 'none' } : {}),
      });
      const getToken = jest.fn(async () => 'Bearer test-token');
      const ctx: AuthContext = {
        getCustomHostSettings: () => undefined,
        getToken,
        logger: loggerMock.create(),
        sslSettings: {},
      };
      const { tokenUrl: declaredTokenUrl, sentThroughClient = false } =
        authType.tokenRequests?.({}) ?? {};
      const isTokenRequest = (url = '') =>
        declaredTokenUrl !== undefined && isDeclaredTokenUrl([declaredTokenUrl], url);
      const adapter = jest.fn(async (config: InternalAxiosRequestConfig) => ({
        data: isTokenRequest(config.url)
          ? clientTokenResponse
          : usesBasicLogin && config.url === loginUrl
            ? basicLogin.token
            : {},
        status: 200,
        statusText: 'OK',
        headers:
          usesHeaderLogin && config.url === headerLoginUrl
            ? { [basicHeaderLogin.tokenHeader]: basicHeaderLogin.token }
            : {},
        config,
      }));
      const client = axios.create({ adapter });
      const expectedTokenRequests = tokenAuthTypes.has(authType.id) ? 1 : 0;
      const configureRequests = clientTokenAuthTypes.has(authType.id) ? 1 : 0;

      const configuredClient = await authType.configure(ctx, client, secrets);
      expect(configuredClient).toBe(client);
      expect(adapter).toHaveBeenCalledTimes(configureRequests);
      // Only a type that requests its token through the client may say so: that token URL is then
      // exempt from allowedHosts. A request sent while configuring must go to that URL.
      expect(sentThroughClient).toBe(configureRequests > 0);
      for (const [{ method, url }] of adapter.mock.calls) {
        expect({ method, url, declared: isTokenRequest(url) }).toEqual({
          method: 'post',
          url,
          declared: true,
        });
      }
      expect(getToken).toHaveBeenCalledTimes(expectedTokenRequests);

      await configuredClient.get(vendorUrl);
      const expectedClientRequests =
        configureRequests + (usesBasicLogin || usesHeaderLogin ? 2 : 1);
      expect(adapter).toHaveBeenCalledTimes(expectedClientRequests);
      if (usesBasicLogin) {
        expect(adapter).toHaveBeenNthCalledWith(
          1,
          expect.objectContaining({ method: 'post', url: loginUrl, maxRedirects: 0 })
        );
        expect(adapter).toHaveBeenNthCalledWith(
          2,
          expect.objectContaining({
            method: 'get',
            url: vendorUrl,
            headers: expect.objectContaining({ Authorization: basicLogin.token }),
          })
        );
      }
      expect(getToken).toHaveBeenCalledTimes(expectedTokenRequests);
      if (usesHeaderLogin) {
        expect(adapter).toHaveBeenNthCalledWith(
          1,
          expect.objectContaining({ method: 'post', url: headerLoginUrl, maxRedirects: 0 })
        );
        expect(adapter).toHaveBeenNthCalledWith(
          2,
          expect.objectContaining({
            method: 'get',
            url: vendorUrl,
            headers: expect.objectContaining({
              [basicHeaderLogin.tokenHeader]: basicHeaderLogin.token,
            }),
          })
        );
      }

      if (authType.getAuthHeaders) {
        getToken.mockClear();
        await authType.getAuthHeaders(ctx, secrets);
        expect(adapter).toHaveBeenCalledTimes(expectedClientRequests);
        expect(getToken).toHaveBeenCalledTimes(expectedTokenRequests);
      }
    });
  });
});
