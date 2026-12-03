/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';

import { kafkaAuthType } from '../../../common/constants';

import {
  validateKafkaHost,
  validateLogstashHost,
  ElasticSearchSchema,
  LogstashSchema,
  KafkaSchema,
  OtlpSchema,
  RemoteElasticSearchSchema,
  UpdateOutputSchema,
} from './output';

describe('Output model', () => {
  describe('validateLogstashHost', () => {
    it('should support valid host', () => {
      expect(validateLogstashHost('test.fr:5044')).toBeUndefined();
    });

    it('should support valid host with uppercase letters', () => {
      expect(validateLogstashHost('tEsT.fr:5044')).toBeUndefined();
    });

    it('should return an error for an invalid host', () => {
      expect(validateLogstashHost('!@#%&!#!@')).toMatchInlineSnapshot(`"Invalid Logstash host"`);
    });

    it('should return an error for an invalid host with http scheme', () => {
      expect(validateLogstashHost('https://test.fr:5044')).toMatchInlineSnapshot(
        `"Host address must begin with a domain name or IP address"`
      );
    });
  });

  describe('validateKafkaHost', () => {
    it('should support valid host', () => {
      expect(validateKafkaHost('test.fr:5044')).toBeUndefined();
    });

    it('should return an error for an invalid host', () => {
      expect(validateKafkaHost('!@#%&!#!@')).toBe(
        'Invalid format. Expected "host:port" without protocol'
      );
    });

    it('should return an error for an invalid host with http scheme', () => {
      expect(validateKafkaHost('https://test.fr:5044')).toBe(
        'Invalid format. Expected "host:port" without protocol'
      );
    });
  });

  describe('hosts array size limits', () => {
    describe('ElasticSearchSchema', () => {
      it('should not throw for 11 hosts', () => {
        const hosts = Array.from({ length: 11 }, (_, i) => `https://es${i}.example.com:9200`);

        expect(() => {
          schema.object(ElasticSearchSchema).validate({
            name: 'test-es-output',
            type: 'elasticsearch',
            hosts,
          });
        }).not.toThrow();
      });

      it('should throw for 101 hosts', () => {
        const hosts = Array.from({ length: 101 }, (_, i) => `https://es${i}.example.com:9200`);

        expect(() => {
          schema.object(ElasticSearchSchema).validate({
            name: 'test-es-output',
            type: 'elasticsearch',
            hosts,
          });
        }).toThrow();
      });
    });

    describe('LogstashSchema', () => {
      it('should not throw for 11 hosts', () => {
        const hosts = Array.from({ length: 11 }, (_, i) => `es${i}.example.com:5044`);

        expect(() => {
          schema.object(LogstashSchema).validate({
            name: 'test-logstash-output',
            type: 'logstash',
            hosts,
          });
        }).not.toThrow();
      });

      it('should throw for 101 hosts', () => {
        const hosts = Array.from({ length: 101 }, (_, i) => `es${i}.example.com:5044`);

        expect(() => {
          schema.object(LogstashSchema).validate({
            name: 'test-logstash-output',
            type: 'logstash',
            hosts,
          });
        }).toThrow();
      });
    });

    describe('KafkaSchema', () => {
      it('should not throw for 11 hosts', () => {
        const hosts = Array.from({ length: 11 }, (_, i) => `es${i}.example.com:9092`);

        expect(() => {
          schema.object(KafkaSchema).validate({
            name: 'test-kafka-output',
            type: 'kafka',
            hosts,
            auth_type: kafkaAuthType.None,
          });
        }).not.toThrow();
      });

      it('should throw for 101 hosts', () => {
        const hosts = Array.from({ length: 101 }, (_, i) => `es${i}.example.com:9092`);

        expect(() => {
          schema.object(KafkaSchema).validate({
            name: 'test-kafka-output',
            type: 'kafka',
            hosts,
            auth_type: kafkaAuthType.None,
          });
        }).toThrow();
      });
    });

    describe('KafkaSchema with Kerberos authentication', () => {
      const kerberosOutput = (fields: Record<string, unknown> = {}) => ({
        name: 'test-kafka-output',
        type: 'kafka',
        hosts: ['kafka.example.com:9092'],
        auth_type: kafkaAuthType.Kerberos,
        kerberos: {
          auth_type: 'password',
          config_path: '/etc/krb5.conf',
          username: 'kafka',
          service_name: 'kafka',
          realm: 'EXAMPLE.COM',
          enable_krb5_fast: true,
        },
        secrets: { kerberos: { password: 'my-password' } },
        ...fields,
      });

      it('should accept the Kerberos settings and secrets', () => {
        expect(() => schema.object(KafkaSchema).validate(kerberosOutput())).not.toThrow();
      });

      it('should accept the keytab authentication without a password', () => {
        expect(() =>
          schema.object(KafkaSchema).validate(
            kerberosOutput({
              kerberos: {
                auth_type: 'keytab',
                config_path: '/etc/krb5.conf',
                keytab: '/etc/kafka.keytab',
                username: 'kafka',
                realm: 'EXAMPLE.COM',
              },
              secrets: undefined,
            })
          )
        ).not.toThrow();
      });

      it('should require a username for the keytab authentication', () => {
        const keytabKerberos = {
          auth_type: 'keytab',
          config_path: '/etc/krb5.conf',
          keytab: '/etc/kafka.keytab',
          realm: 'EXAMPLE.COM',
        };

        expect(() =>
          schema
            .object(KafkaSchema)
            .validate(kerberosOutput({ kerberos: keytabKerberos, secrets: undefined }))
        ).toThrow();
        expect(() =>
          schema.object(KafkaSchema).validate(
            kerberosOutput({
              kerberos: { ...keytabKerberos, username: '' },
              secrets: undefined,
            })
          )
        ).toThrow();
      });

      describe.each(['username', 'realm', 'config_path'])('a blank %s', (setting) => {
        const validKerberos = {
          auth_type: 'keytab',
          config_path: '/etc/krb5.conf',
          keytab: '/etc/kafka.keytab',
          username: 'kafka',
          realm: 'EXAMPLE.COM',
        };

        it.each(['keytab', 'password'])(
          'should not be accepted for the %s authentication',
          (authType) => {
            expect(() =>
              schema.object(KafkaSchema).validate(
                kerberosOutput({
                  kerberos: { ...validKerberos, auth_type: authType, [setting]: '   ' },
                })
              )
            ).toThrow(new RegExp(`${setting}\\]: must not be blank`));
          }
        );

        it('should not be accepted in an update payload (UpdateOutputSchema)', () => {
          const update = (kerberos: Record<string, unknown>) => ({
            name: 'test-kafka-output',
            type: 'kafka',
            auth_type: kafkaAuthType.Kerberos,
            kerberos,
          });

          // the same payload with a value is accepted, so the error is about the blank setting
          expect(() => UpdateOutputSchema.validate(update(validKerberos))).not.toThrow();
          expect(() =>
            UpdateOutputSchema.validate(update({ ...validKerberos, [setting]: '   ' }))
          ).toThrow(new RegExp(`${setting}\\]: must not be blank`));
        });
      });

      describe('a blank keytab', () => {
        const withKeytab = (authType: string, keytab: string) => ({
          auth_type: authType,
          config_path: '/etc/krb5.conf',
          keytab,
          username: 'kafka',
          realm: 'EXAMPLE.COM',
        });

        it.each(['', '   '])(
          'should not be accepted for the keytab authentication (%j)',
          (keytab) => {
            expect(() =>
              schema
                .object(KafkaSchema)
                .validate(kerberosOutput({ kerberos: withKeytab('keytab', keytab) }))
            ).toThrow(/keytab must not be blank/);
            expect(() =>
              UpdateOutputSchema.validate({
                name: 'test-kafka-output',
                type: 'kafka',
                auth_type: kafkaAuthType.Kerberos,
                kerberos: withKeytab('keytab', keytab),
              })
            ).toThrow(/keytab must not be blank/);
          }
        );

        it.each(['', '   '])(
          'should be accepted for the password authentication, which ignores it (%j)',
          (keytab) => {
            expect(() =>
              schema
                .object(KafkaSchema)
                .validate(kerberosOutput({ kerberos: withKeytab('password', keytab) }))
            ).not.toThrow();
          }
        );
      });

      it('should limit the length of the username', () => {
        const withUsername = (username: string) =>
          kerberosOutput({
            kerberos: {
              auth_type: 'keytab',
              config_path: '/etc/krb5.conf',
              keytab: '/etc/kafka.keytab',
              username,
              realm: 'EXAMPLE.COM',
            },
            secrets: undefined,
          });

        expect(() =>
          schema.object(KafkaSchema).validate(withUsername('a'.repeat(256)))
        ).not.toThrow();
        expect(() => schema.object(KafkaSchema).validate(withUsername('a'.repeat(257)))).toThrow();
      });

      it('should accept a secret reference as the password', () => {
        expect(() =>
          schema
            .object(KafkaSchema)
            .validate(kerberosOutput({ secrets: { kerberos: { password: { id: 'secret-id' } } } }))
        ).not.toThrow();
      });

      it('should accept null settings, to remove them from an output', () => {
        expect(() =>
          schema.object(KafkaSchema).validate(kerberosOutput({ kerberos: null }))
        ).not.toThrow();
      });

      it('should reject an unknown authentication type of Kerberos', () => {
        expect(() =>
          schema.object(KafkaSchema).validate(
            kerberosOutput({
              kerberos: {
                auth_type: 'token',
                config_path: '/etc/krb5.conf',
                username: 'kafka',
                realm: 'EXAMPLE.COM',
              },
            })
          )
        ).toThrow();
      });

      it('should require the path of the configuration and the realm', () => {
        expect(() =>
          schema.object(KafkaSchema).validate(
            kerberosOutput({
              kerberos: { auth_type: 'keytab', username: 'kafka', realm: 'EXAMPLE.COM' },
            })
          )
        ).toThrow();
        expect(() =>
          schema.object(KafkaSchema).validate(
            kerberosOutput({
              kerberos: { auth_type: 'keytab', username: 'kafka', config_path: '/etc/krb5.conf' },
            })
          )
        ).toThrow();
      });

      it('should not accept a plain-text password next to the settings', () => {
        expect(() =>
          schema.object(KafkaSchema).validate(
            kerberosOutput({
              kerberos: {
                auth_type: 'password',
                config_path: '/etc/krb5.conf',
                username: 'kafka',
                realm: 'EXAMPLE.COM',
                password: 'plain',
              },
            })
          )
        ).toThrow();
      });
    });

    describe('KafkaSchema with OAuth2 authentication', () => {
      const oauth2Output = (fields: Record<string, unknown> = {}) => ({
        name: 'test-kafka-output',
        type: 'kafka',
        hosts: ['kafka.example.com:9092'],
        auth_type: kafkaAuthType.OAuth2,
        oauth2: {
          client_id: 'my-client',
          token_url: 'https://idp.example.com/oauth2/token',
        },
        secrets: { oauth2: { client_secret: 'my-secret' } },
        ...fields,
      });

      it('should accept the OAuth2 settings and secrets', () => {
        expect(() => schema.object(KafkaSchema).validate(oauth2Output())).not.toThrow();
      });

      it('should accept every setting of the oauth2clientauthextension', () => {
        expect(() =>
          schema.object(KafkaSchema).validate(
            oauth2Output({
              oauth2: {
                grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
                client_id: 'my-client',
                client_id_file: '/etc/client_id',
                client_secret_file: '/etc/client_secret',
                token_url: 'https://idp.example.com/oauth2/token',
                scopes: ['read', 'write'],
                endpoint_params: { audience: ['kafka'], resource: ['a', 'b'] },
                tls: {
                  ca_file: '/etc/ca.pem',
                  cert_file: '/etc/cert.pem',
                  key_file: '/etc/key.pem',
                  insecure_skip_verify: false,
                  server_name_override: 'idp.example.com',
                  min_version: '1.2',
                  max_version: '1.3',
                },
                client_certificate_key_id: 'key-1',
                client_certificate_key_file: '/etc/jwt_key.pem',
                signature_algorithm: 'RS256',
                iss: 'issuer',
                audience: 'audience',
                claims: { sub: 'user', nested: { a: 1 } },
              },
              secrets: {
                oauth2: {
                  client_secret: { id: 'secret-id' },
                  client_certificate_key: { id: 'key-id', hash: 'hash' },
                },
              },
            })
          )
        ).not.toThrow();
      });

      it('should accept removing the oauth2 settings', () => {
        expect(() =>
          schema
            .object(KafkaSchema)
            .validate({ ...oauth2Output({ auth_type: kafkaAuthType.Ssl }), oauth2: null })
        ).not.toThrow();
      });

      it('should require a token url', () => {
        expect(() =>
          schema.object(KafkaSchema).validate(oauth2Output({ oauth2: { client_id: 'my-client' } }))
        ).toThrow();
        expect(() =>
          schema
            .object(KafkaSchema)
            .validate(oauth2Output({ oauth2: { client_id: 'my-client', token_url: '' } }))
        ).toThrow();
      });

      it('should reject an unknown grant type or signature algorithm', () => {
        const oauth2 = { client_id: 'my-client', token_url: 'https://idp.example.com/token' };

        expect(() =>
          schema
            .object(KafkaSchema)
            .validate(oauth2Output({ oauth2: { ...oauth2, grant_type: 'password' } }))
        ).toThrow();
        expect(() =>
          schema
            .object(KafkaSchema)
            .validate(oauth2Output({ oauth2: { ...oauth2, signature_algorithm: 'HS256' } }))
        ).toThrow();
      });

      it('should require the values of the endpoint parameters to be lists', () => {
        expect(() =>
          schema.object(KafkaSchema).validate(
            oauth2Output({
              oauth2: {
                client_id: 'my-client',
                token_url: 'https://idp.example.com/token',
                endpoint_params: { audience: 'kafka' },
              },
            })
          )
        ).toThrow();
      });

      it('should reject an unknown OAuth2 setting', () => {
        expect(() =>
          schema.object(KafkaSchema).validate(
            oauth2Output({
              oauth2: {
                client_id: 'my-client',
                token_url: 'https://idp.example.com/token',
                unknown_setting: true,
              },
            })
          )
        ).toThrow();
      });

      it('should accept the durations in seconds', () => {
        const withDurations = (durations: Record<string, unknown>) =>
          oauth2Output({
            oauth2: {
              client_id: 'my-client',
              token_url: 'https://idp.example.com/oauth2/token',
              ...durations,
            },
          });

        expect(() =>
          schema.object(KafkaSchema).validate(withDurations({ timeout: 10, expiry_buffer: 90.5 }))
        ).not.toThrow();
        expect(() =>
          schema.object(KafkaSchema).validate(withDurations({ timeout: 0, expiry_buffer: 86400 }))
        ).not.toThrow();
      });

      it.each([
        ['a negative duration', { timeout: -1 }],
        ['a duration over a day', { expiry_buffer: 86401 }],
        ['a text such as 10s', { timeout: '10s' }],
      ])('should reject %s', (_, durations) => {
        expect(() =>
          schema.object(KafkaSchema).validate(
            oauth2Output({
              oauth2: {
                client_id: 'my-client',
                token_url: 'https://idp.example.com/oauth2/token',
                ...durations,
              },
            })
          )
        ).toThrow();
      });

      it('should accept the oauth2 auth type in an update payload', () => {
        expect(() =>
          UpdateOutputSchema.validate({
            name: 'test-kafka-output',
            type: 'kafka',
            auth_type: kafkaAuthType.OAuth2,
            oauth2: {
              client_id: 'my-client',
              token_url: 'https://idp.example.com/oauth2/token',
            },
            secrets: { oauth2: { client_secret: { id: 'secret-id' } } },
          })
        ).not.toThrow();
      });
    });

    describe('update payloads (UpdateOutputSchema)', () => {
      // UpdateOutputSchema is schema.oneOf over the four private *UpdateSchema variants.
      // Every field on those variants is optional, so `type` must be set to the
      // literal for the variant under test — otherwise a payload could validate
      // against the wrong branch (or several) and a passing assertion would prove
      // nothing about that variant's own hosts limit.
      describe('elasticsearch', () => {
        it('should not throw for 11 hosts', () => {
          const hosts = Array.from({ length: 11 }, (_, i) => `https://es${i}.example.com:9200`);

          expect(() => {
            UpdateOutputSchema.validate({ type: 'elasticsearch', hosts });
          }).not.toThrow();
        });

        it('should throw for 101 hosts', () => {
          const hosts = Array.from({ length: 101 }, (_, i) => `https://es${i}.example.com:9200`);

          expect(() => {
            UpdateOutputSchema.validate({ type: 'elasticsearch', hosts });
          }).toThrow();
        });
      });

      describe('logstash', () => {
        it('should not throw for 11 hosts', () => {
          const hosts = Array.from({ length: 11 }, (_, i) => `es${i}.example.com:5044`);

          expect(() => {
            UpdateOutputSchema.validate({ type: 'logstash', hosts });
          }).not.toThrow();
        });

        it('should throw for 101 hosts', () => {
          const hosts = Array.from({ length: 101 }, (_, i) => `es${i}.example.com:5044`);

          expect(() => {
            UpdateOutputSchema.validate({ type: 'logstash', hosts });
          }).toThrow();
        });
      });

      describe('remote_elasticsearch', () => {
        it('should not throw for 11 hosts', () => {
          const hosts = Array.from({ length: 11 }, (_, i) => `https://es${i}.example.com:9200`);

          expect(() => {
            UpdateOutputSchema.validate({ type: 'remote_elasticsearch', hosts });
          }).not.toThrow();
        });

        it('should throw for 101 hosts', () => {
          const hosts = Array.from({ length: 101 }, (_, i) => `https://es${i}.example.com:9200`);

          expect(() => {
            UpdateOutputSchema.validate({ type: 'remote_elasticsearch', hosts });
          }).toThrow();
        });
      });

      describe('kafka', () => {
        // Unlike the other three variants, KafkaUpdateSchema re-requires `name`:
        // it spreads `...UpdateSchema` (name optional) followed by `...KafkaSchema`,
        // whose own `...BaseSchema` spread carries a required `name`. Only `type`,
        // `hosts`, and `auth_type` are explicitly re-loosened afterwards, so `name`
        // must be supplied here or the assertion below would fail for the wrong
        // reason (a missing required field, not the hosts limit).
        it('should not throw for 11 hosts', () => {
          const hosts = Array.from({ length: 11 }, (_, i) => `es${i}.example.com:9092`);

          expect(() => {
            UpdateOutputSchema.validate({ type: 'kafka', name: 'test-kafka-output', hosts });
          }).not.toThrow();
        });

        it('should throw for 101 hosts', () => {
          const hosts = Array.from({ length: 101 }, (_, i) => `es${i}.example.com:9092`);

          expect(() => {
            UpdateOutputSchema.validate({ type: 'kafka', name: 'test-kafka-output', hosts });
          }).toThrow();
        });
      });
    });

    describe('RemoteElasticSearchSchema', () => {
      it('should not throw for 11 hosts', () => {
        const hosts = Array.from({ length: 11 }, (_, i) => `https://es${i}.example.com:9200`);

        expect(() => {
          schema.object(RemoteElasticSearchSchema).validate({
            name: 'test-remote-es-output',
            type: 'remote_elasticsearch',
            hosts,
          });
        }).not.toThrow();
      });

      it('should throw for 101 hosts', () => {
        const hosts = Array.from({ length: 101 }, (_, i) => `https://es${i}.example.com:9200`);

        expect(() => {
          schema.object(RemoteElasticSearchSchema).validate({
            name: 'test-remote-es-output',
            type: 'remote_elasticsearch',
            hosts,
          });
        }).toThrow();
      });
    });
  });

  describe('secrets cleared with an explicit null', () => {
    it.each([
      ['elasticsearch', { secrets: { ssl: { key: null } } }],
      ['logstash', { secrets: { ssl: { key: null } } }],
      ['remote_elasticsearch', { secrets: { service_token: null, ssl: { key: null } } }],
      // the Kafka update payload requires a name
      ['kafka', { name: 'kafka', secrets: { password: null, ssl: { key: null } } }],
      [
        'otlp',
        {
          secrets: {
            otlp_exporter: { tls: { key_pem: null, tpm: { owner_auth: null, auth: null } } },
          },
        },
      ],
    ])('accepts a null secret in a %s update payload', (type, payload) => {
      expect(() => UpdateOutputSchema.validate({ type, ...payload })).not.toThrow();
    });

    it('does not accept a null secret when creating an output', () => {
      expect(() =>
        schema.object(LogstashSchema).validate({
          name: 'test-logstash-output',
          type: 'logstash',
          hosts: ['test.fr:5044'],
          secrets: { ssl: { key: null } },
        })
      ).toThrow();
    });
  });

  describe('OTLP authentication credential reference', () => {
    const validateCreate = (credential: unknown) =>
      schema.object(OtlpSchema).validate({
        name: 'otlp',
        type: 'otlp',
        otlp_exporter: { endpoint: 'https://otel.example.com:4317', protocol: 'grpc' },
        auth: { type: 'auth_header', scheme: 'api_key' },
        secrets: { auth: { credential } },
      });
    const validateUpdate = (credential: unknown) =>
      UpdateOutputSchema.validate({ type: 'otlp', secrets: { auth: { credential } } });

    describe.each([
      ['create', validateCreate],
      ['update', validateUpdate],
    ])('%s payload', (_, validate) => {
      it('accepts a reference with an id and a hash', () => {
        expect(() => validate({ id: 'a'.repeat(512), hash: 'b'.repeat(512) })).not.toThrow();
      });

      it('rejects an empty id', () => {
        expect(() => validate({ id: '' })).toThrow();
      });

      it('rejects an id longer than 512 characters', () => {
        expect(() => validate({ id: 'a'.repeat(513) })).toThrow();
      });

      it('rejects a hash longer than 512 characters', () => {
        expect(() => validate({ id: 'credential-id', hash: 'b'.repeat(513) })).toThrow();
      });
    });
  });

  describe('OTLP Azure authentication', () => {
    const validate = (auth: unknown, secrets?: unknown) =>
      schema.object(OtlpSchema).validate({
        name: 'otlp',
        type: 'otlp',
        otlp_exporter: { endpoint: 'https://otel.example.com:4318', protocol: 'http/protobuf' },
        auth,
        secrets,
      });

    it('accepts a service principal with its client secret', () => {
      expect(() =>
        validate(
          {
            type: 'azure',
            azure_auth_method: 'service_principal',
            tenant_id: 'tenant',
            client_id: 'client',
            scopes: ['https://monitor.azure.com/.default'],
          },
          { auth: { azure_client_secret: 'my-secret' } }
        )
      ).not.toThrow();
    });

    it('accepts a managed identity without any setting', () => {
      expect(() =>
        validate({ type: 'azure', azure_auth_method: 'managed_identity' })
      ).not.toThrow();
    });

    it('rejects an unknown method', () => {
      expect(() => validate({ type: 'azure', azure_auth_method: 'workload_identity' })).toThrow();
    });

    it('rejects the settings of the header types', () => {
      expect(() =>
        validate({ type: 'azure', azure_auth_method: 'managed_identity', scheme: 'api_key' })
      ).toThrow();
    });

    it('rejects empty or too many scopes', () => {
      const auth = { type: 'azure', azure_auth_method: 'managed_identity' };
      expect(() => validate({ ...auth, scopes: [] })).toThrow();
      expect(() => validate({ ...auth, scopes: [''] })).toThrow();
      expect(() => validate({ ...auth, scopes: ['  '] })).toThrow('scope cannot be blank');
      // a token is issued for a single resource, whatever the method
      expect(() =>
        validate({
          ...auth,
          scopes: ['https://monitor.azure.com/.default', 'https://other.example.com/.default'],
        })
      ).toThrow();
      expect(() =>
        validate({
          type: 'azure',
          azure_auth_method: 'service_principal',
          tenant_id: 'tenant',
          client_id: 'client',
          scopes: ['https://monitor.azure.com/.default', 'https://other.example.com/.default'],
        })
      ).toThrow();
    });

    it('accepts removing the client secret in an update', () => {
      expect(() =>
        UpdateOutputSchema.validate({
          type: 'otlp',
          secrets: { auth: { azure_client_secret: null } },
        })
      ).not.toThrow();
    });
  });
});
