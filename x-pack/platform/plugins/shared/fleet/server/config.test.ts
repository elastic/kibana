/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { applyDeprecations, configDeprecationFactory } from '@kbn/config';
import { configDeprecationsMock } from '@kbn/core/server/mocks';

import { config } from './config';

const applyConfigDeprecations = (fleetSettings: Record<string, any> = {}) => {
  const deprecationContext = configDeprecationsMock.createContext();
  const deprecations = config.deprecations!(configDeprecationFactory);
  const deprecationMessages: string[] = [];
  const configPaths: string[] = [];
  const { config: migrated } = applyDeprecations(
    {
      xpack: {
        fleet: fleetSettings,
      },
    },
    deprecations.map((deprecation) => ({
      deprecation,
      path: 'xpack.fleet',
      context: deprecationContext,
    })),
    () =>
      ({ message, configPath }) => {
        deprecationMessages.push(message);
        configPaths.push(configPath);
      }
  );
  return {
    configPaths,
    messages: deprecationMessages,
    migrated,
  };
};

describe('Config schema', () => {
  it('defaults internal.registry.spec.max to 3.8 so package-spec 3.8.0 columnar packages are discoverable', () => {
    const validated = config.schema.validate({});
    expect(validated.internal.registry.spec).toEqual({ min: '2.3', max: '3.8' });
  });

  it('takes a provisioning callback verifier URL per cloud provider, for tests', () => {
    const validated = config.schema.validate({
      developer: { provisioningCallbackVerifierUrls: { aws: 'http://localhost:8091/' } },
    });
    expect(validated.developer.provisioningCallbackVerifierUrls).toEqual({
      aws: 'http://localhost:8091/',
    });
  });

  it('refuses a provisioning callback verifier URL that is not on the loopback interface', () => {
    // Whoever answers there decides which account a report is accepted from: a test stand-in on
    // the same host, never a service somewhere else.
    expect(() =>
      config.schema.validate({
        developer: { provisioningCallbackVerifierUrls: { aws: 'https://sts.example.com/' } },
      })
    ).toThrow(/loopback/);
    expect(
      config.schema.validate({
        developer: { provisioningCallbackVerifierUrls: { aws: 'http://127.0.0.1:8091/' } },
      }).developer.provisioningCallbackVerifierUrls
    ).toEqual({ aws: 'http://127.0.0.1:8091/' });
  });

  it('refuses a provisioning callback verifier URL for something that is not a cloud provider', () => {
    expect(() =>
      config.schema.validate({
        developer: { provisioningCallbackVerifierUrls: { lambda: 'http://localhost:8091/' } },
      })
    ).toThrow(/provisioningCallbackVerifierUrls/);
  });

  it('should not allow to specify both default output in xpack.fleet.ouputs and xpack.fleet.agents.elasticsearch.hosts ', () => {
    expect(() => {
      config.schema.validate({
        agents: { elasticsearch: { hosts: ['https://elasticsearch:9200'] } },
        outputs: [
          {
            id: 'test',
            name: 'test output',
            type: 'elasticsearch',
            hosts: ['http://elasticsearch:9200'],
            is_default: true,
            is_default_monitoring: true,
          },
        ],
      });
    }).toThrowErrorMatchingInlineSnapshot(
      `"xpack.fleet.agents.elasticsearch.hosts should not be used when defining default outputs in xpack.fleet.outputs, please remove it."`
    );
  });

  it('should allow to specify both outputs in xpack.fleet.ouputs without default outputs and xpack.fleet.agents.elasticsearch.hosts ', () => {
    expect(() => {
      config.schema.validate({
        agents: { elasticsearch: { hosts: ['https://elasticsearch:9200'] } },
        outputs: [
          {
            id: 'test',
            name: 'test output',
            type: 'elasticsearch',
            hosts: ['http://elasticsearch:9200'],
            is_default: false,
            is_default_monitoring: false,
          },
        ],
      });
    }).not.toThrow();
  });

  it('should allow to specify default outputs only xpack.fleet.ouputs ', () => {
    expect(() => {
      config.schema.validate({
        outputs: [
          {
            id: 'test',
            name: 'test output',
            type: 'elasticsearch',
            hosts: ['http://elasticsearch:9200'],
            is_default: true,
            is_default_monitoring: true,
          },
        ],
      });
    }).not.toThrow();
  });

  it('should allow to specify default output only in xpack.fleet.agents.elasticsearch.hosts ', () => {
    expect(() => {
      config.schema.validate({
        agents: { elasticsearch: { hosts: ['https://elasticsearch:9200'] } },
      });
    }).not.toThrow();
  });

  it('should allow to specify xpack.fleet.agentless.enabled flag ', () => {
    expect(() => {
      config.schema.validate({
        agentless: { enabled: true },
      });
    }).not.toThrow();
  });
  it('should allow to specify xpack.fleet.agentless.isDefault flag ', () => {
    expect(() => {
      config.schema.validate({
        agentless: { isDefault: true },
      });
    }).not.toThrow();
  });
  it('should allow to specify a agentless.api.url in xpack.fleet.agentless.api without the tls config  ', () => {
    expect(() => {
      config.schema.validate({
        agentless: { api: { url: 'https://agentless.api.url' } },
      });
    }).not.toThrow();
  });

  it('should allow to specify agentless.api.url and the tls config in in xpack.fleet.agentless.api', () => {
    expect(() => {
      config.schema.validate({
        agentless: {
          api: {
            url: 'https://agentless.api.url',
            tls: {
              certificate: 'config/certs/agentless.crt',
              key: 'config/certs/agentless.key',
              ca: 'config/certs/ca.crt',
            },
          },
        },
      });
    }).not.toThrow();
  });

  it('should only allow an HTTPS agentless.api.rumUrl', () => {
    expect(() =>
      config.schema.validate({ agentless: { api: { rumUrl: 'https://rum.agentless.api.url' } } })
    ).not.toThrow();
    expect(() =>
      config.schema.validate({ agentless: { api: { rumUrl: 'http://rum.agentless.api.url' } } })
    ).toThrow();
  });

  it('should allow to specify iacProvisioner.api.url and tls with a single CA path', () => {
    expect(() => {
      config.schema.validate({
        iacProvisioner: {
          api: {
            url: 'https://iac-provisioner.api.url',
            tls: {
              certificate: 'config/certs/kibana.crt',
              key: 'config/certs/kibana.key',
              ca: 'config/certs/ca.crt',
            },
          },
        },
      });
    }).not.toThrow();
  });

  it('should reject iacProvisioner.api.tls.ca as a list of CA paths', () => {
    expect(() => {
      config.schema.validate({
        iacProvisioner: {
          api: {
            url: 'https://iac-provisioner.api.url',
            tls: {
              certificate: 'config/certs/kibana.crt',
              key: 'config/certs/kibana.key',
              ca: ['config/certs/cluster-ca.crt', 'config/certs/mki-ca.crt'],
            },
          },
        },
      });
    }).toThrow();
  });

  it('should allow to specify packageInstallation configuration', () => {
    expect(() => {
      config.schema.validate({
        packageInstallation: {
          maxConcurrentDatastreamOperations: 25,
        },
      });
    }).not.toThrow();
  });

  it('should use 50 as default for maxConcurrentDatastreamOperations', () => {
    const result = config.schema.validate({
      packageInstallation: {},
    });
    expect(result.packageInstallation?.maxConcurrentDatastreamOperations).toBe(50);
  });

  it('should reject maxConcurrentDatastreamOperations below 1', () => {
    expect(() => {
      config.schema.validate({
        packageInstallation: {
          maxConcurrentDatastreamOperations: 0,
        },
      });
    }).toThrow();
  });

  it('should reject maxConcurrentDatastreamOperations above 50', () => {
    expect(() => {
      config.schema.validate({
        packageInstallation: {
          maxConcurrentDatastreamOperations: 51,
        },
      });
    }).toThrow();
  });

  it('should allow to specify fleetPolicyRevisionsCleanup configuration', () => {
    expect(() => {
      config.schema.validate({
        fleetPolicyRevisionsCleanup: {
          maxRevisions: 20,
          interval: '2h',
          maxPoliciesPerRun: 50,
        },
      });
    }).not.toThrow();
  });

  describe('deprecations', () => {
    it('should add two deprecations when trying to enable a non existing experimental feature with enableExperimental', () => {
      const res = applyConfigDeprecations({
        enableExperimental: ['notvalid'],
      });

      expect(res.messages).toMatchInlineSnapshot(`
        Array [
          "[notvalid] is not a valid fleet experimental feature [xpack.fleet.enableExperimental].",
          "Config key [xpack.fleet.enableExperimental] is deprecated. Please use [xpack.fleet.experimentalFeatures] instead.",
        ]
      `);
    });

    it('should only add one deprecation when enabling an existing experimental feature with enableExperimental', () => {
      const res = applyConfigDeprecations({
        enableExperimental: ['useSpaceAwareness'],
      });

      expect(res.messages).toMatchInlineSnapshot(`
        Array [
          "Config key [xpack.fleet.enableExperimental] is deprecated. Please use [xpack.fleet.experimentalFeatures] instead.",
        ]
      `);
    });

    it('should add a deprecation when trying to enable a non existing experimental feature with experimentalFeatures', () => {
      const res = applyConfigDeprecations({
        experimentalFeatures: {
          notvalid: true,
        },
      });

      expect(res.messages).toMatchInlineSnapshot(`
        Array [
          "[notvalid] is not a valid fleet experimental feature [xpack.fleet.experimentalFeatures].",
        ]
      `);
    });

    it('should not add a deprecation when enabling an existing experimental feature with experimentalFeatures', () => {
      const res = applyConfigDeprecations({
        experimentalFeatures: {
          useSpaceAwareness: true,
        },
      });

      expect(res.messages).toMatchInlineSnapshot(`Array []`);
    });

    it('should add a warning when the agentless policies UI is disabled while the agentless legacy API is disabled', () => {
      const res = applyConfigDeprecations({
        experimentalFeatures: {
          enableAgentlessPoliciesUI: false,
          disableAgentlessLegacyAPI: true,
        },
      });

      expect(res.messages).toMatchInlineSnapshot(`
        Array [
          "When [enableAgentlessPoliciesUI] is disabled and [disableAgentlessLegacyAPI] is enabled, the server rejects agentless policy operations from the Fleet UI.",
        ]
      `);
    });

    it('should not warn when only the agentless policies UI is disabled', () => {
      const res = applyConfigDeprecations({
        experimentalFeatures: {
          enableAgentlessPoliciesUI: false,
          // disableAgentlessLegacyAPI defaults on, so pin it off to isolate "only the UI disabled".
          disableAgentlessLegacyAPI: false,
        },
      });

      expect(res.messages).toMatchInlineSnapshot(`Array []`);
    });

    it('should not warn when only the agentless legacy API is disabled', () => {
      const res = applyConfigDeprecations({
        experimentalFeatures: {
          disableAgentlessLegacyAPI: true,
        },
      });

      expect(res.messages).toMatchInlineSnapshot(`Array []`);
    });
  });
});
