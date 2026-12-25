/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { applyDeprecations, configDeprecationFactory } from '@kbn/config';
import { configDeprecationsMock } from '@kbn/core/server/mocks';

import { config, configSchema } from './config';

describe('cloudIacProvisioner config', () => {
  it('accepts a url with a certificate, key and CA', () => {
    expect(() =>
      configSchema.validate({
        url: 'https://iac-provisioner.example',
        tls: {
          certificate: 'config/certs/kibana.crt',
          key: 'config/certs/kibana.key',
          ca: 'config/certs/ca.crt',
        },
      })
    ).not.toThrow();
  });

  it('accepts no url and no tls', () => {
    expect(configSchema.validate({})).toEqual({});
  });

  it('accepts a CA alone', () => {
    expect(() =>
      configSchema.validate({
        url: 'https://iac-provisioner.example',
        tls: { ca: 'config/certs/ca.crt' },
      })
    ).not.toThrow();
  });

  it('rejects a certificate without a key', () => {
    expect(() =>
      configSchema.validate({
        url: 'https://iac-provisioner.example',
        tls: { certificate: 'config/certs/kibana.crt' },
      })
    ).toThrow('certificate and key must be set together');
  });

  it('rejects a key without a certificate', () => {
    expect(() =>
      configSchema.validate({
        url: 'https://iac-provisioner.example',
        tls: { key: 'config/certs/kibana.key' },
      })
    ).toThrow('certificate and key must be set together');
  });

  it('rejects a list of CA paths', () => {
    expect(() =>
      configSchema.validate({
        url: 'https://iac-provisioner.example',
        tls: {
          certificate: 'config/certs/kibana.crt',
          key: 'config/certs/kibana.key',
          ca: ['config/certs/cluster-ca.crt', 'config/certs/mki-ca.crt'],
        },
      })
    ).toThrow();
  });

  it('rejects a url that is not http or https', () => {
    expect(() => configSchema.validate({ url: 'ftp://iac-provisioner.example' })).toThrow();
  });
});

describe('cloudIacProvisioner config deprecations', () => {
  const applyConfigDeprecations = (settings: Record<string, unknown>) => {
    const messages: string[] = [];
    const { config: migrated } = applyDeprecations(
      settings,
      config.deprecations!(configDeprecationFactory).map((deprecation) => ({
        deprecation,
        path: 'xpack.cloudIacProvisioner',
        context: configDeprecationsMock.createContext(),
      })),
      () =>
        ({ message }) =>
          messages.push(message)
    );
    return { migrated, messages };
  };

  it('moves the former Fleet keys to the plugin', () => {
    const { migrated, messages } = applyConfigDeprecations({
      xpack: {
        fleet: {
          iacProvisioner: {
            api: {
              url: 'https://iac-provisioner.example',
              tls: { certificate: '/tls.crt', key: '/tls.key', ca: '/ca.crt' },
            },
          },
        },
      },
    });

    expect(migrated).toEqual({
      xpack: {
        cloudIacProvisioner: {
          url: 'https://iac-provisioner.example',
          tls: { certificate: '/tls.crt', key: '/tls.key', ca: '/ca.crt' },
        },
      },
    });
    expect(messages).toHaveLength(4);
  });

  it('leaves the plugin keys alone', () => {
    const settings = { xpack: { cloudIacProvisioner: { url: 'https://iac-provisioner.example' } } };

    const { migrated, messages } = applyConfigDeprecations(settings);

    expect(migrated).toEqual(settings);
    expect(messages).toEqual([]);
  });
});
