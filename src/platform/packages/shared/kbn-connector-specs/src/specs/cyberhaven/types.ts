/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

// Cyberhaven documents no maximum for IDs or text fields; these bounds are the connector's own.
const ID_MAX_LENGTH = 256;
const CLOSE_NOTE_MAX_LENGTH = 4000;

const INCIDENT_STATUSES = ['open', 'closed'] as const;

// The close reasons that Cyberhaven accepts in an update.
const CLOSE_REASONS = [
  'valid',
  'invalid_user_exempt',
  'invalid_data_mislabled',
  'invalid_destination_not_risk',
  'invalid_other',
] as const;

// An ID is URL-encoded into the request path; '.' and '..' would still change the route.
const idField = (description: string) =>
  z
    .string()
    .trim()
    .min(1)
    .max(ID_MAX_LENGTH)
    .refine((value) => value !== '.' && value !== '..', 'An ID cannot be "." or ".."')
    .describe(description);

const incidentIdSchema = lazySchema(() =>
  idField(
    'Cyberhaven incident ID: the event.id of a Cyberhaven incident document or alert in Elasticsearch. Up to 256 characters.'
  )
);

export const GetIncidentInputSchema = lazySchema(() =>
  z.strictObject({
    incidentId: incidentIdSchema,
  })
);
export type GetIncidentInput = z.infer<typeof GetIncidentInputSchema>;

export const UpdateIncidentInputSchema = lazySchema(() =>
  z
    .strictObject({
      incidentId: incidentIdSchema,
      status: z
        .enum(INCIDENT_STATUSES)
        .optional()
        .describe(
          'New status of the incident: "open" or "closed". Give closeReason with "closed".'
        ),
      closeReason: z
        .enum(CLOSE_REASONS)
        .optional()
        .describe(
          'Close reason, given together with status "closed": "valid", "invalid_user_exempt", "invalid_data_mislabled", ' +
            '"invalid_destination_not_risk" or "invalid_other". To change the reason of a closed incident, give status "closed" again.'
        ),
      closeNote: z
        .string()
        .max(CLOSE_NOTE_MAX_LENGTH)
        .optional()
        .describe(
          'Close note, up to 4,000 characters, for example "False positive: the destination is a company bucket".'
        ),
      assignee: z
        .string()
        .trim()
        .min(1)
        .max(ID_MAX_LENGTH)
        .optional()
        .describe(
          'New assignee: the email address of a Cyberhaven user, for example "analyst@example.com", a Cyberhaven user ID, or other text. ' +
            'Cyberhaven stores the ID of the user who has the email address, and rejects a value with "@" that is not the email address of one of its users with [400]. ' +
            'Text without "@" is stored as given and is not checked against the users. Up to 256 characters.'
        ),
    })
    .refine(
      ({ status, closeReason, closeNote, assignee }) =>
        [status, closeReason, closeNote, assignee].some((value) => value !== undefined),
      { message: 'Give at least one of status, closeReason, closeNote and assignee' }
    )
    // Cyberhaven closes an incident that gets no close reason as "valid", and accepts a close reason
    // for an open incident without applying it: both must be given together.
    .refine(({ status, closeReason }) => status !== 'closed' || closeReason !== undefined, {
      message: 'Give closeReason when status is "closed"',
      path: ['closeReason'],
    })
    .refine(({ status, closeReason }) => closeReason === undefined || status === 'closed', {
      message: 'Give status "closed" when closeReason is given',
      path: ['status'],
    })
);
export type UpdateIncidentInput = z.infer<typeof UpdateIncidentInputSchema>;

export const GetUserInputSchema = lazySchema(() =>
  z.strictObject({
    userId: idField(
      'Cyberhaven user ID (28 characters), as stored in the assigned_to field of an incident assigned in the Cyberhaven console. An email address is not a user ID. Up to 256 characters.'
    ),
  })
);
export type GetUserInput = z.infer<typeof GetUserInputSchema>;
