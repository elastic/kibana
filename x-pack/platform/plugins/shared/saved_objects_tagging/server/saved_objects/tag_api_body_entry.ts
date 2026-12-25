/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiBodyEntry } from '@kbn/saved-objects-management-plugin/server';
import { i18n } from '@kbn/i18n';
import type { TagAttributes } from '../../common/types';
import { getRandomColor } from '../../common';
import { TAGS_API_PATH } from '../../common/api_constants';
import { validateTag } from '../services/tags/validate_tag';
import { tagRequestAttributesSchema, type TagRequestAttributes } from '../routes/api/schemas';

/** Creates the `tag` entry for Saved Objects Management's API body registry. */
export const createTagApiBodyEntry = (): ApiBodyEntry<TagRequestAttributes, TagAttributes> => ({
  apiPath: TAGS_API_PATH,
  getLabels: () => ({
    singular: i18n.translate('xpack.savedObjectsTagging.apiBodyEntry.singularLabel', {
      defaultMessage: 'Tag',
    }),
    plural: i18n.translate('xpack.savedObjectsTagging.apiBodyEntry.pluralLabel', {
      defaultMessage: 'Tags',
    }),
  }),
  getSchema: () => tagRequestAttributesSchema,
  reuseExistingInNewCopies: true,
  // Same as the public GET: an empty description is left out.
  toApi: ({ attributes: { name, description, color } }) => ({
    body: { name, color, ...(description ? { description } : {}) },
    warnings: [],
  }),
  // Same as the PUT route, except that name uniqueness isn't checked, as with legacy import.
  toStored: ({ name, description, color }) => {
    const attributes = { name, description: description ?? '', color: color ?? getRandomColor() };
    const { valid, errors } = validateTag(attributes);
    if (!valid) {
      throw new Error(Object.values(errors).filter(Boolean).join(' '));
    }
    return { attributes, references: [] };
  },
});
