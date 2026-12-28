/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PermissionsPolicyDirectiveSetting } from './config';
import { REPORTING_ENDPOINT_NAME, validateDirectiveValue } from './config';
import type { PermissionsPolicyDirectiveName } from './permissions_policy_directives';
import { defaultRules, settingToDirective } from './permissions_policy_directives';
import { getOwnReportTo, splitMembers } from './report_to_parameter';

/**
 * Directive names from MDN's Permissions-Policy reference
 * (https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Permissions-Policy), plus
 * removed directives that hardening guides still recommend. Telemetry reports any other name as
 * `other`, so a value an administrator typed never reaches telemetry.
 */
export const KNOWN_PERMISSIONS_POLICY_DIRECTIVES: readonly string[] = [
  'accelerometer',
  'ambient-light-sensor',
  'aria-notify',
  'attribution-reporting',
  'autoplay',
  'bluetooth',
  'browsing-topics',
  'camera',
  'captured-surface-control',
  'ch-ua-high-entropy-values',
  'clipboard-read',
  'clipboard-write',
  'compute-pressure',
  'cross-origin-isolated',
  'deferred-fetch',
  'deferred-fetch-minimal',
  'display-capture',
  'document-domain',
  'encrypted-media',
  'fullscreen',
  'gamepad',
  'geolocation',
  'gyroscope',
  'hid',
  'identity-credentials-get',
  'idle-detection',
  'interest-cohort',
  'language-detector',
  'language-model',
  'local-fonts',
  'local-network',
  'local-network-access',
  'loopback-network',
  'magnetometer',
  'microphone',
  'midi',
  'on-device-speech-recognition',
  'otp-credentials',
  'payment',
  'picture-in-picture',
  'private-state-token-issuance',
  'private-state-token-redemption',
  'publickey-credentials-create',
  'publickey-credentials-get',
  'screen-wake-lock',
  'serial',
  'speaker-selection',
  'storage-access',
  'summarizer',
  'sync-xhr',
  'translator',
  'unload',
  'usb',
  'web-share',
  'window-management',
  'xr-spatial-tracking',
];

/** Which header a deprecated policy string is sent as. */
export type LegacyPolicyDisposition = 'enforce' | 'report_only';

/** A source that cannot be moved to the new settings. */
export interface LegacyPolicyInvalidValue {
  readonly directive: PermissionsPolicyDirectiveName;
  readonly value: string;
  readonly reason: string;
}

/** What a deprecated policy string means for the per-directive settings that replace it. */
export type LegacyPolicyAnalysis =
  | { readonly parsed: false }
  | {
      readonly parsed: true;
      /** The sources to add to each `permissionsPolicy.<directive>` setting, in serialization order. */
      readonly suggestions: ReadonlyArray<{
        readonly setting: PermissionsPolicyDirectiveSetting;
        readonly values: readonly string[];
      }>;
      /**
       * Directives that do not allow a built-in source today, because the string blocks it or does not
       * set the directive. Migrating adds these sources.
       */
      readonly stricter: ReadonlyArray<{
        readonly directive: PermissionsPolicyDirectiveName;
        readonly builtInOnly: readonly string[];
      }>;
      /** Built-in directives the string does not set. Kibana's built-in value applies after migrating. */
      readonly omitted: readonly PermissionsPolicyDirectiveName[];
      /** Directive names the new settings do not support, as written. */
      readonly unsupported: readonly string[];
      /** Sources that browsers ignore today, or that the new settings would reject. */
      readonly invalidValues: readonly LegacyPolicyInvalidValue[];
      /** Every endpoint that reports are sent to, including the configured `report_to`. */
      readonly reportToEndpoints: readonly string[];
    };

const directiveToSetting = Object.fromEntries(
  Object.entries(settingToDirective).map(([setting, directive]) => [directive, setting])
) as Record<PermissionsPolicyDirectiveName, PermissionsPolicyDirectiveSetting>;

const isSupportedDirective = (name: string): name is PermissionsPolicyDirectiveName =>
  Object.hasOwn(directiveToSetting, name);

/** RFC 8941 sf-key, the grammar of a dictionary member name. */
const MEMBER = /^([a-z*][a-z0-9_\-.*]*)=(\([^()]*\)|[^;()\s]+)((?:;[^;]*)*)$/;

/** One item of an allowlist: a token, or a quoted string with no escapes. */
const ITEM = /^(?:"([^"\\]*)"|([A-Za-z*][A-Za-z0-9!#$%&'*+\-.^_`|~:/]*))$/;

const BARE_TOKENS = ['self', '*'];

/** Keywords from other allowlist syntaxes. `validateDirectiveValue` explains each one. */
const FOREIGN_KEYWORDS = ['none', 'src'];

/**
 * The allowlist a browser applies to a directive that the header does not set. It is `self` for
 * every directive Kibana supports.
 */
const BROWSER_DEFAULT = ['self'];

/** Normalizes a source so that equal sources compare equal, as the serializer would write them. */
const normalizeSource = (value: string) =>
  BARE_TOKENS.includes(value) ? value : new URL(value).origin;

interface ParsedMember {
  readonly name: string;
  readonly items: ReadonlyArray<{ readonly value: string; readonly quoted: boolean }>;
  readonly reportTo: string | undefined;
}

const parseMember = (text: string, topLevel: string): ParsedMember | undefined => {
  const match = MEMBER.exec(text.trim());
  if (!match) {
    return undefined;
  }
  const [, name, allowlist] = match;
  const rawItems = allowlist.startsWith('(')
    ? allowlist.slice(1, -1).trim().split(/\s+/).filter(Boolean)
    : [allowlist];

  const items: Array<{ value: string; quoted: boolean }> = [];
  for (const rawItem of rawItems) {
    const item = ITEM.exec(rawItem);
    if (!item) {
      return undefined;
    }
    items.push(
      item[1] !== undefined ? { value: item[1], quoted: true } : { value: item[2], quoted: false }
    );
  }
  return { name, items, reportTo: getOwnReportTo(topLevel) };
};

/**
 * Reads a deprecated `server.securityResponseHeaders.permissionsPolicy` or
 * `permissionsPolicyReportOnly` string and works out the per-directive settings that keep it, and
 * what cannot be kept. It is for display only: Kibana never applies the result, so a policy is never
 * relaxed without the administrator seeing it.
 *
 * @param policy The deprecated policy string.
 * @param disposition The header the string is sent as. Only the enforced header has a built-in
 * policy to compare against.
 * @param reportTo The configured `permissionsPolicy.report_to` endpoint, after
 * `getReportingEndpoint`. Kibana adds it to every member that has no `report-to` of its own.
 */
export const analyzeLegacyPolicy = (
  policy: string,
  disposition: LegacyPolicyDisposition,
  reportTo?: string
): LegacyPolicyAnalysis => {
  const members = splitMembers(policy);
  if (!members) {
    return { parsed: false };
  }

  // A dictionary keeps the last value of a repeated member.
  const parsedMembers = new Map<string, ParsedMember>();
  for (const { text, topLevel } of members) {
    const member = parseMember(text, topLevel);
    if (!member) {
      return { parsed: false };
    }
    parsedMembers.set(member.name, member);
  }

  const unsupported: string[] = [];
  const invalidValues: LegacyPolicyInvalidValue[] = [];
  const sourcesByDirective = new Map<PermissionsPolicyDirectiveName, string[]>();
  const reportToEndpoints = new Set<string>();

  for (const member of parsedMembers.values()) {
    // A member with its own `report-to` does not get the configured one, even when its own value can
    // never name an endpoint. Such a value receives no reports today, so it is not an endpoint.
    const endpoint = member.reportTo ?? reportTo;
    if (endpoint && REPORTING_ENDPOINT_NAME.test(endpoint)) {
      reportToEndpoints.add(endpoint);
    }
    if (!isSupportedDirective(member.name)) {
      unsupported.push(member.name);
      continue;
    }

    const sources: string[] = [];
    for (const { value, quoted } of member.items) {
      // Browsers read only the `self` and `*` tokens. Any other token, such as an unquoted origin,
      // is ignored, so suggesting it would allow a source that the policy does not allow today.
      if (!quoted && !BARE_TOKENS.includes(value)) {
        invalidValues.push({
          directive: member.name,
          value,
          reason:
            (FOREIGN_KEYWORDS.includes(value) ? validateDirectiveValue(value) : undefined) ??
            'browsers ignore it, because an origin must be in double quotes',
        });
        continue;
      }
      const error = quoted ? validateDirectiveValue(value) : undefined;
      if (error || (quoted && BARE_TOKENS.includes(value))) {
        invalidValues.push({
          directive: member.name,
          value,
          reason: error ?? 'browsers ignore it, because it must not be in double quotes',
        });
        continue;
      }
      const source = normalizeSource(value);
      if (!sources.includes(source)) {
        sources.push(source);
      }
    }
    sourcesByDirective.set(member.name, sources);
  }

  const suggestions: Array<{ setting: PermissionsPolicyDirectiveSetting; values: string[] }> = [];
  const stricter: Array<{ directive: PermissionsPolicyDirectiveName; builtInOnly: string[] }> = [];
  const omitted: PermissionsPolicyDirectiveName[] = [];

  // Serialization order, so the suggested settings read in the same order as the header.
  for (const directive of Object.keys(defaultRules) as PermissionsPolicyDirectiveName[]) {
    const sources = sourcesByDirective.get(directive);
    if (disposition === 'report_only') {
      // There is no built-in report-only policy, so every directive maps directly. An empty list is
      // kept, because `name=()` reports every use of the feature.
      if (sources) {
        suggestions.push({ setting: directiveToSetting[directive], values: sources });
      }
      continue;
    }

    const builtIn = defaultRules[directive].map(normalizeSource);
    if (!sources) {
      omitted.push(directive);
      // Browsers apply their default to a directive the header does not set, so a built-in source
      // outside that default is not allowed today, and migrating adds it.
      const builtInOnly = builtIn.filter((source) => !BROWSER_DEFAULT.includes(source));
      if (builtInOnly.length) {
        stricter.push({ directive, builtInOnly });
      }
      continue;
    }
    if (sources.includes('*')) {
      suggestions.push({ setting: directiveToSetting[directive], values: ['*'] });
      continue;
    }
    const extra = sources.filter((source) => !builtIn.includes(source));
    const builtInOnly = builtIn.filter((source) => !sources.includes(source));
    if (extra.length) {
      suggestions.push({ setting: directiveToSetting[directive], values: extra });
    }
    if (builtInOnly.length) {
      stricter.push({ directive, builtInOnly });
    }
  }

  return {
    parsed: true,
    suggestions,
    stricter,
    omitted,
    unsupported,
    invalidValues,
    reportToEndpoints: [...reportToEndpoints],
  };
};

/** Quotes a value as a YAML single-quoted scalar. */
const yamlString = (value: string) => `'${value.replaceAll("'", "''")}'`;

/** Formats a setting as one `kibana.yml` line that can be pasted as it is. */
export const formatSettingLine = (key: string, values: readonly string[]) =>
  `${key}: [${values.map(yamlString).join(', ')}]`;

const quoteList = (values: readonly string[]) => {
  const quoted = values.map((value) => `"${value}"`);
  return quoted.length > 1
    ? `${quoted.slice(0, -1).join(', ')}${quoted.length > 2 ? ',' : ''} and ${quoted.at(-1)}`
    : quoted.join('');
};

/** The deprecation text for a deprecated policy string, built from its analysis. */
export interface LegacyPolicyMigration {
  /** Sentences for the deprecation message. Each setting to add is on its own line. */
  readonly message: string;
  /** The corrective steps, one setting to add per step. */
  readonly manualSteps: string[];
}

/**
 * Describes how to move a deprecated policy string to the per-directive settings: the exact lines to
 * add to `kibana.yml`, and every part of the policy that the new settings cannot keep. Returns
 * `undefined` when the string cannot be read, so the caller falls back to general guidance.
 *
 * @param settingPath The full path of the deprecated setting, for the removal step.
 * @param configuredReportTo The configured `permissionsPolicy.report_to` endpoint, after
 * `getReportingEndpoint`.
 */
export const describeLegacyPolicyMigration = (
  policy: string,
  disposition: LegacyPolicyDisposition,
  settingPath: string,
  configuredReportTo?: string
): LegacyPolicyMigration | undefined => {
  const removeStep = `Remove "${settingPath}" from your Kibana configuration file.`;

  if (!policy.trim()) {
    return disposition === 'enforce'
      ? {
          message: `The policy is empty, so Kibana sends no Permissions-Policy header. To keep it that way, remove this setting and add this line to kibana.yml:\npermissionsPolicy.enabled: false`,
          manualSteps: [removeStep, `Add "permissionsPolicy.enabled: false" to kibana.yml.`],
        }
      : {
          message: `The policy is empty, so Kibana sends no Permissions-Policy-Report-Only header. Remove this setting. No new settings are needed.`,
          manualSteps: [removeStep],
        };
  }

  const analysis = analyzeLegacyPolicy(policy, disposition, configuredReportTo);
  if (!analysis.parsed) {
    return undefined;
  }

  // Kibana sends the report-only header only when an endpoint is configured, so without one the
  // string has no effect, and the report-only settings would stop Kibana from starting.
  if (disposition === 'report_only' && !configuredReportTo) {
    return {
      message: `"permissionsPolicy.report_to" is not set, so Kibana does not send this policy. Remove this setting. No new settings are needed.`,
      manualSteps: [removeStep],
    };
  }

  const prefix =
    disposition === 'enforce' ? 'permissionsPolicy.' : 'permissionsPolicy.report_only.';
  const lines = analysis.suggestions.map(({ setting, values }) =>
    formatSettingLine(`${prefix}${setting}`, values)
  );

  // The new settings send every directive to the one configured endpoint. Without one, a policy
  // that reports to a single endpoint keeps it by setting `report_to`. With one, every other
  // endpoint is lost, because changing `report_to` would also move the reports of other settings.
  const { reportToEndpoints } = analysis;
  const lostEndpoints = configuredReportTo
    ? reportToEndpoints.filter((endpoint) => endpoint !== configuredReportTo)
    : reportToEndpoints.length > 1
      ? reportToEndpoints
      : [];
  if (!configuredReportTo && reportToEndpoints.length === 1) {
    lines.push(formatSettingLine('permissionsPolicy.report_to', reportToEndpoints));
  }

  const lost: string[] = [
    ...analysis.stricter.map(
      ({ directive, builtInOnly }) =>
        `"${directive}" will also allow ${quoteList(builtInOnly)}, from Kibana's built-in policy.`
    ),
    ...analysis.unsupported.map(
      (name) => `"${name}" is not supported, so Kibana will no longer send it.`
    ),
    ...analysis.invalidValues.map(
      ({ directive, value, reason }) => `"${value}" in "${directive}" is not kept: ${reason}.`
    ),
  ];
  if (lostEndpoints.length) {
    lost.push(
      configuredReportTo
        ? `Reports sent to ${quoteList(
            lostEndpoints
          )} will go to "${configuredReportTo}" instead, the endpoint in "permissionsPolicy.report_to", because the new settings send every directive there.`
        : `Directives report to ${quoteList(
            lostEndpoints
          )}, but the new settings send every directive to one endpoint. Choose one and set it in "permissionsPolicy.report_to".`
    );
  }

  const sentences: string[] = [
    lines.length
      ? `To keep your policy, remove this setting and add ${
          lines.length > 1 ? 'these lines' : 'this line'
        } to kibana.yml:\n${lines.join('\n')}`
      : `Your policy adds nothing to Kibana's built-in policy. Remove this setting. No new settings are needed.`,
  ];
  if (lost.length) {
    sentences.push(
      `These parts of your policy cannot be kept with the new settings: ${lost.join(' ')}`
    );
  }
  // A directive that gains a source is already named with the parts that cannot be kept.
  const stricterDirectives = analysis.stricter.map(({ directive }) => directive);
  const omitted = analysis.omitted.filter((directive) => !stricterDirectives.includes(directive));
  if (omitted.length) {
    sentences.push(
      `Kibana's built-in values will also apply to ${quoteList(
        omitted
      )}, which your policy does not set.`
    );
  }

  return {
    message: sentences.join('\n'),
    manualSteps: [removeStep, ...lines.map((line) => `Add "${line}" to kibana.yml.`)],
  };
};
