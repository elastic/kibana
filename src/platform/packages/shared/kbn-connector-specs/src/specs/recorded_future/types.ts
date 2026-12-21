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
  ANALYST_NOTE_SERIALIZATIONS,
  DETECTION_RULE_TYPES,
  IDENTITY_DOMAIN_TYPES,
  INDICATOR_TYPES,
  LIST_CONTEXT_MAX_CHARS,
  LIST_ENTITY_TYPES,
  LIST_TYPES,
} from './constants';

export const DateTimeSchema = lazySchema(() => z.iso.datetime({ offset: true }).max(40));

/** An id that goes into a URL path: trimmed, never blank and never a dot segment. */
export const pathIdInput = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => value !== '.' && value !== '..', { message: 'Must not be . or ..' });

/** The cursor input of the actions that page with the vendor's next_offset. */
export const nextOffsetInput = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .optional()
    .describe('The next_offset value of the previous page. Omit it for the first page.');

// ---- Indicators -----------------------------------------------------------------------------

export const EnrichIndicatorInputSchema = lazySchema(() =>
  z.object({
    type: z
      .enum(INDICATOR_TYPES)
      .describe(
        'Indicator type: ip, domain, url, hash (MD5, SHA-1 or SHA-256) or vulnerability (a CVE id).'
      ),
    id: pathIdInput(2048).describe(
      'Indicator value, for example 8.8.8.8, example.com, https://example.com/path, a file hash or CVE-2021-44228. Sent as is; the connector URL-encodes it.'
    ),
    fields: z
      .array(z.string().trim().min(1).max(64))
      .max(30)
      .optional()
      .describe(
        'Intelligence Card fields to return, for example ["entity", "risk", "intelCard", "sightings", "metrics", "timestamps"]. Defaults to entity, risk and intelCard.'
      ),
    metadata: z
      .boolean()
      .optional()
      .describe(
        'When true, the response also carries the metadata block that describes each field.'
      ),
  })
);
export type EnrichIndicatorInput = z.infer<typeof EnrichIndicatorInputSchema>;

// ---- Lists ----------------------------------------------------------------------------------

const ListIdSchema = lazySchema(() =>
  pathIdInput(64).describe('List id, for example report:P6LnLw. Find it with searchLists.')
);

const listEntityFields = () => ({
  listId: ListIdSchema,
  entityId: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .optional()
    .describe(
      'Recorded Future entity id, for example ip:8.8.8.8 or idn:example.com. Use this or entityType plus entityName.'
    ),
  entityType: z
    .enum(LIST_ENTITY_TYPES)
    .optional()
    .describe(
      'Entity type, with entityName: IpAddress, InternetDomainName, Hash or CyberVulnerability.'
    ),
  entityName: z
    .string()
    .trim()
    .min(1)
    .max(2048)
    .optional()
    .describe('Entity name, with entityType, for example 192.0.2.10 or example.com.'),
});

interface EntityForm {
  entityId?: string;
  entityType?: string;
  entityName?: string;
}

const hasOneEntityForm = ({ entityId, entityType, entityName }: EntityForm): boolean =>
  entityId !== undefined
    ? entityType === undefined && entityName === undefined
    : entityType !== undefined && entityName !== undefined;

const ENTITY_FORM_MESSAGE = 'Give either entityId, or entityType together with entityName';

export const AddEntityToListInputSchema = lazySchema(() =>
  z
    .object({
      ...listEntityFields(),
      context: z
        .record(z.string().min(1).max(256), z.unknown())
        .optional()
        .describe(
          'Free JSON context stored with the entity, for example {"annotation": "Blocked by SOC, case 1234"}. The annotation key is shown in the portal. Replaces any context the entity already has.'
        ),
    })
    .refine(hasOneEntityForm, { message: ENTITY_FORM_MESSAGE })
    .refine(
      ({ context }) =>
        context === undefined || JSON.stringify(context).length <= LIST_CONTEXT_MAX_CHARS,
      {
        message: 'addEntityToList context is too large: at most 10,000 characters as JSON',
        path: ['context'],
      }
    )
);
export type AddEntityToListInput = z.infer<typeof AddEntityToListInputSchema>;

export const RemoveEntityFromListInputSchema = lazySchema(() =>
  z.object(listEntityFields()).refine(hasOneEntityForm, { message: ENTITY_FORM_MESSAGE })
);
export type RemoveEntityFromListInput = z.infer<typeof RemoveEntityFromListInputSchema>;

export const SearchListsInputSchema = lazySchema(() =>
  z.object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .optional()
      .describe('Text in the list name, for example "block".'),
    type: z
      .enum(LIST_TYPES)
      .optional()
      .describe('List type, for example entity, ip, domain, hash or vulnerability.'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .describe('Maximum lists to return, 1 to 100. Defaults to 25.'),
  })
);
export type SearchListsInput = z.infer<typeof SearchListsInputSchema>;

export const GetListEntitiesInputSchema = lazySchema(() =>
  z.object({
    listId: ListIdSchema,
  })
);
export type GetListEntitiesInput = z.infer<typeof GetListEntitiesInputSchema>;

// ---- Detection rules ------------------------------------------------------------------------

const DetectionRuleRangeSchema = lazySchema(() =>
  z
    .object({
      after: DateTimeSchema.optional().describe(
        'Lower bound, ISO 8601 with offset, for example 2026-01-01T00:00:00Z.'
      ),
      before: DateTimeSchema.optional().describe(
        'Upper bound, ISO 8601 with offset, for example 2026-01-31T23:59:59Z.'
      ),
    })
    .optional()
);

export const SearchDetectionRulesInputSchema = lazySchema(() =>
  z.object({
    types: z
      .array(z.enum(DETECTION_RULE_TYPES))
      .min(1)
      .max(DETECTION_RULE_TYPES.length)
      .optional()
      .describe('Rule types to include, any of: sigma, yara, snort.'),
    entities: z
      .array(z.string().trim().min(1).max(500))
      .min(1)
      .max(50)
      .optional()
      .describe(
        'Recorded Future entity ids every returned rule must refer to, for example ["mitre:T1059"].'
      ),
    title: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .optional()
      .describe('Text in the rule title, for example "Cobalt Strike".'),
    doc_id: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .optional()
      .describe('Insikt Group note id the rules belong to, for example doc:a1b2c3.'),
    created: DetectionRuleRangeSchema.describe(
      'Only rules created in this range: {after, before}.'
    ),
    updated: DetectionRuleRangeSchema.describe(
      'Only rules updated in this range: {after, before}.'
    ),
    limit: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .describe('Rule sets per page. Defaults to 10; rule content is large, so keep it small.'),
    offset: nextOffsetInput(500),
  })
);
export type SearchDetectionRulesInput = z.infer<typeof SearchDetectionRulesInputSchema>;

// ---- Identity Intelligence ------------------------------------------------------------------

export const SearchIdentityCredentialsInputSchema = lazySchema(() =>
  z
    .object({
      domains: z
        .array(z.string().trim().min(1).max(100))
        .min(1)
        .max(100)
        .optional()
        .describe(
          'Domains approved for your organization, up to 100, for example ["example.com"]. Returns the compromised identities of these domains. Use this or identity.'
        ),
      domain_types: z
        .array(z.enum(IDENTITY_DOMAIN_TYPES))
        .min(1)
        .max(IDENTITY_DOMAIN_TYPES.length)
        .optional()
        .describe(
          'With domains only: match the domains as Email domains, Authorization domains (the login page), or both. Defaults to Email.'
        ),
      identity: z
        .string()
        .trim()
        .min(1)
        .max(100)
        .optional()
        .describe(
          'An email address (jane@example.com), or a username with identityDomain. Returns the credential exposures of this identity. Use this or domains.'
        ),
      identityDomain: z
        .string()
        .trim()
        .min(1)
        .max(100)
        .optional()
        .describe('With a username in identity: the domain the username belongs to.'),
      organization_id: z
        .string()
        .max(20)
        .regex(/^uhash:[a-zA-Z0-9]+$/)
        .optional()
        .describe(
          'Organization id, for example uhash:3yVnTCSQWU. Only needed when the account belongs to several organizations.'
        ),
      latest_downloaded_gte: z.iso
        .datetime({ offset: true })
        .max(29)
        .optional()
        .describe(
          'Only exposures last downloaded at or after this time, for example 2026-01-01T00:00:00Z.'
        ),
      first_downloaded_gte: z.iso
        .datetime({ offset: true })
        .max(29)
        .optional()
        .describe(
          'Only exposures first downloaded at or after this time, for example 2026-01-01T00:00:00Z.'
        ),
      limit: z
        .number()
        .int()
        .min(0)
        .max(1000)
        .optional()
        .describe('Identities per page, 0 to 1000.'),
      offset: nextOffsetInput(100),
    })
    .refine(({ domains, identity }) => (domains === undefined) !== (identity === undefined), {
      message: 'Give exactly one of domains or identity',
    })
    .refine(({ domains, domain_types: domainTypes }) => !domainTypes || domains !== undefined, {
      message: 'domain_types can only be used with domains',
      path: ['domain_types'],
    })
    .refine(
      ({ identity, identityDomain }) =>
        identity === undefined
          ? identityDomain === undefined
          : identity.includes('@') || identityDomain !== undefined,
      {
        message: 'identityDomain is required for a username and can only be used with identity',
        path: ['identityDomain'],
      }
    )
);
export type SearchIdentityCredentialsInput = z.infer<typeof SearchIdentityCredentialsInputSchema>;

// ---- Analyst notes --------------------------------------------------------------------------

export const FetchAnalystNotesInputSchema = lazySchema(() =>
  z.object({
    entity: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .optional()
      .describe('Entity id the notes refer to, for example idn:example.com or ip:192.0.2.10.'),
    topic: z.string().trim().min(1).max(64).optional().describe('Topic id, for example h4G-3N.'),
    title: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .optional()
      .describe('Text in the note title, for example "ransomware".'),
    published: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .optional()
      .describe('Only notes published after this date: absolute (2026-01-01) or relative (-3d).'),
    serialization: z
      .enum(ANALYST_NOTE_SERIALIZATIONS)
      .optional()
      .describe(
        'Detail of the entities each note refers to: id (ids only), min (ids and names) or full (also types and descriptions, the default). Every level returns the note text.'
      ),
    enterprise_only: z
      .boolean()
      .optional()
      .describe('When true, only notes written by your enterprise (no Insikt Group notes).'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(25)
      .optional()
      .describe(
        'Notes per page, 1 to 25 (default 10). Recorded Future allows up to 1000, but every note includes its text and a larger page can exceed the 1 MB Kibana response limit. For more notes, pass next_offset as from.'
      ),
    from: nextOffsetInput(500),
  })
);
export type FetchAnalystNotesInput = z.infer<typeof FetchAnalystNotesInputSchema>;
