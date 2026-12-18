/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { accountId, id, page, zoneId } from './types';

const DNS_TYPES = ['A', 'AAAA', 'CNAME', 'TXT', 'MX', 'NS', 'SRV', 'CAA', 'PTR'] as const;

const dnsFields = () => ({
  name: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .describe('Complete record name including the zone, for example login.example.com.'),
  content: z
    .string()
    .max(2048)
    .optional()
    .describe(
      'Record content, for example an IPv4 address or a CNAME target. At most 2048 characters (connector limit).'
    ),
  // Cloudflare declares ttl as anyOf { enum [1] } | { minimum 30 }: 1 means automatic,
  // any other value must be at least 30 seconds. A union states that in the schema itself,
  // so the generated tool schema and the vendor contract check both see the real bound.
  ttl: z
    .union([z.literal(1), z.number().int().min(30).max(86400)])
    .optional()
    .describe('TTL in seconds: 1 is automatic, otherwise 30 to 86400.'),
  proxied: z.boolean().optional().describe('Route traffic through Cloudflare (A, AAAA, CNAME).'),
  comment: z
    .string()
    .max(1024)
    .optional()
    .describe('Note on the record. At most 1024 characters (connector limit).'),
  priority: z.number().int().min(0).max(65535).optional().describe('Priority, required for MX.'),
  tags: z
    .array(z.string().max(256))
    .max(100)
    .optional()
    .describe('Tags of the form name:value, at most 100 (connector limit).'),
  data: z
    .record(
      z.string().max(64),
      z.union([z.string().max(2048), z.number().min(0).max(65535), z.boolean()])
    )
    .optional()
    .describe('Structured data for SRV and CAA records, sent unchanged instead of content.'),
});

// ---------------------------------------------------------------------------
// Firewall events, cache, zones, DNS, security level
// ---------------------------------------------------------------------------

export const GetFirewallEventsInputSchema = lazySchema(() =>
  z
    .object({
      zoneId: zoneId(),
      datetimeStart: z.iso
        .datetime({ offset: true })
        .max(40)
        .describe('Start of the range, for example 2026-12-01T10:00:00Z.'),
      datetimeEnd: z.iso
        .datetime({ offset: true })
        .max(40)
        .describe('End of the range. The widest and oldest range allowed depend on the plan.'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(100)
        .default(100)
        .describe(
          'Maximum events to return, 1 to 100, default 100 (connector limit, keeps the answer small).'
        ),
      action: z
        .string()
        .trim()
        .min(1)
        .max(64)
        .optional()
        .describe('Only events with this action, for example block.'),
      clientIp: z
        .union([z.ipv4().max(15), z.ipv6().max(45)])
        .optional()
        .describe('Only events from this client IP.'),
    })
    .strict()
    .refine((v) => Date.parse(v.datetimeStart) <= Date.parse(v.datetimeEnd), {
      message: 'getFirewallEvents: datetimeStart must not be after datetimeEnd',
      path: ['datetimeStart'],
    })
);
export type GetFirewallEventsInput = z.infer<typeof GetFirewallEventsInputSchema>;

const purgeList = (what: string, item: z.ZodType<string>, max: number) =>
  z.array(item).min(1).max(max).optional().describe(what);

export const PurgeCacheInputSchema = lazySchema(() =>
  z
    .object({
      zoneId: zoneId(),
      files: purgeList(
        'Full URLs to purge; 100 per call (500 on Enterprise).',
        z.url().max(2048),
        500
      ),
      tags: purgeList('Cache-Tag values to purge, up to 100.', z.string().min(1).max(1024), 100),
      hosts: purgeList('Host names to purge, up to 100.', z.string().min(1).max(253), 100),
      prefixes: purgeList(
        'Host plus path prefixes without scheme, up to 100.',
        z.string().min(1).max(2048),
        100
      ),
      purgeEverything: z
        .boolean()
        .optional()
        .describe('true purges everything cached for the zone.'),
    })
    .strict()
    .refine(
      (v) =>
        [
          v.files,
          v.tags,
          v.hosts,
          v.prefixes,
          v.purgeEverything === true ? true : undefined,
        ].filter((f) => f !== undefined).length === 1 && v.purgeEverything !== false,
      {
        message:
          'purgeCache: give exactly one of files, tags, hosts, prefixes or purgeEverything true',
      }
    )
);
export type PurgeCacheInput = z.infer<typeof PurgeCacheInputSchema>;

export const ListZonesInputSchema = lazySchema(() =>
  z
    .object({
      name: z
        .string()
        .trim()
        .min(1)
        .max(253)
        .optional()
        .describe('Exact domain name, for example example.com.'),
      accountId: accountId(),
      page: page(),
      perPage: z.number().int().min(5).max(50).optional().describe('Zones per page, 5 to 50.'),
    })
    .strict()
);
export type ListZonesInput = z.infer<typeof ListZonesInputSchema>;

const dataTypes = new Set(['SRV', 'CAA']);

export const CreateDnsRecordInputSchema = lazySchema(() =>
  z
    .object({
      zoneId: zoneId(),
      type: z.enum(DNS_TYPES).describe('Record type.'),
      ...dnsFields(),
    })
    .strict()
    .refine((v) => (dataTypes.has(v.type) ? v.data !== undefined : v.content !== undefined), {
      message: 'createDnsRecord: SRV and CAA records need data, other types need content',
    })
    .refine((v) => v.type !== 'MX' || v.priority !== undefined, {
      message: 'createDnsRecord: priority is required for MX records',
      path: ['priority'],
    })
);
export type CreateDnsRecordInput = z.infer<typeof CreateDnsRecordInputSchema>;

const recordId = () => id('recordId').describe('DNS record id, from listDnsRecords.');

export const UpdateDnsRecordInputSchema = lazySchema(() => {
  const fields = dnsFields();
  return z
    .object({
      zoneId: zoneId(),
      recordId: recordId(),
      type: z.enum(DNS_TYPES).optional().describe('Record type.'),
      ...fields,
      name: fields.name.optional(),
    })
    .strict()
    .refine(
      (v) =>
        Object.entries(v).some(
          ([k, val]) => k !== 'zoneId' && k !== 'recordId' && val !== undefined
        ),
      { message: 'updateDnsRecord: give at least one field to change' }
    );
});
export type UpdateDnsRecordInput = z.infer<typeof UpdateDnsRecordInputSchema>;

export const DeleteDnsRecordInputSchema = lazySchema(() =>
  z.object({ zoneId: zoneId(), recordId: recordId() }).strict()
);
export type DeleteDnsRecordInput = z.infer<typeof DeleteDnsRecordInputSchema>;

export const ListDnsRecordsInputSchema = lazySchema(() =>
  z
    .object({
      zoneId: zoneId(),
      name: z
        .string()
        .trim()
        .min(1)
        .max(255)
        .optional()
        .describe('Only records with exactly this complete name.'),
      type: z
        .enum([
          'A',
          'AAAA',
          'CAA',
          'CERT',
          'CNAME',
          'DNSKEY',
          'DS',
          'HTTPS',
          'LOC',
          'MX',
          'NAPTR',
          'NS',
          'OPENPGPKEY',
          'PTR',
          'SMIMEA',
          'SRV',
          'SSHFP',
          'SVCB',
          'TLSA',
          'TXT',
          'URI',
        ])
        .optional()
        .describe('Only records of this type.'),
      page: page(),
      perPage: z
        .number()
        .int()
        .min(1)
        .max(100)
        .optional()
        .describe('Records per page, 1 to 100, default 100 (connector limit).'),
    })
    .strict()
);
export type ListDnsRecordsInput = z.infer<typeof ListDnsRecordsInputSchema>;

export const SECURITY_LEVELS = [
  'off',
  'essentially_off',
  'low',
  'medium',
  'high',
  'under_attack',
] as const;

export const SetZoneSecurityLevelInputSchema = lazySchema(() =>
  z
    .object({
      zoneId: zoneId(),
      level: z
        .enum(SECURITY_LEVELS)
        .describe('New level. under_attack challenges every visitor; off lowers protection.'),
    })
    .strict()
);
export type SetZoneSecurityLevelInput = z.infer<typeof SetZoneSecurityLevelInputSchema>;

export const GetZoneSecurityLevelInputSchema = lazySchema(() =>
  z.object({ zoneId: zoneId() }).strict()
);
export type GetZoneSecurityLevelInput = z.infer<typeof GetZoneSecurityLevelInputSchema>;
