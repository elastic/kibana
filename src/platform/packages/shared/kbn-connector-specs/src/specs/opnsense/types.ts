/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';

// The limit of OPNsense.
const MAX_ALIAS_LENGTH = 31;
// These limits are ours.
const MAX_ADDRESS_SEARCH_LENGTH = 45;
const MAX_RULE_SEARCH_LENGTH = 255;
const MAX_STATE_ID_LENGTH = 64;
const MAX_LIMIT = 500;
const MAX_ADDRESS_LIMIT = 1000;
const MAX_RULE_LIMIT = 100;
const MAX_PAGE = 10_000;
export const DEFAULT_LIMIT = 50;
export const DEFAULT_ADDRESS_LIMIT = 100;
export const DEFAULT_RULE_LIMIT = 20;

export const OpnsenseConfigSchema = lazySchema(() =>
  z
    .object({
      url: z
        .url({
          protocol: /^https$/,
          error: i18n.translate('connectorSpecs.opnsense.config.url.httpsErrorMessage', {
            defaultMessage: 'Use an https:// URL.',
          }),
        })
        .max(2048)
        .describe('OPNsense web interface address')
        .meta({
          widget: 'text',
          placeholder: 'https://opnsense.example.com',
          validate: { allowedHosts: true },
          label: i18n.translate('connectorSpecs.opnsense.config.url.label', {
            defaultMessage: 'Firewall URL',
          }),
          helpText: i18n.translate('connectorSpecs.opnsense.config.url.helpText', {
            defaultMessage:
              'The https address of the OPNsense web interface, for example https://opnsense.example.com or https://opnsense.example.com:8443. Do not include a path. One firewall per connector. If you use xpack.actions.allowedHosts, add this host.',
          }),
        }),
    })
    .strict()
);
export type OpnsenseConfig = z.infer<typeof OpnsenseConfigSchema>;

const isRoutable = (value: string): boolean =>
  value !== '0.0.0.0' && value !== '255.255.255.255' && value !== '::';
const ROUTABLE = {
  message: 'Use a single routable address, not 0.0.0.0, 255.255.255.255 or ::',
};

// The last 32 bits of ::ffff:cb00:710a and ::cb00:710a, which the firewall writes as 203.0.113.10.
const EMBEDDED_IPV4 = /^(::(?:ffff:)?)([0-9a-f]+):([0-9a-f]+)$/;

/**
 * The address as the firewall writes it: the short form of an IPv6 address, in lowercase. OPNsense
 * refuses capital letters, and compares this text when it removes an address.
 */
const asFirewallText = (ip: string): string => {
  if (!ip.includes(':')) {
    return ip;
  }
  // The URL parser gives the short form of an IPv6 address, and reads 0xcb00710a as 203.0.113.10.
  const { hostname } = new URL(`http://[${ip}]`);
  return hostname
    .slice(1, -1)
    .replace(
      EMBEDDED_IPV4,
      (_match, start: string, high: string, low: string) =>
        start + new URL(`http://0x${high}${low.padStart(4, '0')}`).hostname
    );
};

const ipAddress = () =>
  z
    .union([z.ipv4().max(15), z.ipv6().max(45)], {
      error: 'Use one IPv4 or IPv6 address, without a prefix or a range.',
    })
    .overwrite(asFirewallText)
    .refine(isRoutable, ROUTABLE)
    .describe(
      'One IPv4 or IPv6 address, for example 203.0.113.10 or 2001:db8::10. Enter an IPv4 address in its IPv4 form, not as ::ffff:203.0.113.10, which does not match IPv4 traffic. Ranges and prefixes are refused.'
    );

const aliasName = () =>
  z
    .string()
    .min(1)
    .max(MAX_ALIAS_LENGTH)
    // Both would send the request to another path.
    .refine((value) => value !== '.' && value !== '..', {
      message: 'Use the name of an alias, not . or ..',
    })
    .describe(
      'Name of an existing alias, for example elastic_blocklist. listAliases returns the names.'
    );

const searchText = (max: number, description: string) =>
  z.string().trim().min(1).max(max).describe(description).optional();

const pageFields = (maxLimit: number, defaultLimit: number) => ({
  limit: z
    .number()
    .int()
    .min(1)
    .max(maxLimit)
    .describe(`Items per page, 1 to ${maxLimit} (default ${defaultLimit}).`)
    .optional(),
  page: z
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE)
    .describe('Page number, from 1 (default 1).')
    .optional(),
});
export interface PageInput {
  limit?: number;
  page?: number;
}

export const ListAliasesInputSchema = lazySchema(() =>
  z.object(pageFields(MAX_LIMIT, DEFAULT_LIMIT)).strict()
);

export const ListAliasAddressesInputSchema = lazySchema(() =>
  z
    .object({
      alias: aliasName(),
      search: searchText(
        MAX_ADDRESS_SEARCH_LENGTH,
        'Part of an address, for example 192.0.2. or 2001:db8:. Include a dot or a colon: OPNsense also compares the text with the traffic counters of each address.'
      ),
      ...pageFields(MAX_ADDRESS_LIMIT, DEFAULT_ADDRESS_LIMIT),
    })
    .strict()
);
export type ListAliasAddressesInput = z.infer<typeof ListAliasAddressesInputSchema>;

export const FindAliasesByIpInputSchema = lazySchema(() => z.object({ ip: ipAddress() }).strict());
export type FindAliasesByIpInput = z.infer<typeof FindAliasesByIpInputSchema>;

export const AliasIpInputSchema = lazySchema(() =>
  z.object({ alias: aliasName(), ip: ipAddress() }).strict()
);
export type AliasIpInput = z.infer<typeof AliasIpInputSchema>;

export const ListFirewallRulesInputSchema = lazySchema(() =>
  z
    .object({
      search: searchText(
        MAX_RULE_SEARCH_LENGTH,
        'Words to find in the rules, separated by spaces, such as an alias name, an interface, or an IP address.'
      ),
      ...pageFields(MAX_RULE_LIMIT, DEFAULT_RULE_LIMIT),
    })
    .strict()
);
export type ListFirewallRulesInput = z.infer<typeof ListFirewallRulesInputSchema>;

export const ListStatesInputSchema = lazySchema(() =>
  z.object({ ip: ipAddress(), ...pageFields(MAX_LIMIT, DEFAULT_LIMIT) }).strict()
);
export type ListStatesInput = z.infer<typeof ListStatesInputSchema>;

export const KillStatesByIpInputSchema = lazySchema(() =>
  z
    .object({
      // OPNsense removes : and / from this filter, which would name another address or none.
      ip: z
        .ipv4({
          error:
            'Use one IPv4 address. For IPv6, call listStates, then killStateById for each connection.',
        })
        .max(15)
        .refine(isRoutable, ROUTABLE)
        .describe(
          'One IPv4 address, for example 203.0.113.10. IPv6, ranges, and prefixes are refused.'
        ),
    })
    .strict()
);
export type KillStatesByIpInput = z.infer<typeof KillStatesByIpInputSchema>;

export const KillStateByIdInputSchema = lazySchema(() =>
  z
    .object({
      stateId: z
        .string()
        .max(MAX_STATE_ID_LENGTH)
        .regex(/^[0-9a-fA-F]+\/[0-9a-fA-F]+$/, {
          message: 'Use the id of a connection as listStates returns it, such as a1b2/c3d4.',
        })
        .describe('id of the connection, as listStates returns it.'),
    })
    .strict()
);
export type KillStateByIdInput = z.infer<typeof KillStateByIdInputSchema>;
