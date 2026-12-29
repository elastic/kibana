/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import axios from 'axios';
import type { ActionContext, AuthContext, AuthTypeDef } from '../../connector_spec';
import { OAuthAuthorizationCode } from '../../auth_types/oauth_authorization_code';
import { ZendeskConnector } from './zendesk';

describe('ZendeskConnector', () => {
  const mockClient = {
    get: jest.fn(),
    post: jest.fn(),
  };

  const mockContext = {
    client: mockClient,
    config: { subdomain: 'test-company' },
    log: { debug: jest.fn() },
  } as unknown as ActionContext;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('auth', () => {
    const findType = (type: string) =>
      ZendeskConnector.auth?.types.find(
        (t): t is AuthTypeDef => typeof t === 'object' && t.type === type
      );

    it('sends the client credentials in the token request body instead of a Basic header', async () => {
      const defaults = findType('oauth_authorization_code')?.defaults;
      const getToken = jest.fn().mockResolvedValue('Bearer access-token');
      const ctx = {
        logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
        getCustomHostSettings: () => undefined,
        getToken,
        proxySettings: undefined,
        sslSettings: { verificationMode: 'full' as const },
      } as unknown as AuthContext;

      await OAuthAuthorizationCode.configure(ctx, axios.create(), {
        authorizationUrl: 'https://test-company.zendesk.com/oauth/authorizations/new',
        tokenUrl: 'https://test-company.zendesk.com/oauth/tokens',
        clientId: 'client-id',
        clientSecret: 'client-secret',
        ...defaults,
      });

      expect(getToken).toHaveBeenCalledWith(
        expect.objectContaining({ tokenEndpointAuthMethod: 'client_secret_post' })
      );
    });
  });

  describe('subdomain', () => {
    const hostileSubdomains = ['evil.example#', 'evil.example/', 'a.b', 'a b', '-a', 'a-', 'a@b'];

    it.each(hostileSubdomains)('rejects %j when the connector is saved', (subdomain) => {
      expect(ZendeskConnector.schema?.safeParse({ subdomain }).success).toBe(false);
    });

    it.each(['your-company', 'Acme1', ' acme '])('accepts %j', (subdomain) => {
      expect(ZendeskConnector.schema?.safeParse({ subdomain }).success).toBe(true);
    });

    it.each(hostileSubdomains)(
      'never sends a request to the host built from %j',
      async (subdomain) => {
        const ctx = { ...mockContext, config: { subdomain } } as unknown as ActionContext;

        await expect(
          ZendeskConnector.actions.search.handler(ctx, { query: 'status:open' })
        ).rejects.toThrow('is not valid for {subdomain}');
        expect(mockClient.get).not.toHaveBeenCalled();
      }
    );
  });

  describe('search action', () => {
    it('should call Zendesk search API', async () => {
      const mockResponse = { data: { results: [], count: 0 } };
      mockClient.get.mockResolvedValue(mockResponse);

      await ZendeskConnector.actions.search.handler(mockContext, {
        query: 'status:open',
      });

      expect(mockClient.get).toHaveBeenCalledWith(
        'https://test-company.zendesk.com/api/v2/search',
        expect.objectContaining({
          params: { query: 'status:open' },
        })
      );
    });
  });

  describe('listTickets action', () => {
    it('should call Zendesk tickets list API', async () => {
      const mockResponse = { data: { tickets: [] } };
      mockClient.get.mockResolvedValue(mockResponse);

      await ZendeskConnector.actions.listTickets.handler(mockContext, {
        page: 1,
        perPage: 25,
      });

      expect(mockClient.get).toHaveBeenCalledWith(
        'https://test-company.zendesk.com/api/v2/tickets',
        expect.objectContaining({
          params: { page: 1, per_page: 25 },
        })
      );
    });
  });

  describe('getTicket action', () => {
    it('should call Zendesk get ticket API', async () => {
      const mockResponse = { data: { ticket: { id: 123 } } };
      mockClient.get.mockResolvedValue(mockResponse);

      await ZendeskConnector.actions.getTicket.handler(mockContext, {
        ticketId: '123',
      });

      expect(mockClient.get).toHaveBeenCalledWith(
        'https://test-company.zendesk.com/api/v2/tickets/123',
        expect.objectContaining({
          params: { include: 'comment_count' },
        })
      );
    });
  });

  describe('whoAmI action', () => {
    it('should call Zendesk users/me API', async () => {
      const mockResponse = { data: { user: { id: 1, email: 'agent@test.com' } } };
      mockClient.get.mockResolvedValue(mockResponse);

      await ZendeskConnector.actions.whoAmI.handler(mockContext, {});

      expect(mockClient.get).toHaveBeenCalledWith(
        'https://test-company.zendesk.com/api/v2/users/me'
      );
    });
  });

  describe('getTicketComments action', () => {
    it('should call Zendesk get ticket comments API', async () => {
      const mockResponse = { data: { comments: [] } };
      mockClient.get.mockResolvedValue(mockResponse);

      await ZendeskConnector.actions.getTicketComments.handler(mockContext, {
        ticketId: '456',
      });

      expect(mockClient.get).toHaveBeenCalledWith(
        'https://test-company.zendesk.com/api/v2/tickets/456/comments',
        expect.objectContaining({
          params: {},
        })
      );
    });

    it('should pass optional params to the API', async () => {
      const mockResponse = { data: { comments: [] } };
      mockClient.get.mockResolvedValue(mockResponse);

      await ZendeskConnector.actions.getTicketComments.handler(mockContext, {
        ticketId: '789',
        page: 2,
        perPage: 10,
        include: 'users',
        includeInlineImages: true,
      });

      expect(mockClient.get).toHaveBeenCalledWith(
        'https://test-company.zendesk.com/api/v2/tickets/789/comments',
        expect.objectContaining({
          params: {
            page: 2,
            per_page: 10,
            include: 'users',
            include_inline_images: true,
          },
        })
      );
    });
  });

  // ===========================================================================
  // test handler
  // ===========================================================================

  describe('test handler', () => {
    const testSpec = ZendeskConnector.test;

    it('should call /users/me and return {}', async () => {
      mockClient.get.mockResolvedValue({ data: { user: { id: 1, name: 'Alice' } } });

      const result = await testSpec.handler(mockContext);

      expect(mockClient.get).toHaveBeenCalledWith(
        'https://test-company.zendesk.com/api/v2/users/me'
      );
      expect(result).toEqual({});
    });

    it('should throw when the API call fails', async () => {
      mockClient.get.mockRejectedValue(new Error('Unauthorized'));

      await expect(testSpec.handler(mockContext)).rejects.toThrow('Unauthorized');
    });
  });
});
