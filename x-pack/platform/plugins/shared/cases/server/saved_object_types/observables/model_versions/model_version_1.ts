/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { SavedObjectsFullModelVersion } from '@kbn/core-saved-objects-server';
import {
  MAX_ATTACHMENT_ID_LENGTH,
  MAX_ISO_DATE_LENGTH,
  MAX_OBSERVABLE_SOURCE_ATTACHMENT_IDS,
  MAX_OBSERVABLE_TYPE_KEY_LENGTH,
  MAX_OWNER_LENGTH,
  MAX_USERNAME_LENGTH,
} from '../../../../common/constants';

// The schemas declare every stored attribute, indexed or not. `create` rejects
// unknown attributes; `forwardCompatibility` drops the ones a later model
// version adds, so a node on this version can read objects a newer node wrote.

// Values and descriptions are unbounded: an observable moved or imported from
// the case field can predate the request bounds (`MAX_OBSERVABLE_VALUE_LENGTH`,
// `MAX_OBSERVABLE_DESCRIPTION_LENGTH`) and must still validate. The number of
// source ids is capped well above the alerts a case holds: a node on this
// version must still read an observable whose writer allows more sources, so
// no later writer may exceed this cap. User fields reuse the username bound.
// This model version is released, so its bounds must not change.

const buildSchema = (unknowns: 'forbid' | 'ignore') => {
  const userFieldSchema = schema.maybe(
    schema.nullable(schema.string({ maxLength: MAX_USERNAME_LENGTH }))
  );

  const userSchema = schema.object(
    {
      username: userFieldSchema,
      full_name: userFieldSchema,
      email: userFieldSchema,
      profile_uid: schema.maybe(schema.string({ maxLength: MAX_USERNAME_LENGTH })),
    },
    { unknowns }
  );

  return schema.object(
    {
      owner: schema.string({ maxLength: MAX_OWNER_LENGTH }),
      type_key: schema.string({ maxLength: MAX_OBSERVABLE_TYPE_KEY_LENGTH }),
      value: schema.string(),
      description: schema.nullable(schema.string()),
      source_attachment_ids: schema.arrayOf(
        schema.string({ maxLength: MAX_ATTACHMENT_ID_LENGTH }),
        {
          maxSize: MAX_OBSERVABLE_SOURCE_ATTACHMENT_IDS,
        }
      ),
      created_at: schema.string({ maxLength: MAX_ISO_DATE_LENGTH }),
      created_by: userSchema,
      updated_at: schema.nullable(schema.string({ maxLength: MAX_ISO_DATE_LENGTH })),
      updated_by: schema.nullable(userSchema),
    },
    { unknowns }
  );
};

/** Baseline model version of `cases-observables`. */
export const modelVersion1: SavedObjectsFullModelVersion = {
  changes: [],
  schemas: {
    forwardCompatibility: buildSchema('ignore'),
    create: buildSchema('forbid'),
  },
};
