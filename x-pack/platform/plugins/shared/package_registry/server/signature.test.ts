/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFile } from 'fs/promises';
import { join } from 'path';
import { REPO_ROOT } from '@kbn/repo-info';
import { verifyDetachedSignature } from './signature';

// Real EPR packages and signatures, kept by Fleet for its own check with the Elastic key.
const FLEET_FIXTURES = join(
  REPO_ROOT,
  'x-pack/platform/plugins/shared/fleet/server/services/epm/packages/__fixtures__/package_verification'
);
const ELASTIC_KEY_ID = 'd27d666cd88e42b4';

describe('verifyDetachedSignature with the committed Elastic key', () => {
  // The Elastic key was reformatted from SHA1 to SHA256 in September 2023. fleet_server 1.3.0
  // was signed before that, 1.6.1 after.
  it.each([['1.3.0'], ['1.6.1']])(
    'verifies the genuine fleet_server %s package',
    async (version) => {
      const [content, armoredSignature, armoredPublicKey] = await Promise.all([
        readFile(join(FLEET_FIXTURES, `fleet_server-${version}.zip`)),
        readFile(join(FLEET_FIXTURES, `fleet_server-${version}.zip.sig`), 'utf8'),
        readFile(join(__dirname, 'keys/gpg_key_elasticsearch'), 'utf8'),
      ]);

      await expect(
        verifyDetachedSignature({ content, armoredSignature, armoredPublicKey })
      ).resolves.toEqual({ verified: true, keyId: ELASTIC_KEY_ID });
    }
  );
});
