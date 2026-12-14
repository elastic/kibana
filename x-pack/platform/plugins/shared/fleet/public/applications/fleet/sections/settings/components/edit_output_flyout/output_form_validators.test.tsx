/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';

import {
  validateESHosts,
  validateLogstashHosts,
  createValidateYamlConfig,
  validateCATrustedFingerPrint,
  validateKafkaHeaders,
  validateKafkaHosts,
  validateKafkaOAuth2Claims,
  validateKafkaOAuth2ClientCertificateKeySecret,
  validateKafkaOAuth2ClientId,
  validateKafkaOAuth2ClientSecretSecret,
  validateKafkaKerberosConfigPath,
  validateKafkaKerberosKeytab,
  validateKafkaKerberosPassword,
  validateKafkaKerberosRealm,
  validateKafkaKerberosUsername,
  validateKafkaOAuth2EndpointParams,
  validateKafkaOAuth2Seconds,
  validateKafkaOAuth2TokenUrl,
  validateKibanaURL,
  validateKibanaAPIKey,
  validateOtlpByteSize,
  validateOtlpCompressionLevel,
  validateOtlpCount,
  validateOtlpDecimal,
  validateOtlpDuration,
  validateOtlpEndpoint,
  validateOtlpHeaders,
  validateOtlpHttpEndpoint,
  validateOtlpHttpUrl,
  validateOtlpNotManagedEndpoint,
  validateOtlpMetadataKeys,
  validateOtlpPositiveCount,
  validateOtlpPositiveDuration,
  validateOtlpProxyUrl,
  validateOtlpRandomizationFactor,
  parseOtlpDurationNs,
  validateOtlpShortString,
  validateOtlpTlsCipherSuites,
  validateOtlpTlsFilePath,
  validateOtlpTlsKeyPemSecret,
  validateOtlpTlsPairedSettings,
  validateOtlpTlsCertificatePem,
  validateOtlpTlsPrivateKeyPem,
  validateOtlpTlsPrivateKeyPemSecret,
  validateOtlpTlsVersion,
  validateSSLCertificate,
  validateSSLKey,
  validateSslPathInput,
  validateDynamicKafkaTopics,
} from './output_form_validators';

const validateYamlConfig = createValidateYamlConfig(parse);

describe('Output form validation', () => {
  describe('validateKafkaHosts', () => {
    it('should not work without any urls', () => {
      const res = validateKafkaHosts([]);

      expect(res).toEqual([{ message: 'Host is required' }]);
    });

    it('should work with valid url', () => {
      const res = validateKafkaHosts(['test.fr:9200']);

      expect(res).toBeUndefined();
    });

    it('should work with multiple valid urls', () => {
      const res = validateKafkaHosts(['test.fr:9200', 'test2.fr:9200', 'test.fr:9999']);

      expect(res).toBeUndefined();
    });

    it('should return an error with invalid url', () => {
      const res = validateKafkaHosts(['toto']);

      expect(res).toEqual([
        { index: 0, message: 'Invalid format. Expected "host:port" without protocol.' },
      ]);
    });

    it('should return an error with url with defined protocol', () => {
      const res = validateKafkaHosts(['https://test.fr:9200']);

      expect(res).toEqual([
        { index: 0, message: 'Invalid format. Expected "host:port" without protocol.' },
      ]);
    });

    it('should return an error with url with invalid port', () => {
      const res = validateKafkaHosts(['test.fr:qwerty9200']);

      expect(res).toEqual([
        { index: 0, message: 'Invalid port number. Expected a number between 1 and 65535' },
      ]);
    });

    it('should return an error with multiple invalid urls', () => {
      const res = validateKafkaHosts(['toto', 'tata']);

      expect(res).toEqual([
        { index: 0, message: 'Invalid format. Expected "host:port" without protocol.' },
        { index: 1, message: 'Invalid format. Expected "host:port" without protocol.' },
      ]);
    });
    it('should return an error with duplicate urls', () => {
      const res = validateKafkaHosts(['test.fr:2000', 'test.fr:2000']);

      expect(res).toEqual([
        { index: 0, message: 'Duplicate URL' },
        { index: 1, message: 'Duplicate URL' },
      ]);
    });
  });

  describe('validateESHosts', () => {
    it('should not work without any urls', () => {
      const res = validateESHosts([]);

      expect(res).toEqual([{ message: 'URL is required' }]);
    });

    it('should not work with empty url', () => {
      const res = validateESHosts(['']);

      expect(res).toEqual([{ index: 0, message: 'URL is required' }]);
    });

    it('should work with valid url', () => {
      const res = validateESHosts(['https://test.fr:9200']);

      expect(res).toBeUndefined();
    });

    it('should return an error with invalid url', () => {
      const res = validateESHosts(['toto']);

      expect(res).toEqual([{ index: 0, message: 'Invalid URL' }]);
    });

    it('should return an error with url with invalid port', () => {
      const res = validateESHosts(['https://test.fr:qwerty9200']);

      expect(res).toEqual([{ index: 0, message: 'Invalid URL' }]);
    });

    it('should return an error with multiple invalid urls', () => {
      const res = validateESHosts(['toto', 'tata']);

      expect(res).toEqual([
        { index: 0, message: 'Invalid URL' },
        { index: 1, message: 'Invalid URL' },
      ]);
    });
    it('should return an error with duplicate urls', () => {
      const res = validateESHosts(['http://test.fr', 'http://test.fr']);

      expect(res).toEqual([
        { index: 0, message: 'Duplicate URL' },
        { index: 1, message: 'Duplicate URL' },
      ]);
    });
    it('should return an error when invalid protocol', () => {
      const res = validateESHosts(['ftp://test.fr']);

      expect(res).toEqual([{ index: 0, message: 'Invalid protocol' }]);
    });
  });

  describe('validateKibanaURL', () => {
    it('should not work with empty url', () => {
      const res = validateKibanaURL('', true);

      expect(res).toEqual(['URL is required']);
    });

    it('should work with empty url if syncEnabled is false', () => {
      const res = validateKibanaURL('', false);

      expect(res).toBeUndefined();
    });

    it('should work with valid url', () => {
      const res = validateKibanaURL('https://test.fr:9200', true);

      expect(res).toBeUndefined();
    });

    it('should return an error with invalid url', () => {
      const res = validateKibanaURL('toto', false);

      expect(res).toEqual(['Invalid URL']);
    });

    it('should return an error with url with invalid port', () => {
      const res = validateKibanaURL('https://test.fr:qwerty9200', true);

      expect(res).toEqual(['Invalid URL']);
    });

    it('should return an error when invalid protocol', () => {
      const res = validateKibanaURL('ftp://test.fr', false);

      expect(res).toEqual(['Invalid protocol']);
    });
  });

  describe('validateKibanaAPIKey', () => {
    it('should not work with empty url', () => {
      const res = validateKibanaAPIKey('');

      expect(res).toEqual(['Kibana API Key is required']);
    });

    it('should work with valid url', () => {
      const res = validateKibanaAPIKey('apikey');

      expect(res).toBeUndefined();
    });
  });

  describe('validateLogstashHosts', () => {
    it('should not work without any urls', () => {
      const res = validateLogstashHosts([]);

      expect(res).toEqual([{ message: 'Host is required' }]);
    });

    it('should work for valid hosts', () => {
      const res = validateLogstashHosts(['test.fr:5044']);

      expect(res).toBeUndefined();
    });

    it('should work with hostnames using uppercase letters', () => {
      const res = validateLogstashHosts(['tEsT.fr:9200', 'TEST2.fr:9200', 'teSt.fR:9999']);

      expect(res).toBeUndefined();
    });

    it('should throw for invalid hosts starting with http', () => {
      const res = validateLogstashHosts(['https://test.fr:5044']);

      expect(res).toEqual([
        { index: 0, message: 'Host address must begin with a domain name or IP address' },
      ]);
    });

    it('should throw for invalid host', () => {
      const res = validateLogstashHosts(['$#!$!@#!@#@!#!@#@#:!@#!@#']);

      expect(res).toEqual([{ index: 0, message: 'Invalid Host' }]);
    });
  });
  describe('validateYamlConfig', () => {
    it('should work with an empty yaml', () => {
      const res = validateYamlConfig(``);

      expect(res).toBeUndefined();
    });

    it('should work with valid yaml', () => {
      const res = validateYamlConfig(`test: 123`);

      expect(res).toBeUndefined();
    });

    it('should return an error with invalid yaml', () => {
      const res = validateYamlConfig(`{}}`);

      expect(res).toBeDefined();
      if (typeof res !== 'undefined') {
        expect(res[0]).toContain('Invalid YAML: ');
      }
    });
  });
  describe('validate', () => {
    it('should work with a valid fingerprint', () => {
      const res = validateCATrustedFingerPrint(
        '9f0a10411457adde3982ef01df20d2e7aa53a8ef29c50bcbfa3f3e93aebf631b'
      );

      expect(res).toBeUndefined();
    });

    it('should return an error with a invalid formatted fingerprint', () => {
      const res = validateCATrustedFingerPrint(
        '9F:0A:10:41:14:57:AD:DE:39:82:EF:01:DF:20:D2:E7:AA:53:A8:EF:29:C5:0B:CB:FA:3F:3E:93:AE:BF:63:1B'
      );

      expect(res).toEqual([
        'CA trusted fingerprint should be valid HEX encoded SHA-256 of a CA certificate',
      ]);
    });
  });

  describe('kafka fields', () => {
    it('should work with a valid headers', () => {
      const validHeaders = [
        { key: 'key', value: 'same_value' },
        { key: 'different_key', value: 'same_value' },
        { key: '1', value: '2' },
        { key: '_', value: '!' },
      ];
      validHeaders.forEach((header) => {
        expect(validateKafkaHeaders([header])).toBeUndefined();
      });

      expect(validateKafkaHeaders(validHeaders)).toBeUndefined();
    });

    it('should return an error with invalid headers', () => {
      const emptyValue = validateKafkaHeaders([{ key: 'test', value: '' }]);
      expect(emptyValue?.length).toEqual(1);
      expect(emptyValue).toEqual([
        {
          hasKeyError: false,
          hasValueError: true,
          index: 0,
          message: 'Missing value for key "test"',
        },
      ]);

      const emptyKey = validateKafkaHeaders([{ key: '', value: 'test' }]);
      expect(emptyKey?.length).toEqual(1);
      expect(emptyKey).toEqual([
        {
          hasKeyError: true,
          hasValueError: false,
          index: 0,
          message: 'Missing key for value "test"',
        },
      ]);

      const duplicatedKey = validateKafkaHeaders([
        { key: 'test', value: 'test2' },
        { key: 'test', value: 'test2' },
      ]);

      expect(duplicatedKey?.length).toEqual(1);
      expect(duplicatedKey).toEqual([
        {
          hasKeyError: true,
          hasValueError: false,
          index: 1,
          message: 'Duplicate key "test"',
        },
      ]);

      const lastInvalid = validateKafkaHeaders([
        { key: 'test', value: 'test2' },
        { key: 'test2', value: 'test' },
        { key: 'test', value: 'one' },
        { key: 'test3', value: '' },
      ]);

      expect(lastInvalid?.length).toEqual(2);
      expect(lastInvalid).toEqual([
        {
          hasKeyError: true,
          hasValueError: false,
          index: 2,
          message: 'Duplicate key "test"',
        },
        {
          hasKeyError: false,
          hasValueError: true,
          index: 3,
          message: 'Missing value for key "test3"',
        },
      ]);
    });
  });

  describe('SSL certificate validators', () => {
    describe('validateSSLCertificate', () => {
      it('should return an error when value is empty', () => {
        expect(validateSSLCertificate('')).toEqual(['SSL certificate is required']);
      });

      it('should return an error for a path containing whitespace', () => {
        expect(validateSSLCertificate('/path/with spaces/cert.pem')).toBeDefined();
      });

      it('should return undefined for a valid file path', () => {
        expect(validateSSLCertificate('/etc/ssl/cert.pem')).toBeUndefined();
      });

      it('should return undefined for inline PEM certificate content', () => {
        expect(
          validateSSLCertificate(
            '-----BEGIN CERTIFICATE-----\nMIIBIjANBg==\n-----END CERTIFICATE-----'
          )
        ).toBeUndefined();
      });
    });

    describe('validateSSLKey', () => {
      it('should return an error when value is empty', () => {
        expect(validateSSLKey('')).toEqual(['SSL key is required']);
      });

      it('should return an error for a path containing whitespace', () => {
        expect(validateSSLKey('/path/with spaces/key.pem')).toBeDefined();
      });

      it('should return undefined for a valid file path', () => {
        expect(validateSSLKey('/etc/ssl/key.pem')).toBeUndefined();
      });

      it('should return undefined for inline PEM key content', () => {
        expect(
          validateSSLKey(
            '-----BEGIN RSA PRIVATE KEY-----\nMIIBIjANBg==\n-----END RSA PRIVATE KEY-----'
          )
        ).toBeUndefined();
      });
    });

    describe('validateSslPathInput', () => {
      it('should return undefined for an empty string — the field is optional', () => {
        expect(validateSslPathInput('')).toBeUndefined();
      });

      it('should return undefined for a valid file path', () => {
        expect(validateSslPathInput('/etc/ssl/ca.pem')).toBeUndefined();
      });

      it('should return undefined for inline PEM content', () => {
        expect(
          validateSslPathInput(
            '-----BEGIN CERTIFICATE-----\nMIIBIjANBg==\n-----END CERTIFICATE-----'
          )
        ).toBeUndefined();
      });

      it('should return an error for a path containing whitespace', () => {
        expect(validateSslPathInput('/path/with spaces/cert.pem')).toBeDefined();
      });
    });
  });

  describe('validateDynamicKafkaTopics', () => {
    const validTopics = [
      { label: 'field1', value: '%{[field]}' },
      { label: 'field2', value: 'field2' },
      { label: 'field3', value: '%{[field2]}-%{[field3]}' },
      { label: 'field4', value: '%{[data_stream.type]}-%{[service.common_name]:agent-monitoring}' },
    ];
    const invalidBracketTopic = [{ label: '%{[field}', value: '%{[field}' }];
    const invalidPercentTopic = [{ label: '{[field]}', value: '{[field]}' }];
    it('should work with valid topics', () => {
      const res = validateDynamicKafkaTopics(validTopics);
      expect(res).toBeUndefined();
    });
    it("should return error with missing brackets in topic's name", () => {
      const res = validateDynamicKafkaTopics(invalidBracketTopic);
      expect(res).toEqual([
        'The topic should have a matching number of opening and closing brackets',
      ]);
    });
    it("should return error with missing percent sign before opening brackets in topic's name", () => {
      const res = validateDynamicKafkaTopics(invalidPercentTopic);
      expect(res).toEqual(['Opening brackets should be preceded by a percent sign']);
    });
    it('should return error when fallback terminator is missing', () => {
      const res = validateDynamicKafkaTopics([
        { label: 'field', value: '%{[service.common_name]:agent-monitoring' },
      ]);
      expect(res).toEqual([
        'The topic should have a matching number of opening and closing brackets',
      ]);
    });
    it('should return error when closing bracket appears before opening bracket', () => {
      const res = validateDynamicKafkaTopics([{ label: 'field', value: ']}%{[field' }]);
      expect(res).toEqual([
        'The topic should have a matching number of opening and closing brackets',
      ]);
    });
    it('should return error when opening square bracket is missing from token', () => {
      const res = validateDynamicKafkaTopics([{ label: 'field', value: '%{field]}' }]);
      expect(res).toEqual([
        'The topic should have a matching number of opening and closing brackets',
      ]);
    });
    it('should return error when square brackets are omitted entirely', () => {
      const res = validateDynamicKafkaTopics([{ label: 'field', value: '%{field}' }]);
      expect(res).toEqual([
        'The topic should have a matching number of opening and closing brackets',
      ]);
    });
    it('should return error when orphan closing delimiter precedes a valid token', () => {
      const res = validateDynamicKafkaTopics([{ label: 'field', value: ']}%{[field]}' }]);
      expect(res).toEqual([
        'The topic should have a matching number of opening and closing brackets',
      ]);
    });
    it('should return error when orphan closing delimiter follows a valid token', () => {
      const res = validateDynamicKafkaTopics([{ label: 'field', value: '%{[field]}]}' }]);
      expect(res).toEqual([
        'The topic should have a matching number of opening and closing brackets',
      ]);
    });
  });

  describe('Kafka OAuth2 validators', () => {
    describe('validateKafkaOAuth2ClientId', () => {
      it('should require a client id', () => {
        expect(validateKafkaOAuth2ClientId('')).toEqual(['Client ID is required']);
        expect(validateKafkaOAuth2ClientId('   ')).toEqual(['Client ID is required']);
      });

      it('should accept a client id', () => {
        expect(validateKafkaOAuth2ClientId('my-client')).toBeUndefined();
      });
    });

    describe('validateKafkaOAuth2ClientSecretSecret', () => {
      it('should require a client secret', () => {
        expect(validateKafkaOAuth2ClientSecretSecret('')).toEqual(['Client secret is required']);
        expect(validateKafkaOAuth2ClientSecretSecret(undefined)).toEqual([
          'Client secret is required',
        ]);
      });

      it('should accept a new client secret and a saved one', () => {
        expect(validateKafkaOAuth2ClientSecretSecret('my-secret')).toBeUndefined();
        expect(validateKafkaOAuth2ClientSecretSecret({ id: 'secret-id' })).toBeUndefined();
      });
    });

    describe('validateKafkaOAuth2ClientCertificateKeySecret', () => {
      it('should require a private key', () => {
        expect(validateKafkaOAuth2ClientCertificateKeySecret('')).toEqual([
          'Private key is required',
        ]);
        expect(validateKafkaOAuth2ClientCertificateKeySecret(undefined)).toEqual([
          'Private key is required',
        ]);
      });

      it('should accept a new private key and a saved one', () => {
        expect(validateKafkaOAuth2ClientCertificateKeySecret('-----BEGIN-----')).toBeUndefined();
        expect(validateKafkaOAuth2ClientCertificateKeySecret({ id: 'key-id' })).toBeUndefined();
      });
    });

    describe('validateKafkaOAuth2Claims', () => {
      it('should accept no claims or a JSON object', () => {
        expect(validateKafkaOAuth2Claims('')).toBeUndefined();
        expect(validateKafkaOAuth2Claims('  ')).toBeUndefined();
        expect(validateKafkaOAuth2Claims('{"sub": "my-client", "n": {"a": 1}}')).toBeUndefined();
        expect(validateKafkaOAuth2Claims('{}')).toBeUndefined();
      });

      it.each(['not json', '["a"]', '"text"', '42', 'null'])(
        'should reject %s, it is not a JSON object',
        (value) => {
          expect(validateKafkaOAuth2Claims(value)).toEqual([
            'The claims must be a JSON object, for example {"sub": "my-client"}',
          ]);
        }
      );
    });

    describe('validateKafkaOAuth2Seconds', () => {
      it('should accept no value or a number of seconds, decimals included', () => {
        expect(validateKafkaOAuth2Seconds('')).toBeUndefined();
        expect(validateKafkaOAuth2Seconds('  ')).toBeUndefined();
        expect(validateKafkaOAuth2Seconds('0')).toBeUndefined();
        expect(validateKafkaOAuth2Seconds('30')).toBeUndefined();
        expect(validateKafkaOAuth2Seconds('1.5')).toBeUndefined();
        expect(validateKafkaOAuth2Seconds('86400')).toBeUndefined();
      });

      it.each(['-1', '86401', 'abc', '10s', 'Infinity'])('should reject %s', (value) => {
        expect(validateKafkaOAuth2Seconds(value)).toEqual([
          'Specify a number of seconds between 0 and 86400',
        ]);
      });
    });

    describe('validateKafkaOAuth2TokenUrl', () => {
      it('should require a token url', () => {
        expect(validateKafkaOAuth2TokenUrl('')).toEqual(['Token URL is required']);
      });

      it('should accept an http or https url', () => {
        expect(validateKafkaOAuth2TokenUrl('https://idp.example.com/oauth2/token')).toBeUndefined();
        expect(validateKafkaOAuth2TokenUrl('http://localhost:8080/token')).toBeUndefined();
      });

      it('should reject another protocol', () => {
        expect(validateKafkaOAuth2TokenUrl('ftp://idp.example.com')).toEqual([
          'Token URL must start with http:// or https://',
        ]);
      });

      it('should reject something that is not a url', () => {
        expect(validateKafkaOAuth2TokenUrl('idp.example.com/token')).toEqual(['Invalid URL']);
        expect(validateKafkaOAuth2TokenUrl('not a url')).toEqual(['Invalid URL']);
      });
    });

    describe('Kerberos validators', () => {
      it.each([
        [validateKafkaKerberosConfigPath, 'Kerberos configuration file is required'],
        [validateKafkaKerberosRealm, 'Realm is required'],
        [validateKafkaKerberosKeytab, 'Keytab file is required'],
        [validateKafkaKerberosUsername, 'Username is required'],
        [validateKafkaKerberosPassword, 'Password is required'],
      ])('should require a value', (validate, message) => {
        expect(validate('')).toEqual([message]);
        expect(validate('value')).toBeUndefined();
      });

      it('should limit the length of the username, as the API does', () => {
        expect(validateKafkaKerberosUsername('a'.repeat(256))).toBeUndefined();
        expect(validateKafkaKerberosUsername('a'.repeat(257))).toEqual([
          'Username must be 256 characters or fewer',
        ]);
        // the form trims the value before it sends it
        expect(validateKafkaKerberosUsername(`  ${'a'.repeat(256)}  `)).toBeUndefined();
      });

      it('should not accept a value that is only white space, except for the password', () => {
        expect(validateKafkaKerberosRealm('  ')).toHaveLength(1);
        expect(validateKafkaKerberosPassword('  ')).toBeUndefined();
      });
    });

    describe('validateKafkaOAuth2EndpointParams', () => {
      it('should accept complete parameters and the empty row', () => {
        expect(
          validateKafkaOAuth2EndpointParams([
            { key: 'audience', value: 'kafka' },
            { key: '', value: '' },
          ])
        ).toBeUndefined();
      });

      it('should flag a parameter without value or without name', () => {
        expect(
          validateKafkaOAuth2EndpointParams([
            { key: 'audience', value: '' },
            { key: '', value: 'kafka' },
          ])
        ).toEqual([
          expect.objectContaining({ index: 0, hasKeyError: false, hasValueError: true }),
          expect.objectContaining({ index: 1, hasKeyError: true, hasValueError: false }),
        ]);
      });

      it('should flag the reserved name __proto__', () => {
        expect(validateKafkaOAuth2EndpointParams([{ key: '__proto__', value: 'kafka' }])).toEqual([
          {
            message: '"__proto__" is a reserved name and cannot be used',
            index: 0,
            hasKeyError: true,
            hasValueError: false,
          },
        ]);
      });
    });
  });
});

describe('OTLP validators', () => {
  describe('validateOtlpEndpoint', () => {
    it('should require an endpoint', () => {
      expect(validateOtlpEndpoint('')).toEqual(['Endpoint is required']);
      expect(validateOtlpEndpoint('  ')).toEqual(['Endpoint is required']);
    });

    it('should accept host:port and URLs', () => {
      expect(validateOtlpEndpoint('collector.example.com:4317')).toBeUndefined();
      expect(validateOtlpEndpoint('https://collector.example.com:4317')).toBeUndefined();
    });

    it('should reject spaces and long endpoints', () => {
      expect(validateOtlpEndpoint('collector example:4317')).toEqual([
        'Endpoint must not contain spaces',
      ]);
      expect(validateOtlpEndpoint('a'.repeat(2049))).toEqual([
        'Endpoint must be at most 2048 characters',
      ]);
    });
  });

  describe('validateOtlpDuration', () => {
    it.each(['', '0', '5s', '500ms', '1m30s', '1.5h', '10us', '2µs'])(
      'should accept %p',
      (value) => {
        expect(validateOtlpDuration(value)).toBeUndefined();
      }
    );

    it.each(['5', 'five seconds', '-5s', '5 s', 's'])('should reject %p', (value) => {
      expect(validateOtlpDuration(value)).toEqual(['Specify a duration such as 500ms, 5s, 1m30s']);
    });
  });

  describe('validateOtlpByteSize', () => {
    it.each(['', '0', '524288'])('should accept %p', (value) => {
      expect(validateOtlpByteSize(value)).toBeUndefined();
    });

    it.each(['-1', '1.5', 'abc', '99999999999999999999'])('should reject %p', (value) => {
      expect(validateOtlpByteSize(value)).toEqual(['Specify a whole number of bytes, 0 or more']);
    });
  });

  describe('validateOtlpCount', () => {
    it.each(['', '0', '100'])('should accept %p', (value) => {
      expect(validateOtlpCount(value)).toBeUndefined();
    });

    it.each(['-1', '1.5', 'abc', '99999999999999999999'])('should reject %p', (value) => {
      expect(validateOtlpCount(value)).toEqual(['Specify a whole number, 0 or more']);
    });
  });

  describe('validateOtlpDecimal', () => {
    it.each(['', '0', '1.5', '0.25', ' 2 ', '1e-7', '1E3'])('should accept %p', (value) => {
      expect(validateOtlpDecimal(value)).toBeUndefined();
    });

    it.each(['-1', '.5', '1.', '1e', 'abc'])('should reject %p', (value) => {
      expect(validateOtlpDecimal(value)).toEqual(['Specify a number, 0 or more']);
    });
  });

  describe('validateOtlpMetadataKeys', () => {
    it.each(['', 'a', 'a, b', ' a ,b '])('should accept %p', (value) => {
      expect(validateOtlpMetadataKeys(value)).toBeUndefined();
    });

    it('should reject keys that only differ by case', () => {
      expect(validateOtlpMetadataKeys('tenant, Tenant')).toEqual([
        'Metadata keys must be unique, whatever their case',
      ]);
    });

    it('should reject an empty key', () => {
      expect(validateOtlpMetadataKeys('a,,b')).toEqual([
        'Specify up to 100 metadata keys, separated by commas',
      ]);
    });

    it('should reject a key that is too long', () => {
      expect(validateOtlpMetadataKeys('k'.repeat(257))).toBeDefined();
    });

    it('should reject more than 100 keys', () => {
      expect(validateOtlpMetadataKeys(Array(101).fill('k').join(','))).toBeDefined();
    });
  });

  describe('validateOtlpPositiveCount', () => {
    it.each(['', '1', '50'])('should accept %p', (value) => {
      expect(validateOtlpPositiveCount(value)).toBeUndefined();
    });

    it.each(['0', '-1', '1.5', 'abc'])('should reject %p', (value) => {
      expect(validateOtlpPositiveCount(value)).toEqual(['Specify a whole number, 1 or more']);
    });
  });

  describe('validateOtlpPositiveDuration', () => {
    it.each(['', '1ms', '200ms', '1m30s', '0.5s'])('should accept %p', (value) => {
      expect(validateOtlpPositiveDuration(value)).toBeUndefined();
    });

    it.each(['0', '0s', '0.0s', '0m0s', '0.5ns', '0.5ns0.5ns'])('should reject %p', (value) => {
      expect(validateOtlpPositiveDuration(value)).toEqual([
        'Specify a duration longer than zero, such as 200ms, 1s',
      ]);
    });

    it('should reject what is not a duration', () => {
      expect(validateOtlpPositiveDuration('soon')).toEqual([
        'Specify a duration such as 500ms, 5s, 1m30s',
      ]);
    });
  });

  describe('validateOtlpRandomizationFactor', () => {
    it.each(['', '0', '0.5', '1'])('should accept %p', (value) => {
      expect(validateOtlpRandomizationFactor(value)).toBeUndefined();
    });

    it('should reject a number above 1', () => {
      expect(validateOtlpRandomizationFactor('1.5')).toEqual(['Specify a number from 0 to 1']);
    });

    it('should reject what is not a number', () => {
      expect(validateOtlpRandomizationFactor('abc')).toEqual(['Specify a number, 0 or more']);
    });
  });

  describe('parseOtlpDurationNs', () => {
    it.each([
      ['500ms', 500e6],
      ['5s', 5e9],
      ['1m30s', 90e9],
      ['1h', 3600e9],
      ['.5s', 500e6],
      ['1.5ns2.5ns', 3],
      ['1m1.001s', 61001e6],
      ['61001ms', 61001e6],
      ['30.50000000000000000000s', 30500e6],
      ['30500ms', 30500e6],
      ['0.99999999999999999ns', 1],
      ['0.9999999999999999ns', 1],
      ['1.123456789123456789123h', 4044444440844],
      ['0.3333333333333333333333m', 20000000000],
      ['0.9ns', 0],
      ['0', 0],
    ])('should parse %p', (value, expected) => {
      expect(parseOtlpDurationNs(value)).toBe(expected);
    });

    it.each(['', 'soon'])('should not parse %p', (value) => {
      expect(parseOtlpDurationNs(value)).toBeUndefined();
    });
  });

  describe('validateOtlpCompressionLevel', () => {
    it.each(['', '-2', '-1', '0', '9'])('should accept %p', (value) => {
      expect(validateOtlpCompressionLevel(value)).toBeUndefined();
    });

    it.each(['-3', '10', '1.5', 'best'])('should reject %p', (value) => {
      expect(validateOtlpCompressionLevel(value)).toEqual(['Specify a whole number from -2 to 9']);
    });
  });

  describe('validateOtlpNotManagedEndpoint', () => {
    const managedUrl = 'https://managed-otlp.ingest.elastic.cloud';
    const error = [
      'The managed OTLP endpoint is currently unsupported. Specify the endpoint of your own OTLP receiver.',
    ];

    it.each([
      'managed-otlp.ingest.elastic.cloud:443',
      'https://managed-otlp.ingest.elastic.cloud:4317',
      ' https://managed-otlp.ingest.elastic.cloud/v1/logs ',
      'HTTPS://MANAGED-OTLP.INGEST.ELASTIC.CLOUD',
    ])('rejects the managed endpoint %s', (endpoint) => {
      expect(validateOtlpNotManagedEndpoint(endpoint, managedUrl)).toEqual(error);
    });

    it('accepts other endpoints, empty values and any endpoint without a managed OTLP endpoint', () => {
      expect(
        validateOtlpNotManagedEndpoint('collector.example.com:4317', managedUrl)
      ).toBeUndefined();
      expect(validateOtlpNotManagedEndpoint('', managedUrl)).toBeUndefined();
      expect(
        validateOtlpNotManagedEndpoint('managed-otlp.ingest.elastic.cloud:443', undefined)
      ).toBeUndefined();
    });
  });

  describe('validateOtlpHttpUrl', () => {
    it.each(['', 'https://collector.example.com:4318/v1/traces', 'http://collector:4318'])(
      'should accept %p',
      (value) => {
        expect(validateOtlpHttpUrl(value)).toBeUndefined();
      }
    );

    it.each([
      'collector',
      'collector.example.com:4318/v1/traces',
      'grpc://collector.example.com:4317',
      'https://collector example.com',
    ])('should reject %p', (value) => {
      expect(validateOtlpHttpUrl(value)).toEqual([
        'Specify a URL such as https://collector.example.com:4318',
      ]);
    });

    it('should reject URLs longer than 2048 characters', () => {
      expect(validateOtlpHttpUrl(`https://${'a'.repeat(2048)}`)).toEqual([
        'URL must be at most 2048 characters',
      ]);
    });
  });

  describe('validateOtlpProxyUrl', () => {
    it.each(['', 'http://proxy:3128', 'https://proxy:3128', 'socks5://proxy:1080'])(
      'should accept %p',
      (value) => {
        expect(validateOtlpProxyUrl(value)).toBeUndefined();
      }
    );

    it.each(['proxy:3128', 'ftp://proxy:21'])('should reject %p', (value) => {
      expect(validateOtlpProxyUrl(value)).toEqual([
        'Specify a URL such as http://proxy.example.com:3128',
      ]);
    });
  });

  describe('validateOtlpHttpEndpoint', () => {
    it('should require an HTTP or HTTPS URL', () => {
      expect(validateOtlpHttpEndpoint('')).toEqual(['Endpoint is required']);
      expect(validateOtlpHttpEndpoint(' https://collector.example.com:4318 ')).toBeUndefined();
      expect(validateOtlpHttpEndpoint('collector.example.com:4317')).toEqual([
        'Specify a URL such as https://collector.example.com:4318',
      ]);
    });
  });

  describe('validateOtlpShortString', () => {
    it('should accept up to 256 characters', () => {
      expect(validateOtlpShortString('')).toBeUndefined();
      expect(validateOtlpShortString('a'.repeat(256))).toBeUndefined();
      expect(validateOtlpShortString('a'.repeat(257))).toEqual(['Must be at most 256 characters']);
    });
  });

  describe('validateOtlpHeaders', () => {
    it('should accept an empty row and complete pairs', () => {
      expect(validateOtlpHeaders([{ key: '', value: '' }])).toBeUndefined();
      expect(validateOtlpHeaders([{ key: 'x-tenant', value: 'acme' }])).toBeUndefined();
    });

    it('should reject incomplete pairs, duplicates and long values', () => {
      expect(validateOtlpHeaders([{ key: 'a', value: '' }])).toHaveLength(1);
      expect(
        validateOtlpHeaders([
          { key: 'a', value: '1' },
          { key: 'a', value: '2' },
        ])
      ).toHaveLength(1);
      expect(validateOtlpHeaders([{ key: 'a', value: 'v'.repeat(1001) }])).toEqual([
        expect.objectContaining({ index: 0, hasKeyError: false, hasValueError: true }),
      ]);
    });
  });

  describe('OTLP TLS', () => {
    const pem = (label: string, body = 'MIIB') =>
      `-----BEGIN ${label}-----\n${body}\n-----END ${label}-----`;

    it('validateOtlpTlsCertificatePem should accept CERTIFICATE blocks up to 65536 characters', () => {
      expect(validateOtlpTlsCertificatePem('')).toBeUndefined();
      expect(validateOtlpTlsCertificatePem(pem('CERTIFICATE'))).toBeUndefined();
      // a bundle, with the subject lines that tools often add between the blocks
      expect(
        validateOtlpTlsCertificatePem(
          `subject=CN = ca\n${pem('CERTIFICATE')}\nsubject=CN = intermediate\n${pem(
            'CERTIFICATE'
          )}\n`
        )
      ).toBeUndefined();
      expect(validateOtlpTlsCertificatePem(pem('CERTIFICATE', 'a'.repeat(65537)))).toEqual([
        'Must be at most 65536 characters',
      ]);
    });

    it('validateOtlpTlsCertificatePem should reject a value that is not PEM, such as a file path', () => {
      const invalid = [expect.stringContaining('Paste the PEM content')];
      expect(validateOtlpTlsCertificatePem('/etc/ssl/ca.pem')).toEqual(invalid);
      expect(validateOtlpTlsCertificatePem('-----BEGIN CERTIFICATE-----\nMIIB')).toEqual(invalid);
      expect(
        validateOtlpTlsCertificatePem('-----END CERTIFICATE-----\n-----BEGIN CERTIFICATE-----')
      ).toEqual(invalid);
      // mismatched labels, and a body that is not base64
      expect(
        validateOtlpTlsCertificatePem(
          '-----BEGIN CERTIFICATE-----\nMIIB\n-----END PRIVATE KEY-----'
        )
      ).toEqual(invalid);
      expect(validateOtlpTlsCertificatePem(pem('CERTIFICATE', 'not base64!'))).toEqual(invalid);
    });

    it('validateOtlpTlsCertificatePem should reject a private key, which would be saved in plain text', () => {
      ['PRIVATE KEY', 'RSA PRIVATE KEY', 'EC PRIVATE KEY'].forEach((label) =>
        expect(validateOtlpTlsCertificatePem(`${pem('CERTIFICATE')}\n${pem(label)}`)).toEqual([
          expect.stringContaining('Remove the private key: this setting is saved in plain text'),
        ])
      );
    });

    it('validateOtlpTlsCertificatePem should ignore other blocks, but require a certificate', () => {
      expect(
        validateOtlpTlsCertificatePem(`${pem('CERTIFICATE')}\n${pem('X509 CRL')}`)
      ).toBeUndefined();
      expect(validateOtlpTlsCertificatePem(pem('X509 CRL'))).toEqual([
        expect.stringContaining('Paste at least one certificate'),
      ]);
    });

    it('validateOtlpTlsPrivateKeyPem should accept the private keys that the collector loads', () => {
      ['PRIVATE KEY', 'RSA PRIVATE KEY', 'EC PRIVATE KEY'].forEach((label) =>
        expect(validateOtlpTlsPrivateKeyPem(pem(label))).toBeUndefined()
      );
      // the parameters that openssl writes before an EC key are ignored
      expect(
        validateOtlpTlsPrivateKeyPem(`${pem('EC PARAMETERS')}\n${pem('EC PRIVATE KEY')}`)
      ).toBeUndefined();
    });

    it('validateOtlpTlsPrivateKeyPem should reject a value without a key, and encrypted keys', () => {
      expect(validateOtlpTlsPrivateKeyPem(pem('CERTIFICATE'))).toEqual([
        expect.stringContaining('Paste a private key'),
      ]);
      expect(validateOtlpTlsPrivateKeyPem(pem('ENCRYPTED PRIVATE KEY'))).toEqual([
        'Encrypted private keys are not supported. Paste the decrypted key.',
      ]);
      expect(validateOtlpTlsPrivateKeyPem('not a key')).toEqual([
        expect.stringContaining('Paste the PEM content'),
      ]);
    });

    it('validateOtlpTlsPrivateKeyPemSecret should accept a stored secret', () => {
      expect(validateOtlpTlsPrivateKeyPemSecret({ id: 'secret-id' })).toBeUndefined();
      expect(validateOtlpTlsPrivateKeyPemSecret('not a key')).toHaveLength(1);
    });

    it('validateOtlpTlsKeyPemSecret should require a replacement of a saved key', () => {
      const required = ['Enter the new client key, or cancel the change'];
      expect(validateOtlpTlsKeyPemSecret('', true)).toEqual(required);
      expect(validateOtlpTlsKeyPemSecret('  \n', true)).toEqual(required);
      expect(validateOtlpTlsKeyPemSecret('', false)).toBeUndefined();
      expect(validateOtlpTlsKeyPemSecret(undefined, true)).toBeUndefined();
      expect(validateOtlpTlsKeyPemSecret({ id: 'secret-id' }, true)).toBeUndefined();
      expect(validateOtlpTlsKeyPemSecret(pem('PRIVATE KEY'), true)).toBeUndefined();
    });

    it('validateOtlpTlsFilePath should accept up to 4096 characters', () => {
      expect(validateOtlpTlsFilePath('/etc/ca.pem')).toBeUndefined();
      expect(validateOtlpTlsFilePath('a'.repeat(4097))).toEqual([
        'Must be at most 4096 characters',
      ]);
    });

    it('validateOtlpTlsVersion should only accept the versions that the collector supports', () => {
      expect(validateOtlpTlsVersion('')).toBeUndefined();
      ['1.0', '1.1', '1.2', '1.3'].forEach((version) =>
        expect(validateOtlpTlsVersion(version)).toBeUndefined()
      );
      expect(validateOtlpTlsVersion('1.2.0')).toEqual([
        '"1.2.0" is not a TLS version that the collector supports. Select one.',
      ]);
    });

    it('validateOtlpTlsCipherSuites should reject unknown cipher suites, naming them', () => {
      expect(
        validateOtlpTlsCipherSuites([
          'TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256',
          'TLS_RSA_WITH_AES_128_CBC_SHA',
          'TLS_AES_128_GCM_SHA256',
        ])
      ).toBeUndefined();
      expect(
        validateOtlpTlsCipherSuites(['TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256', 'TLS_TYPO'])
      ).toEqual([
        { message: '"TLS_TYPO" is not a cipher suite that the collector supports', index: 1 },
      ]);
      expect(
        validateOtlpTlsCipherSuites(Array(101).fill('TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256'))
      ).toEqual([{ message: 'Specify at most 100 cipher suites' }]);
    });

    describe('validateOtlpTlsPairedSettings', () => {
      const empty = {
        caPem: '',
        caFile: '',
        certPem: '',
        certFile: '',
        hasKeyPem: false,
        keyFile: '',
        minVersion: '',
        maxVersion: '',
        cipherSuites: [],
        includeInsecureCipherSuites: false,
      };

      it('should accept no settings, and a complete client certificate', () => {
        expect(validateOtlpTlsPairedSettings(empty)).toEqual({});
        expect(
          validateOtlpTlsPairedSettings({ ...empty, certPem: 'cert', hasKeyPem: true })
        ).toEqual({});
        expect(
          validateOtlpTlsPairedSettings({ ...empty, certFile: '/cert', keyFile: '/key' })
        ).toEqual({});
      });

      it('should reject a setting set both as PEM and as a file', () => {
        expect(
          validateOtlpTlsPairedSettings({
            ...empty,
            caPem: 'ca',
            caFile: '/ca',
            certPem: 'cert',
            certFile: '/cert',
            hasKeyPem: true,
            keyFile: '/key',
          })
        ).toEqual({
          caFile: ['Specify the certificate authority either as PEM or as a file, not both'],
          certFile: ['Specify the client certificate either as PEM or as a file, not both'],
          keyFile: ['Specify the client key either as PEM or as a file, not both'],
        });
      });

      it('should require the client certificate and key together', () => {
        expect(validateOtlpTlsPairedSettings({ ...empty, certPem: 'cert' })).toEqual({
          keyPem: [expect.stringContaining('Specify the client key')],
        });
        expect(validateOtlpTlsPairedSettings({ ...empty, hasKeyPem: true })).toEqual({
          certPem: [expect.stringContaining('Specify the client certificate')],
        });
        expect(validateOtlpTlsPairedSettings({ ...empty, keyFile: '/key' })).toEqual({
          certPem: [expect.stringContaining('Specify the client certificate')],
        });
      });

      it('should ignore blank values', () => {
        expect(validateOtlpTlsPairedSettings({ ...empty, caPem: ' ', caFile: '/ca' })).toEqual({});
      });

      it('should reject a maximum TLS version lower than the minimum', () => {
        expect(
          validateOtlpTlsPairedSettings({ ...empty, minVersion: '1.0', maxVersion: '1.1' })
        ).toEqual({});
        expect(
          validateOtlpTlsPairedSettings({ ...empty, minVersion: '1.3', maxVersion: '1.2' })
        ).toEqual({ maxVersion: [expect.stringContaining('cannot be lower')] });
        // the collector uses TLS 1.2 as the minimum when it is not set
        expect(validateOtlpTlsPairedSettings({ ...empty, maxVersion: '1.1' })).toEqual({
          maxVersion: [expect.stringContaining('1.2 when not set')],
        });
      });

      it('should not compare a version that the collector does not support', () => {
        expect(
          validateOtlpTlsPairedSettings({ ...empty, minVersion: '1.2.0', maxVersion: '1.10' })
        ).toEqual({});
      });

      it('should require allowing the insecure cipher suites that are used', () => {
        const cipherSuites = ['TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256', 'TLS_RSA_WITH_RC4_128_SHA'];
        expect(validateOtlpTlsPairedSettings({ ...empty, cipherSuites })).toEqual({
          cipherSuites: [
            'Turn on "Allow insecure cipher suites" to use the insecure cipher suite TLS_RSA_WITH_RC4_128_SHA',
          ],
        });
        expect(
          validateOtlpTlsPairedSettings({
            ...empty,
            cipherSuites,
            includeInsecureCipherSuites: true,
          })
        ).toEqual({});
      });
    });
  });
});
