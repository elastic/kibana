/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * B5 refactor: custom filters (base64_decode_bytes, json_parse, entries, pick, chunk) are now registered
 * once inside createWorkflowLiquidEngine, not separately in each consumer.
 *
 * These tests verify:
 * 1. Every engine returned by the factory includes all custom filters.
 * 2. The `entries` filter is the *real* object-to-array implementation — not the
 *    no-op identity stub that previously existed in liquid_parse_cache.ts.
 * 3. The `json_parse` and `pick` filter behaviours are correct.
 * 4. Filters work correctly regardless of whether strictFilters is set.
 */

import { createWorkflowLiquidEngine } from './create_workflow_liquid_engine';

describe('createWorkflowLiquidEngine — built-in custom filters (B5)', () => {
  describe('jwt filters', () => {
    const token =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMifQ.jROrizwXV3Yj14Ofaz1zAq07YgNrxjQNyL-0slLq5Tw';
    const secret = 'top-secret-value';

    it('signs the HS256 reference payload', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      expect(
        engine.evalValueSync('payload | jwt_sign: "secret"', { payload: { sub: '123' } })
      ).toBe(token);
    });

    it('verifies a token and returns the payload', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      const signed = engine.evalValueSync('payload | jwt_sign: secret', {
        payload: { sub: '123', role: 'admin' },
        secret,
      });
      expect(engine.evalValueSync('token | jwt_verify: secret', { token: signed, secret })).toEqual(
        {
          sub: '123',
          role: 'admin',
        }
      );
    });

    it('rejects a token signed with a different secret', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      expect(() => engine.evalValueSync(`"${token}" | jwt_verify: "${secret}"`)).toThrow(
        'Invalid JWT signature'
      );
      try {
        engine.evalValueSync(`"${token}" | jwt_verify: "${secret}"`);
      } catch (error) {
        expect(error instanceof Error ? error.message : '').not.toContain(secret);
      }
    });

    it('rejects an unsigned algorithm', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      const unsigned =
        'eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJzdWIiOiIxMjMifQ.jROrizwXV3Yj14Ofaz1zAq07YgNrxjQNyL-0slLq5Tw';
      expect(() => engine.evalValueSync(`"${unsigned}" | jwt_verify: "secret"`)).toThrow(
        'JWT algorithm must be HS256'
      );
    });

    it('rejects a signature that is not canonical base64url', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      expect(() => engine.evalValueSync(`"${token.slice(0, -1)}x" | jwt_verify: "secret"`)).toThrow(
        'Invalid JWT signature'
      );
    });

    it('rejects a crit header', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      const critical =
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCIsImNyaXQiOlsiZXhwIl19.eyJzdWIiOiIxMjMifQ.TiopElhavfVSFFRSBjwgIT78iK5ebDpSW_Q3DA5Sq70';
      expect(() => engine.evalValueSync(`"${critical}" | jwt_verify: "secret"`)).toThrow(
        'JWT crit header is not supported'
      );
    });

    it('rejects expired, not yet active and malformed time claims', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      const now = Math.floor(Date.now() / 1000);
      const verify = (payload: Record<string, unknown>) => () =>
        engine.evalValueSync('token | jwt_verify: secret', {
          token: engine.evalValueSync('payload | jwt_sign: secret', { payload, secret }),
          secret,
        });

      expect(verify({ sub: '123', exp: now - 60 })).toThrow('JWT has expired');
      expect(verify({ sub: '123', nbf: now + 60 })).toThrow('JWT is not active yet');
      expect(verify({ sub: '123', exp: String(now + 60) })).toThrow('Invalid JWT');
      expect(verify({ sub: '123', exp: now + 60, nbf: now - 60 })).not.toThrow();
    });

    it('requires a payload and secret, including the nil literal', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      expect(() => engine.evalValueSync('nil | jwt_sign: "secret"')).toThrow(
        'JWT payload must be an object'
      );
      expect(() => engine.evalValueSync('payload | jwt_sign: nil', { payload: {} })).toThrow(
        'JWT secret is required'
      );
      expect(() => engine.evalValueSync('payload | jwt_sign: ""', { payload: {} })).toThrow(
        'JWT secret is required'
      );
      expect(() => engine.evalValueSync(`"${token}" | jwt_verify: ""`)).toThrow(
        'JWT secret is required'
      );
    });

    it('rejects a secret that is not a string', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      for (const secretValue of [{ key: 'secret' }, ['secret'], 123]) {
        expect(() =>
          engine.evalValueSync('payload | jwt_sign: secret', {
            payload: { sub: '123' },
            secret: secretValue,
          })
        ).toThrow('JWT secret is required');
        expect(() =>
          engine.evalValueSync(`"${token}" | jwt_verify: secret`, { secret: secretValue })
        ).toThrow('JWT secret is required');
      }
    });

    it('stops serializing a payload with shared references at the memory limit', () => {
      const engine = createWorkflowLiquidEngine({ memoryLimit: 1000 });
      let payload: unknown[] = ['leaf'];
      for (let depth = 0; depth < 40; depth++) {
        payload = [payload, payload];
      }
      expect(() =>
        engine.evalValueSync('payload | jwt_sign: "secret"', { payload: { data: payload } })
      ).toThrow('memory alloc limit exceeded');
    });

    it('only signs and returns claims objects', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      expect(() => engine.evalValueSync('"sub" | jwt_sign: "secret"')).toThrow(
        'JWT payload must be an object'
      );
      expect(() =>
        engine.evalValueSync('payload | jwt_sign: "secret"', { payload: ['sub'] })
      ).toThrow('JWT payload must be an object');
      expect(() =>
        engine.evalValueSync('payload | jwt_sign: "secret"', { payload: new Date(0) })
      ).toThrow('JWT payload must be an object');
      const stringPayloadToken =
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.InN1YiI.Iip_IAR9SchOy3gzDb05ZkVaeRWtq5-xNt-rAiYU7nE';
      expect(() => engine.evalValueSync(`"${stringPayloadToken}" | jwt_verify: "secret"`)).toThrow(
        'Invalid JWT'
      );
    });

    it('signs and verifies a large payload up to the size cap', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      const payload = { data: 'a'.repeat(10_000) };
      const signed = engine.evalValueSync('payload | jwt_sign: "secret"', { payload });
      expect(engine.evalValueSync('signed | jwt_verify: "secret"', { signed })).toEqual(payload);
      expect(() =>
        engine.evalValueSync('payload | jwt_sign: "secret"', {
          payload: { data: 'a'.repeat(20_000) },
        })
      ).toThrow('JWT payload is too large');
      expect(() =>
        engine.evalValueSync('payload | jwt_sign: "secret"', {
          payload: { data: 'a'.repeat(13_000) },
        })
      ).toThrow('JWT payload is too large');
      expect(() =>
        engine.evalValueSync('token | jwt_verify: "secret"', { token: 'a'.repeat(20_000) })
      ).toThrow('JWT is too large');
    });

    it('signs with a secret that contains a lone surrogate like Node does', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      expect(
        engine.evalValueSync('payload | jwt_sign: secret', {
          payload: { sub: '123' },
          secret: '\uD83D',
        })
      ).toBe(
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMifQ.mwP7rp_7eC13KcDyoLetQT23OVUCDYCySKOuH3auNWY'
      );
    });

    it('counts the payload against the memory limit', () => {
      const engine = createWorkflowLiquidEngine({ memoryLimit: 100 });
      expect(() =>
        engine.evalValueSync('payload | jwt_sign: "secret"', { payload: { data: 'x' } })
      ).not.toThrow();
      expect(() =>
        engine.evalValueSync('payload | jwt_sign: "secret"', { payload: { data: 'x'.repeat(200) } })
      ).toThrow('memory alloc limit exceeded');
      expect(() =>
        engine.evalValueSync('payload | jwt_sign: "secret"', { payload: { ['k'.repeat(200)]: 1 } })
      ).toThrow('memory alloc limit exceeded');
    });
  });

  describe('aes_gcm filters', () => {
    const randomKey = (size: number) =>
      Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(size))).toString('base64');
    const key = randomKey(32);
    const plaintext = 'Polyjuice ✓ 🧪';
    // Node crypto: aes-256-gcm of "hello" with key 0x07 * 32 and IV 0x01 * 12, as IV ‖ ciphertext ‖ tag.
    const referenceKey = Buffer.alloc(32, 7).toString('base64');
    const reference = 'AQEBAQEBAQEBAQEBHoTl2/82QKeGu1+KTgTP8O1Ls0T5';

    const evalError = (expression: string, context: Record<string, unknown>): string => {
      try {
        createWorkflowLiquidEngine({ strictFilters: true }).evalValueSync(expression, context);
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
      throw new Error('Expected the expression to throw');
    };

    it.each([16, 24, 32])('round-trips UTF-8 text with a %i-byte key', (size) => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      const context = { value: plaintext, key: randomKey(size) };
      expect(
        engine.evalValueSync('value | aes_gcm_encrypt: key | aes_gcm_decrypt: key', context)
      ).toBe(plaintext);
    });

    it('matches the Node crypto reference in both directions', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      const getRandomValues = jest
        .spyOn(globalThis.crypto, 'getRandomValues')
        .mockImplementation((array) => {
          new Uint8Array(array.buffer, array.byteOffset, array.byteLength).fill(1);
          return array;
        });
      try {
        expect(engine.evalValueSync('"hello" | aes_gcm_encrypt: key', { key: referenceKey })).toBe(
          reference
        );
      } finally {
        getRandomValues.mockRestore();
      }
      expect(
        engine.evalValueSync('value | aes_gcm_decrypt: key', {
          value: reference,
          key: referenceKey,
        })
      ).toBe('hello');
    });

    it('round-trips a large value', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      const value = 'x'.repeat(4 * 1024 * 1024);
      expect(
        engine.evalValueSync('value | aes_gcm_encrypt: key | aes_gcm_decrypt: key', { value, key })
      ).toBe(value);
    });

    it('uses a fresh IV for every encryption', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      const context = { value: plaintext, key };
      expect(engine.evalValueSync('value | aes_gcm_encrypt: key', context)).not.toBe(
        engine.evalValueSync('value | aes_gcm_encrypt: key', context)
      );
    });

    it('encrypts empty strings and scalars', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      expect(
        engine.evalValueSync('"" | aes_gcm_encrypt: key | aes_gcm_decrypt: key', { key })
      ).toBe('');
      expect(
        engine.evalValueSync('42 | aes_gcm_encrypt: key | aes_gcm_decrypt: key', { key })
      ).toBe('42');
    });

    it('rejects a wrong key or modified ciphertext without leaking the key or plaintext', () => {
      const bytes = Buffer.from(reference, 'base64');
      bytes[14] = (bytes[14] + 1) % 256;
      for (const [value, decryptKey] of [
        [reference, key],
        [bytes.toString('base64'), referenceKey],
      ]) {
        const message = evalError('value | aes_gcm_decrypt: key', { value, key: decryptKey });
        expect(message).toContain('aes_gcm_decrypt failed: wrong key or modified ciphertext');
        expect(message).not.toContain(decryptKey);
        expect(message).not.toContain('hello');
      }
    });

    it.each([
      ['missing', undefined],
      ['empty', ''],
      ['not base64', 'not a key!'],
      ['the wrong size', randomKey(20)],
      ['too long', randomKey(1024)],
      ['a non-string', 42],
    ])('rejects a key that is %s without leaking it', (_label, badKey) => {
      for (const filter of ['aes_gcm_encrypt', 'aes_gcm_decrypt']) {
        const message = evalError(`value | ${filter}: key`, { value: reference, key: badKey });
        expect(message).toContain(`${filter} requires a base64-encoded 16, 24, or 32-byte key`);
        if (typeof badKey === 'string' && badKey.length > 0) {
          expect(message).not.toContain(badKey);
        }
      }
    });

    it('rejects malformed ciphertext and non-string values', () => {
      for (const value of ['not base64!', Buffer.alloc(27).toString('base64')]) {
        expect(evalError('value | aes_gcm_decrypt: key', { value, key })).toContain(
          'aes_gcm_decrypt requires base64-encoded AES-GCM ciphertext'
        );
      }
      expect(evalError('value | aes_gcm_encrypt: key', { value: { a: 1 }, key })).toContain(
        'aes_gcm_encrypt requires a string value'
      );
    });

    it('counts the input against the memory limit', () => {
      const engine = createWorkflowLiquidEngine({ memoryLimit: 100 });
      expect(() =>
        engine.evalValueSync('value | aes_gcm_encrypt: key', { value: 'x'.repeat(50), key })
      ).not.toThrow();
      expect(() =>
        engine.evalValueSync('value | aes_gcm_encrypt: key', { value: 'x'.repeat(200), key })
      ).toThrow('memory alloc limit exceeded');
    });
  });

  describe('digest filters', () => {
    const longMessage = 'a'.repeat(120);
    const vectors = {
      md5: {
        empty: 'd41d8cd98f00b204e9800998ecf8427e',
        polyHex: 'eb74b545059a4e7a78846c6cb60c056c',
        polyB64: '63S1RQWaTnp4hGxstgwFbA==',
        helloHex: 'be50e8478cf24ff3595bc7307fb91b50',
        longHex: '5f61c0ccad4cac44c75ff505e1f1e537',
        hmacHex: 'b4d3cc15a459dce33320b99e5c013068',
        hmacB64: 'tNPMFaRZ3OMzILmeXAEwaA==',
        longKeyHex: '1faa6237bf6942d5ee28884e4bb4428a',
        blockSize: 64,
      },
      sha1: {
        empty: 'da39a3ee5e6b4b0d3255bfef95601890afd80709',
        polyHex: 'bd0ca3935467e5238d7662ada4df899f09b70d5a',
        polyB64: 'vQyjk1Rn5SONdmKtpN+Jnwm3DVo=',
        helloHex: '35b5ea45c5e41f78b46a937cc74d41dfea920890',
        longHex: 'f34c1488385346a55709ba056ddd08280dd4c6d6',
        hmacHex: '63304203b005ea4bc80546f1c6fdfe252d2062b2',
        hmacB64: 'YzBCA7AF6kvIBUbxxv3+JS0gYrI=',
        longKeyHex: '1ad3049a0c33fc130853bf50a1f9b099311ece2c',
        blockSize: 64,
      },
      sha512: {
        empty:
          'cf83e1357eefb8bdf1542850d66d8007d620e4050b5715dc83f4a921d36ce9ce47d0d13c5d85f2b0ff8318d2877eec2f63b931bd47417a81a538327af927da3e',
        polyHex:
          'de4144d7f07a969eab473ee191ba40e0e6af29d32e673cae65cd9ddd5aa6ead140477275e2b10ab0b81f9108c6ffdd795d32ee60bc5a54dfb9066aaf11078539',
        polyB64:
          '3kFE1/B6lp6rRz7hkbpA4OavKdMuZzyuZc2d3Vqm6tFAR3J14rEKsLgfkQjG/915XTLuYLxaVN+5BmqvEQeFOQ==',
        helloHex:
          'a67e831011aa41ebb2a218c8ff727f1c60d62f06e1681678d176a81cd72ee69e7250c4c943cacbab28e42768615a5c41b6b0d42591d2c26a65670b38e97306dc',
        longHex:
          'f241de612b01aa2fa3cf01531d2a8e5e17fc761dfd48a704a834a47f57d6eade7804ecc39be42fdef16ec6adeaf7c01c2fd0c4cc97d3860907cfa4a3b36d0c05',
        hmacHex:
          '306abfb84d8223e80184039e4e51f81d1f6d7cbd0da2105d6ec4948ca3bd55c00aa22bd5e1da20f6a73f0078b2e1a12c115ba542834eba94668820a54a1da6cf',
        hmacB64:
          'MGq/uE2CI+gBhAOeTlH4HR9tfL0NohBdbsSUjKO9VcAKoivV4dog9qc/AHiy4aEsEVulQoNOupRmiCClSh2mzw==',
        longKeyHex:
          '337269c2b626c9d0f3fad0b3479c34b8805b3d67648195f93c699cd28ddbc5680d20b2f7f67d419d0933186b2574c8ba929d31233e112881b15d82fac998ccb9',
        blockSize: 128,
      },
    } as const;

    it.each(Object.entries(vectors))(
      '%s matches known hex and base64 digests',
      (algorithm, vector) => {
        const engine = createWorkflowLiquidEngine({ strictFilters: true });
        expect(engine.evalValueSync(`val | ${algorithm}`, { val: '' })).toBe(vector.empty);
        expect(engine.evalValueSync(`val | ${algorithm}`, { val: 'Polyjuice' })).toBe(
          vector.polyHex
        );
        expect(engine.evalValueSync(`val | ${algorithm}: "base64"`, { val: 'Polyjuice' })).toBe(
          vector.polyB64
        );
        expect(engine.evalValueSync(`val | ${algorithm}`, { val: 'héllo' })).toBe(vector.helloHex);
        expect(engine.evalValueSync(`val | ${algorithm}`, { val: longMessage })).toBe(
          vector.longHex
        );
        expect(
          engine.evalValueSync(`val | hmac_${algorithm}: key`, { val: 'Polyjuice', key: 'Polina' })
        ).toBe(vector.hmacHex);
        expect(
          engine.evalValueSync(`val | hmac_${algorithm}: key, "base64"`, {
            val: 'Polyjuice',
            key: 'Polina',
          })
        ).toBe(vector.hmacB64);
        expect(
          engine.evalValueSync(`val | hmac_${algorithm}: key`, {
            val: 'Polyjuice',
            key: 'k'.repeat(vector.blockSize + 5),
          })
        ).toBe(vector.longKeyHex);
      }
    );

    it('leaves the built-in sha256 filters unchanged', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      expect(engine.evalValueSync('"Polyjuice" | sha256')).toBe(
        '44ac1d7a2936e30a5de07082fd65d6fe9b1fb658a1a98bfe65bc5959beac5dd0'
      );
      expect(engine.evalValueSync('"Polyjuice" | hmac_sha256: "Polina"')).toBe(
        '8e0d5d65cff1242a4af66c8f4a32854fd5fb80edcc8aabe9b302b29c7c71dc20'
      );
    });

    it('hashes null, undefined, nil and empty as empty strings', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      expect(engine.evalValueSync('value | md5', { value: null })).toBe(vectors.md5.empty);
      expect(engine.evalValueSync('value | md5', { value: undefined })).toBe(vectors.md5.empty);
      expect(engine.evalValueSync('nil | md5')).toBe(vectors.md5.empty);
      expect(engine.evalValueSync('empty | md5')).toBe(vectors.md5.empty);
    });

    it.each(Object.keys(vectors))(
      'rejects a missing, empty or non-string hmac_%s key',
      (algorithm) => {
        const engine = createWorkflowLiquidEngine({ strictFilters: true });
        const error = `hmac_${algorithm} requires a non-empty key`;
        for (const key of ['nil', '""', 'consts.missing_key']) {
          expect(() =>
            engine.evalValueSync(`"Polyjuice" | hmac_${algorithm}: ${key}`, { consts: {} })
          ).toThrow(error);
        }
        expect(() => engine.evalValueSync(`"Polyjuice" | hmac_${algorithm}`)).toThrow(error);
        for (const key of [{ key: 'Polina' }, ['Polina'], 123]) {
          expect(() =>
            engine.evalValueSync(`"Polyjuice" | hmac_${algorithm}: key`, { key })
          ).toThrow(error);
        }
      }
    );

    it('hashes a lone surrogate like Node does', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      expect(engine.evalValueSync('value | md5', { value: 'ab\uD83D' })).toBe(
        '097137c7a0ce59239159d529b42a9a8f'
      );
      expect(() =>
        engine.evalValueSync('value | hmac_md5: key', { value: 'ab\uD83D', key: '\uD83D' })
      ).not.toThrow();
    });

    it('hashes a large value', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      expect(engine.evalValueSync('value | md5', { value: 'a'.repeat(200_000) })).toBe(
        '561b1994f6baacd6e5eaf4baaa12849f'
      );
    });

    it('joins array values before hashing, matching Liquid stringify', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      expect(engine.evalValueSync('value | md5', { value: ['Poly', 'juice'] })).toBe(
        vectors.md5.polyHex
      );
    });

    it('rejects an unknown encoding', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      expect(() => engine.evalValueSync('"Polyjuice" | md5: "base64url"')).toThrow(
        'Unsupported digest encoding'
      );
    });

    it('checks the memory limit before hashing', () => {
      const engine = createWorkflowLiquidEngine({ memoryLimit: 1 });
      expect(() => engine.evalValueSync('"Polyjuice" | md5')).toThrow(
        'memory alloc limit exceeded'
      );
    });
  });

  describe('base64url filters', () => {
    const engine = createWorkflowLiquidEngine({ strictFilters: true });

    it('encodes without padding and uses the URL-safe alphabet', () => {
      expect(engine.parseAndRenderSync('{{ "subjects?" | base64url_encode }}')).toBe(
        Buffer.from('subjects?').toString('base64url')
      );
      expect(engine.parseAndRenderSync('{{ "Hello World" | base64url_encode }}')).toBe(
        'SGVsbG8gV29ybGQ'
      );
    });

    it('round-trips unicode', () => {
      const encoded = engine.parseAndRenderSync('{{ text | base64url_encode }}', { text: 'héllo' });
      expect(engine.parseAndRenderSync('{{ encoded | base64url_decode }}', { encoded })).toBe(
        'héllo'
      );
    });

    it('rejects a value that is not base64url', () => {
      expect(() => engine.parseAndRenderSync('{{ "a+b" | base64url_decode }}')).toThrow(
        'Invalid base64url value'
      );
      expect(() => engine.parseAndRenderSync('{{ "abcde" | base64url_decode }}')).toThrow(
        'Invalid base64url value'
      );
      expect(() => engine.parseAndRenderSync('{{ "SGVsbG8==" | base64url_decode }}')).toThrow(
        'Invalid base64url value'
      );
    });

    it('accepts padded input', () => {
      expect(engine.parseAndRenderSync('{{ "SGVsbG8=" | base64url_decode }}')).toBe('Hello');
    });

    it('keeps a leading byte order mark', () => {
      const encoded = engine.parseAndRenderSync('{{ text | base64url_encode }}', {
        text: '\uFEFFhello',
      });
      expect(engine.parseAndRenderSync('{{ encoded | base64url_decode }}', { encoded })).toBe(
        '\uFEFFhello'
      );
    });

    it('decodes the URL-safe alphabet without Buffer', () => {
      const { Buffer: NodeBuffer } = globalThis;
      Reflect.deleteProperty(globalThis, 'Buffer');
      try {
        expect(engine.parseAndRenderSync('{{ "c3ViamVjdHM_Pz4-" | base64url_decode }}')).toBe(
          'subjects??>>'
        );
      } finally {
        globalThis.Buffer = NodeBuffer;
      }
    });
  });

  describe('base64_decode_bytes filter', () => {
    it('preserves arbitrary binary data', () => {
      const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe]);
      const engine = createWorkflowLiquidEngine({ strictFilters: true });

      const result = engine.evalValueSync('val | base64_decode_bytes', {
        val: bytes.toString('base64'),
      });

      expect(Buffer.isBuffer(result)).toBe(true);
      expect(result).toEqual(bytes);
    });

    it('checks the memory limit before decoding', () => {
      const engine = createWorkflowLiquidEngine({ memoryLimit: 1 });

      expect(() => engine.evalValueSync('"iVBORw==" | base64_decode_bytes')).toThrow(
        'memory alloc limit exceeded'
      );
    });
  });

  // -----------------------------------------------------------------------
  // json_parse
  // -----------------------------------------------------------------------
  describe('json_parse filter', () => {
    it('parses a valid JSON string to an object (rendered via | json)', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      const result = engine.parseAndRenderSync('{{ val | json_parse | json }}', {
        val: '{"a":1}',
      });
      expect(JSON.parse(result)).toEqual({ a: 1 });
    });

    it('returns the input unchanged for non-string values', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      const result = engine.parseAndRenderSync('{{ val | json_parse }}', { val: 42 });
      expect(result).toBe('42');
    });

    it('returns the original string when JSON is invalid', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      const result = engine.parseAndRenderSync('{{ val | json_parse }}', { val: 'not-json' });
      expect(result).toBe('not-json');
    });
  });

  // -----------------------------------------------------------------------
  // entries — key fix: the former no-op stub in liquid_parse_cache.ts is gone
  // -----------------------------------------------------------------------
  describe('entries filter', () => {
    it('converts a plain object to an array of { key, value } pairs', () => {
      // Previously, the engine returned by getLiquidInstance() (liquid_parse_cache.ts)
      // had a no-op entries filter that simply returned the input unchanged.
      // After B5, every engine shares the same real implementation.
      const engine = createWorkflowLiquidEngine({ strictFilters: true, strictVariables: false });
      const result = engine.parseAndRenderSync(
        '{% assign pairs = obj | entries %}{% for p in pairs %}{{ p.key }}={{ p.value }} {% endfor %}',
        { obj: { x: 1, y: 2 } }
      );
      // Order is insertion order (Object.entries guarantee)
      expect(result.trim()).toBe('x=1 y=2');
    });

    it('returns a non-object value unchanged (array passthrough)', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      const result = engine.parseAndRenderSync('{{ val | entries | json }}', {
        val: [1, 2, 3],
      });
      expect(JSON.parse(result)).toEqual([1, 2, 3]);
    });

    it('returns null unchanged', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      const result = engine.parseAndRenderSync('{{ val | entries }}', { val: null });
      expect(result).toBe('');
    });
  });

  // -----------------------------------------------------------------------
  // flatten_keys
  // -----------------------------------------------------------------------
  describe('flatten_keys filter', () => {
    it('joins the path to each leaf with dots', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      const result = engine.parseAndRenderSync('{{ obj | flatten_keys | json }}', {
        obj: { session: { user_agents: ['curl'], source_ips: ['10.0.0.1'] } },
      });
      expect(JSON.parse(result)).toEqual({
        'session.user_agents': ['curl'],
        'session.source_ips': ['10.0.0.1'],
      });
    });

    it('lets a template iterate the dotted names', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      const result = engine.parseAndRenderSync(
        '{% assign flat = obj | flatten_keys %}{% for c in flat %}{{ c[0] }};{% endfor %}',
        { obj: { a: { b: 1, c: 2 } } }
      );
      expect(result).toBe('a.b;a.c;');
    });

    it('unwraps a Liquid literal before flattening', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      expect(engine.parseAndRenderSync('{{ nil | flatten_keys | json }}')).toBe('null');
    });

    it('renders the autocompletion example', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      const result = engine.parseAndRenderSync(
        `{{ '{"session": {"ips": ["10.0.0.1"]}}' | json_parse | flatten_keys | json }}`
      );
      expect(result).toBe('{"session.ips":["10.0.0.1"]}');
    });

    it('charges the paths it builds to the memory limit', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true, memoryLimit: 1_000 });
      const longKey = 'k'.repeat(100);
      const leaves = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`leaf${i}`, i]));
      expect(() =>
        engine.parseAndRenderSync('{{ obj | flatten_keys | size }}', {
          obj: { [longKey]: leaves },
        })
      ).toThrow(/memory alloc limit exceeded/);
    });
  });

  // -----------------------------------------------------------------------
  // pick
  // -----------------------------------------------------------------------
  describe('pick filter', () => {
    it('keeps only the requested dotted-path fields', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      const result = engine.parseAndRenderSync('{{ obj | pick: "a", "b.c" | json }}', {
        obj: { a: 1, b: { c: 2, d: 99 }, z: 42 },
      });
      expect(JSON.parse(result)).toEqual({ a: 1, b: { c: 2 } });
    });

    it('accepts a single array of paths passed as argument', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true, strictVariables: false });
      const result = engine.parseAndRenderSync(
        '{% assign paths = "a,b" | split: "," %}{{ obj | pick: paths | json }}',
        { obj: { a: 1, b: 2, c: 3 } }
      );
      expect(JSON.parse(result)).toEqual({ a: 1, b: 2 });
    });
  });

  // -----------------------------------------------------------------------
  // chunk — lets a foreach iterate batches of items instead of single items
  // -----------------------------------------------------------------------
  describe('chunk filter', () => {
    const chunkOf = (engine: ReturnType<typeof createWorkflowLiquidEngine>, template: string) =>
      JSON.parse(engine.parseAndRenderSync(template, { items: [1, 2, 3, 4, 5] }));

    it('splits an array into consecutive groups of the requested size', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      expect(chunkOf(engine, '{{ items | chunk: 2 | json }}')).toEqual([[1, 2], [3, 4], [5]]);
    });

    it('returns a single group when the size is larger than the array', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      expect(chunkOf(engine, '{{ items | chunk: 50 | json }}')).toEqual([[1, 2, 3, 4, 5]]);
    });

    it('returns an empty list of groups for an empty array', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      const result = engine.parseAndRenderSync('{{ items | chunk: 3 | json }}', { items: [] });
      expect(JSON.parse(result)).toEqual([]);
    });

    it('keeps every item in one group when the size is not a usable number', () => {
      // A misconfigured size must never silently drop items.
      const engine = createWorkflowLiquidEngine({ strictFilters: true, strictVariables: false });
      expect(chunkOf(engine, '{{ items | chunk: 0 | json }}')).toEqual([[1, 2, 3, 4, 5]]);
      expect(chunkOf(engine, '{{ items | chunk: missing | json }}')).toEqual([[1, 2, 3, 4, 5]]);
    });

    it('coerces a numeric string size (workflow templates render numbers as strings)', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      expect(chunkOf(engine, '{{ items | chunk: "2" | json }}')).toEqual([[1, 2], [3, 4], [5]]);
    });

    it('passes non-array values through unchanged', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      const result = engine.parseAndRenderSync('{{ value | chunk: 2 }}', { value: 'abc' });
      expect(result).toBe('abc');
    });
  });

  // -----------------------------------------------------------------------
  // Availability under strictFilters (regression: filters must be registered
  // before the engine is used, regardless of the strictFilters option)
  // -----------------------------------------------------------------------
  describe('filter availability with strictFilters: true', () => {
    it('json_parse does not throw with strictFilters: true', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      expect(() =>
        engine.parseAndRenderSync('{{ v | json_parse }}', { v: '"hello"' })
      ).not.toThrow();
    });

    it('entries does not throw with strictFilters: true', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      expect(() =>
        engine.parseAndRenderSync('{{ v | entries | json }}', { v: { k: 1 } })
      ).not.toThrow();
    });

    it('chunk does not throw with strictFilters: true', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      expect(() =>
        engine.parseAndRenderSync('{{ v | chunk: 2 | json }}', { v: [1, 2, 3] })
      ).not.toThrow();
    });

    it('pick does not throw with strictFilters: true', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      expect(() =>
        engine.parseAndRenderSync('{{ v | pick: "k" | json }}', { v: { k: 1 } })
      ).not.toThrow();
    });

    it('still rejects genuinely unknown filters with strictFilters: true', () => {
      const engine = createWorkflowLiquidEngine({ strictFilters: true });
      expect(() => engine.parseAndRenderSync('{{ v | no_such_filter }}', { v: 1 })).toThrow();
    });
  });
});
