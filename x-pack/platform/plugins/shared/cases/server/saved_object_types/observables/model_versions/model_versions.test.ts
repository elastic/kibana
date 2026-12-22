/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ObjectType } from '@kbn/config-schema';
import {
  MAX_ATTACHMENT_ID_LENGTH,
  MAX_OBSERVABLE_DESCRIPTION_LENGTH,
  MAX_OBSERVABLE_SOURCE_ATTACHMENT_IDS,
  MAX_OBSERVABLE_VALUE_LENGTH,
} from '../../../../common/constants';
import type { ObservablePersistedAttributes } from '../../../common/types/observable';
import { modelVersion1 } from './model_version_1';
import { modelVersion2 } from './model_version_2';

const buildSourceAttachmentIds = (length: number): string[] =>
  Array.from({ length }, (_, index) => `alert-${index}`);

const observable: ObservablePersistedAttributes = {
  owner: 'securitySolution',
  type_key: 'observable-type-ipv4',
  value: '10.0.0.8',
  description: null,
  source_attachment_ids: [],
  created_at: '2026-11-06T09:30:00.000Z',
  created_by: { username: 'analyst', full_name: null, email: null, profile_uid: 'uid-1' },
  updated_at: null,
  updated_by: null,
};

describe('cases-observables model versions', () => {
  describe('version 1', () => {
    const create = modelVersion1.schemas?.create as ObjectType;
    const forwardCompatibility = modelVersion1.schemas?.forwardCompatibility as ObjectType;

    it('is the model-version baseline (no mapping changes)', () => {
      expect(modelVersion1.changes).toEqual([]);
    });

    describe('create', () => {
      it('accepts an observable with every attribute', () => {
        expect(() =>
          create.validate({
            ...observable,
            description: 'Auto extracted observable',
            source_attachment_ids: ['alert-1', 'event-1'],
            updated_at: '2026-11-07T09:30:00.000Z',
            updated_by: { username: 'lead', full_name: 'Lead', email: 'lead@example.com' },
          })
        ).not.toThrow();
      });

      it('accepts a value and a description longer than the request bounds', () => {
        expect(() =>
          create.validate({
            ...observable,
            value: 'a'.repeat(MAX_OBSERVABLE_VALUE_LENGTH + 1),
            description: 'a'.repeat(MAX_OBSERVABLE_DESCRIPTION_LENGTH + 1),
          })
        ).not.toThrow();
      });

      it('accepts as many source ids as the cap', () => {
        expect(() =>
          create.validate({
            ...observable,
            source_attachment_ids: buildSourceAttachmentIds(MAX_OBSERVABLE_SOURCE_ATTACHMENT_IDS),
          })
        ).not.toThrow();
      });

      it('rejects more source ids than the cap', () => {
        expect(() =>
          create.validate({
            ...observable,
            source_attachment_ids: buildSourceAttachmentIds(
              MAX_OBSERVABLE_SOURCE_ATTACHMENT_IDS + 1
            ),
          })
        ).toThrow(/\[source_attachment_ids\]/);
      });

      it('rejects a source id longer than an attachment id', () => {
        expect(() =>
          create.validate({
            ...observable,
            source_attachment_ids: ['a'.repeat(MAX_ATTACHMENT_ID_LENGTH + 1)],
          })
        ).toThrow(/\[source_attachment_ids\.0\]/);
      });

      it('rejects an observable without a type key', () => {
        const { type_key: _typeKey, ...withoutTypeKey } = observable;

        expect(() => create.validate(withoutTypeKey)).toThrow(/\[type_key\]/);
      });

      it.each([
        ['attribute', { metadata: { triage: 'confirmed' } }, /\[metadata\]/],
        [
          'user attribute',
          { created_by: { username: 'analyst', avatar: 'a.png' } },
          /\[created_by\.avatar\]/,
        ],
      ])('rejects an unknown %s', (_kind, unknown, error) => {
        expect(() => create.validate({ ...observable, ...unknown })).toThrow(error);
      });
    });

    describe('forwardCompatibility', () => {
      it('drops attributes a later model version adds', () => {
        expect(
          forwardCompatibility.validate({
            ...observable,
            metadata: { triage: 'confirmed' },
            created_by: { ...observable.created_by, avatar: 'a.png' },
          })
        ).toEqual(observable);
      });
    });
  });

  describe('version 2', () => {
    it('adds a wildcard sub-field to the value and nothing else', () => {
      expect(modelVersion2.changes).toEqual([
        {
          type: 'mappings_addition',
          addedMappings: {
            value: {
              type: 'keyword',
              ignore_above: 1024,
              fields: { wildcard: { type: 'wildcard', ignore_above: 1024 } },
            },
          },
        },
      ]);
    });

    it('keeps the attribute schemas of version 1', () => {
      expect(modelVersion2.schemas).toBe(modelVersion1.schemas);
    });
  });
});
