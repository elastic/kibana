/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DOMWindow } from 'jsdom';
import { JSDOM, ResourceLoader } from 'jsdom';

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import { OIDC_LABEL } from '../fixtures/oidc_helpers';

type PageWindow = DOMWindow & { __isScriptExecuted__: Promise<void> };

apiTest.describe(
  `OpenID Connect Implicit Flow authentication (${OIDC_LABEL}): finishing handshake`,
  { tag: ['@local-stateful-classic'] },
  () => {
    apiTest(
      'should return an HTML page that will parse URL fragment',
      async ({ apiClient, config }) => {
        const response = await apiClient.get('/api/security/oidc/implicit', {
          responseType: 'text',
        });
        expect(response).toHaveStatusCode(200);

        const dom = new JSDOM(response.body, {
          url: config.hosts.kibana,
          runScripts: 'dangerously',
          // The server certificate is not signed by a certificate authority that JSDOM trusts.
          resources: new ResourceLoader({ strictSSL: false }),
          beforeParse(window) {
            // JSDOM doesn't support changing of `window.location` and throws an exception if script
            // tries to do that and we have to workaround this behaviour. We also need to wait until our
            // script is loaded and executed, __isScriptExecuted__ is used exactly for that.
            (window as PageWindow).__isScriptExecuted__ = new Promise<void>((resolve) => {
              Object.defineProperty(window, 'location', {
                value: {
                  href: 'https://kibana.com/api/security/oidc/implicit#token=some_token&access_token=some_access_token',
                  replace(newLocation: string) {
                    this.href = newLocation;
                    resolve();
                  },
                },
              });
            });
          },
        });

        await (dom.window as PageWindow).__isScriptExecuted__;

        // Check that proxy page is returned with proper headers.
        expect(response.headers['content-type']).toBe('text/html; charset=utf-8');
        expect(response.headers['cache-control']).toBe(
          'private, no-cache, no-store, must-revalidate'
        );
        expect(typeof response.headers['content-security-policy']).toBe('string');

        // Check that script that forwards URL fragment worked correctly.
        expect(dom.window.location.href).toBe(
          '/api/security/oidc/callback?authenticationResponseURI=https%3A%2F%2Fkibana.com%2Fapi%2Fsecurity%2Foidc%2Fimplicit%23token%3Dsome_token%26access_token%3Dsome_access_token'
        );
      }
    );
  }
);
