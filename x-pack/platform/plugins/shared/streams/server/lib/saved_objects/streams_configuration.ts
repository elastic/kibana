/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { SavedObjectsType } from '@kbn/core/server';
import type { EncryptedSavedObjectTypeRegistration } from '@kbn/encrypted-saved-objects-plugin/server';
import type { StreamsUnit } from '@kbn/streams-schema';
import { parseSealedBlob } from '../unit_config/seal_credentials';
import type { StoredUnitCredential } from '../unit_config/types';
import type { UnitApiKey } from '../unit_config/unit_api_keys';
import {
  STREAMS_CONFIGURATION_SAVED_OBJECT_TYPE,
  STREAMS_UI_METADATA_SAVED_OBJECT_TYPE,
} from '../../../common/constants';

// Partial SO schema: per-type component fields and UI metadata are validated
// by streams-schema / the distributor, not duplicated here.
const yamlCompatibleObject = schema.object({}, { unknowns: 'allow' });
const unitComponentsSchema = schema.arrayOf(yamlCompatibleObject, { maxSize: 2000 });

export const STREAMS_CONFIGURATION_ATTRIBUTES_TO_ENCRYPT = ['secrets'] as const;
export const STREAMS_CONFIGURATION_ATTRIBUTES_IN_AAD = ['unit_id', 'sealed_credentials'] as const;

export const streamsConfigurationSavedObjectAttributesV1 = schema.object({
  unit_id: schema.string({ maxLength: 256 }),
  unit: schema.object({
    sources: schema.maybe(unitComponentsSchema),
    processors: schema.maybe(unitComponentsSchema),
    destinations: schema.maybe(unitComponentsSchema),
    pipelines: schema.maybe(unitComponentsSchema),
  }),
  // Encrypted at rest as a string. Decrypted `secrets` is a name → value map.
  // Do not map it. AAD covers `sealed_credentials`, so every write must carry the full document.
  secrets: schema.string({ defaultValue: '{}' }),
  // Ciphertext is not secret, so the cache stays readable. It is in AAD, so swapping blobs breaks decryption of `secrets`.
  // 66_000 covers a 16384-char secret (at most 3 UTF-8 bytes per UTF-16 unit) after base64url and the v1 prefix.
  sealed_credentials: schema.maybe(
    schema.arrayOf(
      schema.object({
        name: schema.string({ maxLength: 256 }),
        target: schema.string({ maxLength: 32 }),
        ciphertext: schema.string({
          maxLength: 66_000,
          validate: (value) =>
            parseSealedBlob(value) ? undefined : 'must be a v1 sealed credential blob',
        }),
      }),
      { maxSize: 500 }
    )
  ),
  // Server-only registry of API keys created for this unit's components, so any user with
  // V2 manage can revoke them as the internal user. Never sent to the distributor.
  api_keys: schema.maybe(
    schema.arrayOf(
      schema.object({
        key_id: schema.string({ maxLength: 256 }),
        component_type: schema.oneOf([schema.literal('source'), schema.literal('destination')]),
        component_id: schema.string({ maxLength: 256 }),
        created_at: schema.string({ maxLength: 64 }),
      }),
      { maxSize: 10_000 }
    )
  ),
  // Set on documents that only hold `api_keys` for a unit that has not been saved.
  key_only: schema.maybe(schema.boolean()),
});

// Not searched, so it has no mapping. It is neither encrypted nor in AAD, so it can be written
// with the rest of the document without changing how `secrets` decrypts.
export const streamsConfigurationSavedObjectAttributesV2 =
  streamsConfigurationSavedObjectAttributesV1.extends({
    // When the distributor first accepted the unit. Set once, and kept by every later write.
    first_published_at: schema.maybe(schema.string({ maxLength: 64 })),
  });

// Not searched and not in AAD, same as `first_published_at`.
export const streamsConfigurationSavedObjectAttributesV3 =
  streamsConfigurationSavedObjectAttributesV2.extends({
    // Server-only: source id to the id assigned when a unit write added the source. Never sent to the distributor.
    source_creation_ids: schema.maybe(
      schema.recordOf(schema.string({ maxLength: 256 }), schema.string({ maxLength: 64 }), {
        validate: (ids) =>
          Object.keys(ids).length > 2000 ? 'must have at most 2000 entries' : undefined,
      })
    ),
  });

export const streamsConfigurationEncryptedType: EncryptedSavedObjectTypeRegistration = {
  type: STREAMS_CONFIGURATION_SAVED_OBJECT_TYPE,
  attributesToEncrypt: new Set(STREAMS_CONFIGURATION_ATTRIBUTES_TO_ENCRYPT),
  attributesToIncludeInAAD: new Set(STREAMS_CONFIGURATION_ATTRIBUTES_IN_AAD),
  // Document id is the unit id (`default` in v1).
  enforceRandomId: false,
};

export type StreamsConfigurationSavedObjectAttributes =
  StreamsUnit.ConfigurationSavedObjectAttributes & {
    /** Blobs from the last save, reused while kid, target and value are unchanged. */
    sealed_credentials?: StoredUnitCredential[];
    api_keys?: UnitApiKey[];
    key_only?: boolean;
    first_published_at?: string;
    source_creation_ids?: StreamsUnit.SourceCreationIds;
  };

export const streamsUiMetadataSavedObjectAttributesV1 = schema.object({
  metadata: yamlCompatibleObject,
});

export type StreamsUiMetadataSavedObjectAttributes = StreamsUnit.UiMetadataSavedObjectAttributes;

export const streamsConfigurationSavedObjectType: SavedObjectsType<StreamsConfigurationSavedObjectAttributes> =
  {
    name: STREAMS_CONFIGURATION_SAVED_OBJECT_TYPE,
    hidden: true,
    hiddenFromHttpApis: true,
    namespaceType: 'multiple',
    mappings: {
      dynamic: false,
      properties: {
        unit_id: { type: 'keyword' },
      },
    },
    management: {
      importableAndExportable: false,
    },
    modelVersions: {
      '1': {
        changes: [],
        schemas: {
          forwardCompatibility: streamsConfigurationSavedObjectAttributesV1.extends(
            {},
            { unknowns: 'ignore' }
          ),
          create: streamsConfigurationSavedObjectAttributesV1,
        },
      },
      '2': {
        changes: [],
        schemas: {
          forwardCompatibility: streamsConfigurationSavedObjectAttributesV2.extends(
            {},
            { unknowns: 'ignore' }
          ),
          create: streamsConfigurationSavedObjectAttributesV2,
        },
      },
      '3': {
        changes: [],
        schemas: {
          forwardCompatibility: streamsConfigurationSavedObjectAttributesV3.extends(
            {},
            { unknowns: 'ignore' }
          ),
          create: streamsConfigurationSavedObjectAttributesV3,
        },
      },
    },
  };

export const streamsUiMetadataSavedObjectType: SavedObjectsType<StreamsUiMetadataSavedObjectAttributes> =
  {
    name: STREAMS_UI_METADATA_SAVED_OBJECT_TYPE,
    hidden: true,
    hiddenFromHttpApis: true,
    namespaceType: 'multiple',
    mappings: {
      dynamic: false,
      properties: {},
    },
    management: {
      importableAndExportable: false,
    },
    modelVersions: {
      '1': {
        changes: [],
        schemas: {
          forwardCompatibility: streamsUiMetadataSavedObjectAttributesV1.extends(
            {},
            { unknowns: 'ignore' }
          ),
          create: streamsUiMetadataSavedObjectAttributesV1,
        },
      },
    },
  };
