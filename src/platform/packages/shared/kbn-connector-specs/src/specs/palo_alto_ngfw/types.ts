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
import {
  DEFAULT_LIST_LIMIT,
  MAX_IP,
  MAX_ITEMS,
  MAX_JOB_ID,
  MAX_NAME,
  MAX_SKIP,
  MAX_TEXT,
  RULEBASES,
} from './constants';

/** The connector configuration: the management URL and where the actions read and write. */
export const PanosConfigSchema = lazySchema(() =>
  z.object({
    url: z
      .url({ protocol: /^https$/ })
      .max(2048)
      .describe('https URL of the Panorama or firewall management interface')
      .meta({
        widget: 'text',
        placeholder: 'https://panorama.example.com',
        validate: { allowedHosts: true },
        label: i18n.translate('connectorSpecs.paloAltoNgfw.config.url.label', {
          defaultMessage: 'Management URL',
        }),
        helpText: i18n.translate('connectorSpecs.paloAltoNgfw.config.url.helpText', {
          defaultMessage:
            'Address of your own Panorama or firewall management interface with https, for example https://panorama.example.com. Leave out the /api/ path, because the connector adds it. The host must be in the Kibana allowed hosts list. A management interface that presents a self-signed certificate needs an entry under xpack.actions.customHostSettings in kibana.yml, and the certificate must list this host name or IP address as a subject alternative name.',
        }),
      }),
    connectionMode: z
      .enum(['panorama', 'firewall'])
      .default('panorama')
      .describe('Whether the URL is a Panorama or a firewall')
      .meta({
        widget: 'select',
        options: [
          { value: 'panorama', label: 'Panorama (device group)' },
          { value: 'firewall', label: 'Firewall (virtual system)' },
        ],
        label: i18n.translate('connectorSpecs.paloAltoNgfw.config.connectionMode.label', {
          defaultMessage: 'Connection mode',
        }),
        helpText: i18n.translate('connectorSpecs.paloAltoNgfw.config.connectionMode.helpText', {
          defaultMessage:
            'Panorama: objects and rules are read and changed in the device group below, and a change takes effect after commit and push to device group. Firewall: objects and rules are read and changed in the virtual system below, and commit alone enforces a change.',
        }),
      }),
    deviceGroup: z
      .string()
      .max(MAX_NAME)
      .optional()
      .describe('Panorama device group')
      .meta({
        widget: 'text',
        label: i18n.translate('connectorSpecs.paloAltoNgfw.config.deviceGroup.label', {
          defaultMessage: 'Device group',
        }),
        helpText: i18n.translate('connectorSpecs.paloAltoNgfw.config.deviceGroup.helpText', {
          defaultMessage:
            'Panorama mode only, and required there: the device group whose objects and rules the actions read and change, and that push to device group pushes by default.',
        }),
      }),
    template: z
      .string()
      .max(MAX_NAME)
      .optional()
      .describe('Panorama template or template stack of the device group')
      .meta({
        widget: 'text',
        label: i18n.translate('connectorSpecs.paloAltoNgfw.config.template.label', {
          defaultMessage: 'Template',
        }),
        helpText: i18n.translate('connectorSpecs.paloAltoNgfw.config.template.helpText', {
          defaultMessage:
            'Panorama mode, optional: the template or template stack of the device group. When it is set, push to device group includes the template unless the action says otherwise.',
        }),
      }),
    vsys: z
      .string()
      .max(MAX_NAME)
      .optional()
      .describe('Firewall virtual system; vsys1 when not set')
      .meta({
        widget: 'text',
        placeholder: 'vsys1',
        label: i18n.translate('connectorSpecs.paloAltoNgfw.config.vsys.label', {
          defaultMessage: 'Virtual system',
        }),
        helpText: i18n.translate('connectorSpecs.paloAltoNgfw.config.vsys.helpText', {
          defaultMessage:
            'Firewall mode only: the virtual system whose objects and rules the actions read and change. If you leave it out, the connector uses vsys1. The tag, registration list, external dynamic list and policy match requests run in it, and traffic log queries return only its logs.',
        }),
      }),
    targetSerial: z
      .string()
      .max(MAX_NAME)
      .optional()
      .describe('Serial number of a managed firewall, Panorama mode only')
      .meta({
        widget: 'text',
        label: i18n.translate('connectorSpecs.paloAltoNgfw.config.targetSerial.label', {
          defaultMessage: 'Managed firewall serial',
        }),
        helpText: i18n.translate('connectorSpecs.paloAltoNgfw.config.targetSerial.helpText', {
          defaultMessage:
            'Panorama mode, optional: the serial number of a managed firewall. Tag registrations, tag lists, external dynamic list refreshes and entries, URL category lookups and policy match tests are sent through Panorama to this firewall. The URL category lookup and the policy match test need it.',
        }),
      }),
  })
);

/** A PAN-OS object name; the device validates its characters and length. */
export const nameField = (what: string) => z.string().min(1).max(MAX_NAME).describe(what);

export const optionalNameField = (what: string) =>
  z.string().min(1).max(MAX_NAME).optional().describe(what);

export const nameListField = (what: string) =>
  z.array(z.string().min(1).max(MAX_NAME)).max(MAX_ITEMS).describe(what);

export const textField = (what: string) => z.string().max(MAX_TEXT).optional().describe(what);

/** One IPv4 or IPv6 address. */
export const ipField = (what: string) =>
  z.union([z.ipv4().max(MAX_IP), z.ipv6().max(MAX_IP)]).describe(what);

export const sharedField = () =>
  z
    .boolean()
    .optional()
    .describe(
      'true: use the shared location (/config/shared) instead of the device group or virtual system of the connection. Default false.'
    );

export const rulebaseField = () =>
  z
    .enum(RULEBASES)
    .optional()
    .describe(
      'Panorama only: pre (default) or post rulebase of the device group. Ignored on a firewall connection, which has one rulebase per virtual system.'
    );

export const jobIdField = (what: string) =>
  z
    .string()
    .regex(/^[0-9]+$/, 'A job id is digits only')
    .max(MAX_JOB_ID)
    .describe(what);

/** limit and offset of the list actions: the device answers the whole list, the connector returns one window of it. */
export const listWindowFields = (
  maxLimit: number = MAX_ITEMS,
  defaultLimit: number = DEFAULT_LIST_LIMIT
) => ({
  limit: z
    .int()
    .min(1)
    .max(maxLimit)
    .optional()
    .describe(`Most entries to return, 1-${maxLimit} (default ${defaultLimit})`),
  offset: z
    .int()
    .min(0)
    .max(MAX_SKIP)
    .optional()
    .describe('Entries to skip before the first one returned, for the next window (default 0)'),
});
