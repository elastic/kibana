/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OpenApiDocument } from '../schema/types';
import { combineEmulators, emulatorCredential } from './combine_emulators';
import { createEmulatorFetch } from './create_emulator_fetch';
import {
  selfHostedSpec,
  anyHostSpec,
  regionHostSpec,
  vendorSpec,
  bearer,
} from './__fixtures__/vendor_specs';

describe('combineEmulators', () => {
  describe('with a connector whose relative server matches any host', () => {
    const createWithSelfHosted = () =>
      combineEmulators({
        self_hosted: createEmulatorFetch({ specs: [selfHostedSpec] }),
        vendor: createEmulatorFetch({ specs: [vendorSpec] }),
      });

    it('routes to the connector whose specs name the host, even when it comes later', async () => {
      const { fetch, calls } = createWithSelfHosted();

      const response = await fetch('https://api.vendor.example/v2/scrape', { method: 'POST' });

      expect(response.status).toBe(204);
      expect(calls).toEqual([
        expect.objectContaining({ connector: 'vendor', operation: 'scrape', status: 204 }),
      ]);
    });

    it('routes token requests to the connector whose specs name the token host', async () => {
      const { fetch, calls } = createWithSelfHosted();

      await fetch('https://auth.vendor.example/a/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=client_credentials&client_id=id',
      });

      expect(calls).toEqual([expect.objectContaining({ connector: 'vendor', token: true })]);
    });

    it('reaches the relative server on hosts no spec names only with its credential', async () => {
      const { fetch, calls, answers, namesHost } = createWithSelfHosted();
      const url = 'https://argocd.internal.example/x/y';

      const untagged = await fetch(url);
      expect(untagged.status).toBe(404);
      expect(await untagged.json()).toEqual(
        expect.objectContaining({
          detail: expect.stringContaining(
            `self_hosted match it on any host, so send the credential of the connector it's for: ${emulatorCredential(
              'self_hosted'
            )}`
          ),
        })
      );
      expect((await fetch(url, bearer(emulatorCredential('self_hosted')))).status).toBe(204);

      expect(calls).toEqual([
        expect.objectContaining({ status: 404 }),
        expect.objectContaining({ connector: 'self_hosted', operation: 'getItem' }),
      ]);
      expect(answers('GET', new URL(url))).toBe(true);
      expect(namesHost('GET', new URL(url))).toBe(false);
    });

    it('reaches the relative server untagged when it is the only connector', async () => {
      const { fetch } = combineEmulators({
        self_hosted: createEmulatorFetch({ specs: [selfHostedSpec] }),
      });

      expect((await fetch('https://argocd.internal.example/x/y')).status).toBe(204);
    });

    it('lets the credential pick the relative server on a named host', async () => {
      const { fetch, calls } = createWithSelfHosted();

      await fetch('https://api.vendor.example/x/y', bearer(emulatorCredential('self_hosted')));

      expect(calls).toEqual([expect.objectContaining({ connector: 'self_hosted' })]);
    });
  });

  describe('with a connector whose server is only a host variable', () => {
    const createWithAnyHost = (spec: OpenApiDocument) =>
      combineEmulators({
        any_host: createEmulatorFetch({ specs: [spec] }),
        vendor: createEmulatorFetch({ specs: [vendorSpec] }),
      });

    it('routes to the connector whose specs name the host, even when it comes later', async () => {
      const { fetch, calls, namesHost } = createWithAnyHost(anyHostSpec);

      await fetch('https://api.vendor.example/v2/scrape', { method: 'POST' });

      expect(calls).toEqual([
        expect.objectContaining({ connector: 'vendor', operation: 'scrape' }),
      ]);
      expect(namesHost('GET', new URL('https://okta.internal.example/x/y'))).toBe(false);
    });

    it('reaches that server on hosts no spec names only with its credential', async () => {
      const { fetch, calls } = createWithAnyHost(anyHostSpec);
      const url = 'https://okta.internal.example/x/y';

      expect((await fetch(url)).status).toBe(404);
      expect((await fetch(url, bearer(emulatorCredential('any_host')))).status).toBe(204);
      expect(calls).toEqual([
        expect.objectContaining({ status: 404 }),
        expect.objectContaining({ connector: 'any_host', operation: 'getItem' }),
      ]);
    });

    it('names the host when an enum limits the variable', () => {
      const { namesHost } = createWithAnyHost(regionHostSpec);

      expect(namesHost('GET', new URL('https://eu.region.example/x/y'))).toBe(true);
      expect(namesHost('GET', new URL('https://other.example/x/y'))).toBe(false);
    });

    it('names the host when only the scheme is a variable', async () => {
      const { fetch, calls } = combineEmulators({
        self_hosted: createEmulatorFetch({ specs: [selfHostedSpec] }),
        scheme: createEmulatorFetch({
          specs: [
            {
              ...selfHostedSpec,
              servers: [
                {
                  url: '{scheme}://api.scheme.example',
                  variables: { scheme: { default: 'https', enum: ['http', 'https'] } },
                },
              ],
            },
          ],
        }),
      });

      await fetch('https://api.scheme.example/x/y');

      expect(calls).toEqual([expect.objectContaining({ connector: 'scheme' })]);
    });

    it('names the host of an absolute token URL', async () => {
      const { fetch, calls } = combineEmulators({
        self_hosted: createEmulatorFetch({ specs: [selfHostedSpec] }),
        any_host: createEmulatorFetch({
          specs: [
            {
              ...anyHostSpec,
              components: {
                securitySchemes: {
                  oauth: {
                    type: 'oauth2',
                    flows: {
                      clientCredentials: {
                        tokenUrl: 'https://login.any.example/oauth/token',
                        scopes: {},
                      },
                    },
                  },
                },
              },
            },
          ],
        }),
      });

      const response = await fetch('https://login.any.example/oauth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=client_credentials&client_id=id',
      });

      expect(response.status).toBe(200);
      expect(calls).toEqual([expect.objectContaining({ connector: 'any_host', token: true })]);
    });
  });
});
