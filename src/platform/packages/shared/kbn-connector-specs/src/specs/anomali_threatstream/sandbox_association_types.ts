/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import {
  CLASSIFICATIONS,
  FILE_CONTENT_MAX_LENGTH,
  FILE_MAX_BYTES,
  INVESTIGATION_ELEMENT_TYPES,
  SANDBOXES,
  THREAT_MODEL_ENTITY_TYPES,
  THREAT_MODEL_SEARCH_TYPES,
  idField,
  pageFields,
} from './types';

// =============================================================================
// Sandbox
// =============================================================================

const sandboxFields = () => ({
  platform: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .optional()
    .describe(
      'Sandbox platform, for example WINDOWS11X64; a comma list for Polyswarm. Leave out for VMRay.'
    ),
  sandbox: z
    .enum(SANDBOXES)
    .optional()
    .describe('Sandbox to use; left out, ThreatStream uses the organization default.'),
  classification: z
    .enum(CLASSIFICATIONS)
    .optional()
    .describe(
      'Visibility of the submission (default private). Other ThreatStream users might see a public one.'
    ),
  notes: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .optional()
    .describe('Comma list shown as tags, for example case-1234,phishing.'),
});

export const DetonateFileInputSchema = lazySchema(() =>
  z
    .object({
      fileName: z.string().trim().min(1).max(255).describe('File name, for example invoice.docm.'),
      fileContent: z
        .base64()
        .min(1)
        .max(FILE_CONTENT_MAX_LENGTH)
        .refine((value) => Buffer.byteLength(value, 'base64') <= FILE_MAX_BYTES, {
          message: 'fileContent must not exceed 32 MiB once decoded.',
        })
        .describe('File content, base64 (standard alphabet, padded), at most 32 MiB once decoded.'),
      ...sandboxFields(),
      importIndicators: z
        .boolean()
        .optional()
        .describe('Import the observables found in the run (ThreatStream default true).'),
      filePassword: z
        .string()
        .min(1)
        .max(256)
        .optional()
        .describe(
          'Password of a password-protected archive, for example infected. It is saved with the request like every other input.'
        ),
    })
    .strict()
);
export type DetonateFileInput = z.infer<typeof DetonateFileInputSchema>;

export const DetonateUrlInputSchema = lazySchema(() =>
  z
    .object({
      url: z
        .url({ protocol: /^https?$/ })
        .max(2000)
        .describe(
          'URL to detonate, for example https://example.com/login (up to 2,000 characters).'
        ),
      ...sandboxFields(),
    })
    .strict()
);
export type DetonateUrlInput = z.infer<typeof DetonateUrlInputSchema>;

export const GetDetonationReportInputSchema = lazySchema(() =>
  z
    .object({
      submissionId: idField('Sandbox submission id, for example 188.'),
      view: z
        .enum(['report', 'status'])
        .optional()
        .describe('report (default): the full report; status: the submission status only.'),
    })
    .strict()
);
export type GetDetonationReportInput = z.infer<typeof GetDetonationReportInputSchema>;

// =============================================================================
// Associations and threat models
// =============================================================================

export const AddAssociationInputSchema = lazySchema(() =>
  z
    .object({
      entityType: z
        .enum([...THREAT_MODEL_ENTITY_TYPES, 'investigation'])
        .describe('Type of the entity that gets the links.'),
      entityId: idField('Id of that entity.'),
      associatedEntityType: z
        .enum([...THREAT_MODEL_ENTITY_TYPES, 'intelligence'])
        .describe('Type of the entities to link; intelligence means observables.'),
      ids: z
        .array(idField('Id to link.'))
        .min(1)
        .max(100)
        .describe('Ids of the entities to link (1 to 100).'),
    })
    .strict()
    .refine(
      (input) =>
        input.entityType !== 'investigation' ||
        (INVESTIGATION_ELEMENT_TYPES as readonly string[]).includes(input.associatedEntityType),
      {
        message:
          'An investigation links only actor, campaign, incident, intelligence, signature, tipreport, ttp or vulnerability.',
      }
    )
);
export type AddAssociationInput = z.infer<typeof AddAssociationInputSchema>;

export const ListAssociationsInputSchema = lazySchema(() =>
  z
    .object({
      entityType: z
        .enum([
          'actor',
          'campaign',
          'incident',
          'investigation',
          'signature',
          'tipreport',
          'ttp',
          'vulnerability',
        ])
        .describe('Type of the entity.'),
      entityId: idField('Id of that entity.'),
      associatedEntityType: z
        .enum(INVESTIGATION_ELEMENT_TYPES)
        .describe('Type of the linked entities to list; intelligence means observables.'),
      ...pageFields(),
    })
    .strict()
);
export type ListAssociationsInput = z.infer<typeof ListAssociationsInputSchema>;

export const ListThreatModelsInputSchema = lazySchema(() =>
  z
    .object({
      modelType: z
        .enum(THREAT_MODEL_SEARCH_TYPES)
        .optional()
        .describe('Entity type; required to search vulnerabilities.'),
      name: z
        .string()
        .trim()
        .min(1)
        .max(255)
        .optional()
        .describe('Text the entity name contains, for example APT28.'),
      ...pageFields(),
    })
    .strict()
);
export type ListThreatModelsInput = z.infer<typeof ListThreatModelsInputSchema>;
