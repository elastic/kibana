/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import {
  findSessionCookie,
  INTERNAL_ORIGIN_HEADER,
  postTokenLogin,
  tokenLoginBody,
} from '../fixtures/token_helpers';

apiTest.describe('Token authentication: login', { tag: ['@local-stateful-classic'] }, () => {
  apiTest('accepts valid login credentials as 200 status', async ({ apiClient, config }) => {
    const response = await postTokenLogin(apiClient, {
      body: tokenLoginBody(config.auth.username, config.auth.password),
    });

    expect(response).toHaveStatusCode(200);
  });

  apiTest('sets HttpOnly cookie with valid login', async ({ apiClient, config }) => {
    const response = await postTokenLogin(apiClient, {
      body: tokenLoginBody(config.auth.username, config.auth.password),
    });
    expect(response).toHaveStatusCode(200);

    const cookie = findSessionCookie(response.headers['set-cookie']);
    expect(cookie).toBeDefined();
    expect(cookie?.httpOnly).toBe(true);
  });

  apiTest(
    'rejects without kbn-xsrf header as 400 status even if credentials are valid',
    async ({ apiClient, config }) => {
      // Scout restricts internal APIs, so send the origin header: without it the 400 would come from
      // the restriction rather than from the missing XSRF header this test is about.
      const response = await postTokenLogin(apiClient, {
        headers: INTERNAL_ORIGIN_HEADER,
        body: tokenLoginBody(config.auth.username, config.auth.password),
      });

      expect(response).toHaveStatusCode(400);
      expect(response.body.message).toContain('kbn-xsrf');
      expect(findSessionCookie(response.headers['set-cookie'])).toBeUndefined();
    }
  );

  apiTest('rejects without credentials as 400 status', async ({ apiClient }) => {
    const response = await postTokenLogin(apiClient);

    expect(response).toHaveStatusCode(400);
    expect(findSessionCookie(response.headers['set-cookie'])).toBeUndefined();
  });

  apiTest('rejects without password as 400 status', async ({ apiClient, config }) => {
    const response = await postTokenLogin(apiClient, {
      body: {
        providerType: 'token',
        providerName: 'token',
        currentURL: '/',
        params: { username: config.auth.username },
      },
    });

    expect(response).toHaveStatusCode(400);
    expect(findSessionCookie(response.headers['set-cookie'])).toBeUndefined();
  });

  apiTest('rejects without username as 400 status', async ({ apiClient, config }) => {
    const response = await postTokenLogin(apiClient, {
      body: {
        providerType: 'token',
        providerName: 'token',
        currentURL: '/',
        params: { password: config.auth.password },
      },
    });

    expect(response).toHaveStatusCode(400);
    expect(findSessionCookie(response.headers['set-cookie'])).toBeUndefined();
  });

  apiTest('rejects invalid credentials as 401 status', async ({ apiClient, config }) => {
    const response = await postTokenLogin(apiClient, {
      body: tokenLoginBody(config.auth.username, 'notvalidpassword'),
    });

    expect(response).toHaveStatusCode(401);
    expect(findSessionCookie(response.headers['set-cookie'])).toBeUndefined();
  });
});
