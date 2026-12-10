/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { PreconfiguredOutputsSchema, PreconfiguredAgentPoliciesSchema } from './preconfiguration';

describe('Test preconfiguration schema', () => {
  describe('PreconfiguredOutputsSchema', () => {
    it('should not allow multiple default output', () => {
      expect(() => {
        PreconfiguredOutputsSchema.validate([
          {
            id: 'output-1',
            name: 'Output 1',
            type: 'elasticsearch',
            is_default: true,
            hosts: ['http://test.fr:9200'],
          },
          {
            id: 'output-2',
            name: 'Output 2',
            type: 'elasticsearch',
            is_default: true,
            hosts: ['http://test.fr:9200'],
          },
        ]);
      }).toThrow('preconfigured outputs can only have one default output.');
    });

    it('should not allow multiple default monitoring output', () => {
      expect(() => {
        PreconfiguredOutputsSchema.validate([
          {
            id: 'output-1',
            name: 'Output 1',
            type: 'elasticsearch',
            is_default_monitoring: true,
            hosts: ['http://test.fr:9200'],
          },
          {
            id: 'output-2',
            name: 'Output 2',
            type: 'elasticsearch',
            is_default_monitoring: true,
            hosts: ['http://test.fr:9200'],
          },
        ]);
      }).toThrow('preconfigured outputs can only have one default monitoring output.');
    });

    it('should not allow multiple output with same ids', () => {
      expect(() => {
        PreconfiguredOutputsSchema.validate([
          {
            id: 'nonuniqueid',
            name: 'Output 1',
            type: 'elasticsearch',
            hosts: ['http://test.fr:9200'],
          },
          {
            id: 'nonuniqueid',
            name: 'Output 2',
            type: 'elasticsearch',
            hosts: ['http://test.fr:9200'],
          },
        ]);
      }).toThrow('preconfigured outputs need to have unique ids.');
    });

    it('should not allow multiple output with same names', () => {
      expect(() => {
        PreconfiguredOutputsSchema.validate([
          {
            id: 'output-1',
            name: 'nonuniquename',
            type: 'elasticsearch',
            hosts: ['http://test.fr:9200'],
          },
          {
            id: 'output-2',
            name: 'nonuniquename',
            type: 'elasticsearch',
            hosts: ['http://test.fr:9200'],
          },
        ]);
      }).toThrow('preconfigured outputs need to have unique names.');
    });

    it('should allow logstash type outputs', () => {
      expect(() => {
        PreconfiguredOutputsSchema.validate([
          {
            id: 'output-1',
            name: 'my logstash output',
            type: 'logstash',
            hosts: ['localhost:9200'],
            ssl: {
              certificate: 'xxxxx',
            },
            secrets: {
              ssl: {
                key: 'mykey',
              },
            },
          },
        ]);
      }).not.toThrow();
    });

    it('should allow kafka type outputs', () => {
      expect(() => {
        PreconfiguredOutputsSchema.validate([
          {
            id: 'output-1',
            name: 'my kafka output',
            type: 'kafka',
            hosts: ['localhost:9200'],
            auth_type: 'ssl',
            topic: 'topic1',
            secrets: {
              password: 'mypassword',
              ssl: {
                key: 'mykey',
              },
            },
          },
        ]);
      }).not.toThrow();
    });

    describe('kafka output with Kerberos authentication', () => {
      // `xpack.fleet.outputs` is validated at startup, and the output service only logs the
      // validation errors of a preconfigured output, so this schema has to reject blank settings
      const validKerberos = {
        auth_type: 'keytab',
        config_path: '/etc/krb5.conf',
        keytab: '/etc/kafka.keytab',
        username: 'kafka',
        realm: 'EXAMPLE.COM',
      };
      const kerberosOutput = (kerberos: Record<string, unknown>) => [
        {
          id: 'output-1',
          name: 'my kafka output',
          type: 'kafka',
          hosts: ['localhost:9092'],
          auth_type: 'kerberos',
          topic: 'topic1',
          kerberos,
        },
      ];

      it('should accept the settings', () => {
        expect(() =>
          PreconfiguredOutputsSchema.validate(kerberosOutput(validKerberos))
        ).not.toThrow();
      });

      it.each(['username', 'realm', 'config_path'])('should not accept a blank %s', (setting) => {
        expect(() =>
          PreconfiguredOutputsSchema.validate(
            kerberosOutput({ ...validKerberos, [setting]: '   ' })
          )
        ).toThrow(new RegExp(`${setting}\\]: must not be blank`));
      });

      it.each(['', '   '])(
        'should not accept a blank keytab for the keytab authentication (%j)',
        (keytab) => {
          expect(() =>
            PreconfiguredOutputsSchema.validate(kerberosOutput({ ...validKerberos, keytab }))
          ).toThrow(/keytab must not be blank/);
        }
      );

      // `xpack.fleet.outputs` is validated at startup: an existing password output with an empty
      // keytab, which that authentication ignores, must keep working
      it.each(['', '   '])(
        'should accept a blank keytab for the password authentication (%j)',
        (keytab) => {
          expect(() =>
            PreconfiguredOutputsSchema.validate(
              kerberosOutput({ ...validKerberos, auth_type: 'password', keytab })
            )
          ).not.toThrow();
        }
      );
    });

    it('should allow remote elasticsearch type outputs', () => {
      expect(() => {
        PreconfiguredOutputsSchema.validate([
          {
            id: 'output-1',
            name: 'my remote elasticsearch output',
            type: 'remote_elasticsearch',
            hosts: ['http://test.fr:9200'],
            secrets: {
              service_token: 'myservicetoken',
            },
          },
        ]);
      }).not.toThrow();
    });
  });

  describe('PreconfiguredAgentPoliciesSchema', () => {
    // Rejecting them would fail kibana.yml validation and stop Kibana from starting after an
    // upgrade. They are stripped when the full agent policy is built instead.
    it('should not reject OTel collector keys in overrides', () => {
      expect(() => {
        PreconfiguredAgentPoliciesSchema.validate([
          {
            id: 'policy-1',
            name: 'Policy 1',
            overrides: { 'extensions.pprof.save_to_file': '/tmp/x', receivers: { otlp: {} } },
          },
        ]);
      }).not.toThrow();
    });

    it('should keep rejecting inputs overrides', () => {
      expect(() => {
        PreconfiguredAgentPoliciesSchema.validate([
          { id: 'policy-1', name: 'Policy 1', overrides: { 'inputs.foo': 'bar' } },
        ]);
      }).toThrow('inputs overrides is not allowed');
    });

    it('should still allow outputs and agent overrides', () => {
      expect(() => {
        PreconfiguredAgentPoliciesSchema.validate([
          {
            id: 'policy-1',
            name: 'Policy 1',
            overrides: {
              outputs: { default: { hosts: ['https://es:9200'] } },
              'agent.logging.level': 'debug',
            },
          },
        ]);
      }).not.toThrow();
    });

    it('should allow basic agent policy only with id and name', () => {
      expect(() => {
        PreconfiguredAgentPoliciesSchema.validate([
          {
            id: 'agent-default-policy',
            name: 'test agent policy',
          },
        ]);
      }).not.toThrow();
    });
  });
});
