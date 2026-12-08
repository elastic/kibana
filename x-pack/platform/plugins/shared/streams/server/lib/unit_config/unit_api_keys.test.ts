/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { UnitApiKey } from './unit_api_keys';
import {
  getEncodedApiKeyId,
  getSecretApiKeyIds,
  invalidateUnitApiKeys,
  isApiKeyNoLongerInUse,
  PENDING_API_KEY_GRACE_PERIOD_MS,
  REPLACED_API_KEY_RETIREMENT_PERIOD_MS,
} from './unit_api_keys';

const apiKey = (
  componentType: UnitApiKey['component_type'],
  componentId: string,
  keyId = `${componentType}-${componentId}`
): UnitApiKey => ({
  key_id: keyId,
  component_type: componentType,
  component_id: componentId,
  created_at: '2026-11-03T00:00:00.000Z',
});

describe('getEncodedApiKeyId', () => {
  it('returns the id of an encoded key', () => {
    expect(
      getEncodedApiKeyId(
        Buffer.from('VuaCfGcBCdbkQm-e5aOx:ui2lp2axTNmsyakw9tvNnw').toString('base64')
      )
    ).toBe('VuaCfGcBCdbkQm-e5aOx');
  });

  it.each([
    ['no separator', Buffer.from('no-separator').toString('base64')],
    ['an empty id', Buffer.from(':secret').toString('base64')],
    ['an empty string', ''],
  ])('returns no id for %s', (_, encoded) => {
    expect(getEncodedApiKeyId(encoded)).toBeUndefined();
  });
});

describe('getSecretApiKeyIds', () => {
  it('returns the ids of the encoded keys and skips other secrets', () => {
    expect(
      getSecretApiKeyIds({
        local: Buffer.from('key-1:secret').toString('base64'),
        password: 'hunter2',
      })
    ).toEqual(new Set(['key-1']));
  });
});

describe('isApiKeyNoLongerInUse', () => {
  const keyCreatedAt = Date.parse('2026-11-03T00:00:00.000Z');
  const young = keyCreatedAt + PENDING_API_KEY_GRACE_PERIOD_MS - 1;
  const old = keyCreatedAt + PENDING_API_KEY_GRACE_PERIOD_MS;
  const select = ({
    keyIdsInUse = [],
    previousKeyIds = [],
    registry = [],
    now = young,
  }: {
    keyIdsInUse?: string[];
    previousKeyIds?: string[];
    registry?: UnitApiKey[];
    now?: number;
  }) => {
    const isUnused = isApiKeyNoLongerInUse(
      { sources: [{ id: 'kept' }] },
      {
        previousUnit: { sources: [{ id: 'kept' }, { id: 'gone' }] },
        keyIdsInUse: new Set(keyIdsInUse),
        previousKeyIds: new Set(previousKeyIds),
        now,
      }
    );
    return (key: UnitApiKey) => isUnused(key, [...registry, key]);
  };

  describe('a key a secret of the saved unit holds', () => {
    it('is kept when it is registered for a removed component', () => {
      const isUnused = select({ keyIdsInUse: ['in-use'], previousKeyIds: ['in-use'], now: old });
      expect(isUnused(apiKey('destination', 'removed', 'in-use'))).toBe(false);
      expect(isUnused(apiKey('source', 'gone', 'in-use'))).toBe(false);
    });

    it('is kept when it is registered for another destination', () => {
      const isUnused = select({ keyIdsInUse: ['in-use'], previousKeyIds: ['in-use'], now: old });
      expect(isUnused(apiKey('destination', 'other-dest', 'in-use'))).toBe(false);
    });
  });

  describe('a destination key no secret of the saved unit holds', () => {
    it('is selected at once when the previous secrets held it', () => {
      expect(
        select({ previousKeyIds: ['replaced'] })(apiKey('destination', 'dest', 'replaced'))
      ).toBe(true);
    });

    describe('that the previous secrets did not hold', () => {
      const hourOld = keyCreatedAt + REPLACED_API_KEY_RETIREMENT_PERIOD_MS;

      it('is kept for the retirement period, past the source grace period', () => {
        expect(select({})(apiKey('destination', 'dest', 'pending'))).toBe(false);
        expect(select({ now: old })(apiKey('destination', 'dest', 'pending'))).toBe(false);
        expect(select({ now: hourOld - 1 })(apiKey('destination', 'dest', 'pending'))).toBe(false);
      });

      it('is selected once it is older than the retirement period', () => {
        expect(select({ now: hourOld })(apiKey('destination', 'dest', 'pending'))).toBe(true);
      });

      describe('next to a key the previous secrets held for the same destination', () => {
        const heldAt = (createdAt: string, componentId = 'dest'): UnitApiKey => ({
          ...apiKey('destination', componentId, 'held'),
          created_at: createdAt,
        });
        const selectNextTo = (held: UnitApiKey) =>
          select({ previousKeyIds: ['held'], registry: [held] })(
            apiKey('destination', 'dest', 'pending')
          );

        it('is selected while young when it is older than the held key', () => {
          expect(selectNextTo(heldAt('2026-11-03T00:00:01.000Z'))).toBe(true);
        });

        it('is selected while young when it is as old as the held key', () => {
          expect(selectNextTo(heldAt('2026-11-03T00:00:00.000Z'))).toBe(true);
        });

        it('is kept when it is newer than the held key', () => {
          expect(selectNextTo(heldAt('2026-11-02T23:59:59.000Z'))).toBe(false);
        });

        it('is kept when the held key has an unparseable created_at', () => {
          expect(selectNextTo(heldAt('not a date'))).toBe(false);
        });

        it('is not selected because of a key of another destination', () => {
          expect(selectNextTo(heldAt('2026-11-03T00:00:01.000Z', 'other-dest'))).toBe(false);
        });
      });
    });

    describe('with a replacement in use for the same destination', () => {
      const replacementAt = (createdAt: number, componentId = 'dest'): UnitApiKey => ({
        ...apiKey('destination', componentId, 'replacement'),
        created_at: new Date(createdAt).toISOString(),
      });
      const replacedAt = (now: number, replacement: UnitApiKey) =>
        select({
          keyIdsInUse: ['replacement'],
          previousKeyIds: ['replaced'],
          registry: [replacement],
          now,
        })(apiKey('destination', 'dest', 'replaced'));
      const later = keyCreatedAt + REPLACED_API_KEY_RETIREMENT_PERIOD_MS;

      it('is kept while the replacement is younger than the retirement period, also when the previous secrets held it', () => {
        expect(replacedAt(later - 1, replacementAt(keyCreatedAt))).toBe(false);
      });

      it('is selected once the replacement is older than the retirement period', () => {
        expect(replacedAt(later, replacementAt(keyCreatedAt))).toBe(true);
      });

      it('is selected when the replacement has an unparseable created_at', () => {
        expect(
          replacedAt(young, { ...replacementAt(keyCreatedAt), created_at: 'not a date' })
        ).toBe(true);
      });

      it('is not protected by a key in use of another destination', () => {
        expect(replacedAt(young, replacementAt(keyCreatedAt, 'other-dest'))).toBe(true);
      });
    });

    it('is selected at once for a destination that changed to remote', () => {
      // The remote destination uses a key sent in the request, the previous secrets held the old one.
      const isUnused = select({ keyIdsInUse: ['entered-key'], previousKeyIds: ['old-local-key'] });
      expect(isUnused(apiKey('destination', 'now-remote', 'old-local-key'))).toBe(true);
    });
  });

  describe('a source key', () => {
    it('is kept while its source is on the unit', () => {
      expect(select({ now: old })(apiKey('source', 'kept'))).toBe(false);
    });

    it('is selected at once when its source was on the previous unit', () => {
      expect(select({})(apiKey('source', 'gone'))).toBe(true);
    });

    it('waits out the grace period when its source was never saved', () => {
      expect(select({})(apiKey('source', 'pending'))).toBe(false);
      expect(select({ now: old })(apiKey('source', 'pending'))).toBe(true);
    });
  });
});

describe('invalidateUnitApiKeys', () => {
  const logger = loggerMock.create();

  it('does not call Elasticsearch without ids', async () => {
    const invalidate = jest.fn();

    await expect(invalidateUnitApiKeys({ ids: [], invalidate, logger })).resolves.toEqual({
      revokedIds: [],
      apiKeysMayRemain: false,
    });
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('treats every id as revoked when invalidation reports no errors', async () => {
    const invalidate = jest.fn().mockResolvedValue({
      invalidated_api_keys: ['a'],
      previously_invalidated_api_keys: [],
      error_count: 0,
    });

    await expect(invalidateUnitApiKeys({ ids: ['a', 'b'], invalidate, logger })).resolves.toEqual({
      revokedIds: ['a', 'b'],
      apiKeysMayRemain: false,
    });
  });

  it('treats every id as revoked when security is disabled', async () => {
    const invalidate = jest.fn().mockResolvedValue(null);

    await expect(invalidateUnitApiKeys({ ids: ['a'], invalidate, logger })).resolves.toEqual({
      revokedIds: ['a'],
      apiKeysMayRemain: false,
    });
  });

  it('reports only confirmed ids when some invalidations fail', async () => {
    const invalidate = jest.fn().mockResolvedValue({
      invalidated_api_keys: ['a'],
      previously_invalidated_api_keys: ['b'],
      error_count: 1,
    });

    await expect(
      invalidateUnitApiKeys({ ids: ['a', 'b', 'c'], invalidate, logger })
    ).resolves.toEqual({ revokedIds: ['a', 'b'], apiKeysMayRemain: true });
  });

  it('reports that keys may remain when the request fails', async () => {
    const invalidate = jest.fn().mockRejectedValue(new Error('boom'));

    await expect(invalidateUnitApiKeys({ ids: ['a'], invalidate, logger })).resolves.toEqual({
      revokedIds: [],
      apiKeysMayRemain: true,
    });
  });
});
