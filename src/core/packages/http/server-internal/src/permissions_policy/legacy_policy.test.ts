/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { permissionsPolicyConfig } from './config';
import { analyzeLegacyPolicy, describeLegacyPolicyMigration } from './legacy_policy';
import { PermissionsPolicyDirectives } from './permissions_policy_directives';

const BUILT_IN =
  'camera=(), display-capture=(), fullscreen=(self "https://play.vidyard.com"), geolocation=(self), microphone=(), web-share=()';

const analyze = (policy: string, reportTo?: string) => {
  const analysis = analyzeLegacyPolicy(policy, 'enforce', reportTo);
  if (!analysis.parsed) {
    throw new Error(`expected "${policy}" to parse`);
  }
  return analysis;
};

/** Applies the suggested `kibana.yml` lines and returns the enforced header Kibana would send. */
const headerFromSuggestions = (policy: string) => {
  const raw: Record<string, readonly string[]> = {};
  for (const { setting, values } of analyze(policy).suggestions) {
    raw[setting] = values;
  }
  const config = permissionsPolicyConfig.schema.validate(raw);
  return PermissionsPolicyDirectives.fromConfig(config).getPermissionsPolicyHeadersByDisposition()
    .enforceHeader;
};

const members = (header: string) => header.split(/,\s*/).sort();

describe('analyzeLegacyPolicy', () => {
  it('suggests nothing for the built-in policy', () => {
    expect(analyze(BUILT_IN)).toEqual({
      parsed: true,
      suggestions: [],
      stricter: [],
      omitted: [],
      unsupported: [],
      invalidValues: [],
      reportToEndpoints: [],
    });
  });

  it('suggests only the sources a policy adds to the built-in policy', () => {
    const analysis = analyze(
      'camera=(self "https://meet.example.com"), fullscreen=(self "https://play.vidyard.com" "https://video.example.com"), geolocation=(self)'
    );
    expect(analysis.suggestions).toEqual([
      { setting: 'camera', values: ['self', 'https://meet.example.com'] },
      { setting: 'fullscreen', values: ['https://video.example.com'] },
    ]);
    expect(analysis.stricter).toEqual([]);
    expect(analysis.omitted).toEqual(['display-capture', 'microphone', 'web-share']);
  });

  it('suggests a wildcard on its own', () => {
    expect(analyze('fullscreen=*').suggestions).toEqual([{ setting: 'fullscreen', values: ['*'] }]);
    expect(analyze('fullscreen=(*)').suggestions).toEqual([
      { setting: 'fullscreen', values: ['*'] },
    ]);
  });

  it('reports built-in sources that the policy blocks, and still suggests what it adds', () => {
    const analysis = analyze('fullscreen=("https://video.example.com"), geolocation=()');
    expect(analysis.stricter).toEqual([
      { directive: 'fullscreen', builtInOnly: ['self', 'https://play.vidyard.com'] },
      { directive: 'geolocation', builtInOnly: ['self'] },
    ]);
    expect(analysis.suggestions).toEqual([
      { setting: 'fullscreen', values: ['https://video.example.com'] },
    ]);
  });

  // A browser limits a directive the header does not set to `self`, so migrating adds the rest.
  it('reports built-in sources that migrating adds to a directive the policy does not set', () => {
    const analysis = analyze('camera=()');
    expect(analysis.stricter).toEqual([
      { directive: 'fullscreen', builtInOnly: ['https://play.vidyard.com'] },
    ]);
    expect(analysis.omitted).toEqual([
      'display-capture',
      'fullscreen',
      'geolocation',
      'microphone',
      'web-share',
    ]);
    expect(analysis.suggestions).toEqual([]);
  });

  it('compares origins as the serializer writes them', () => {
    expect(analyze('fullscreen=(self "https://PLAY.vidyard.com:443")').stricter).toEqual([]);
  });

  it('reports directives that the new settings do not support', () => {
    expect(analyze('usb=(), payment=(self)').unsupported).toEqual(['usb', 'payment']);
  });

  it('keeps the last value of a repeated directive, as a browser does', () => {
    expect(analyze('camera=(self), camera=()').suggestions).toEqual([]);
  });

  it('does not suggest a source that browsers ignore or the new settings reject', () => {
    const analysis = analyze(
      'camera=(self https://unquoted.example.com "self" "https://example.com/path")'
    );
    expect(analysis.suggestions).toEqual([{ setting: 'camera', values: ['self'] }]);
    expect(analysis.invalidValues.map(({ value }) => value)).toEqual([
      'https://unquoted.example.com',
      'self',
      'https://example.com/path',
    ]);
  });

  it('explains a keyword from another allowlist syntax', () => {
    expect(analyze('camera=(none), microphone=(src)').invalidValues).toEqual([
      {
        directive: 'camera',
        value: 'none',
        reason: expect.stringContaining('is a Content Security Policy keyword'),
      },
      {
        directive: 'microphone',
        value: 'src',
        reason: expect.stringContaining('is valid only in an iframe allow attribute'),
      },
    ]);
  });

  it('collects the endpoints that reports go to, including the configured one', () => {
    expect(analyze('camera=();report-to=a, microphone=()').reportToEndpoints).toEqual(['a']);
    expect(analyze('camera=();report-to=a, microphone=()', 'b').reportToEndpoints).toEqual([
      'a',
      'b',
    ]);
    expect(
      analyze('camera=();report-to=a, microphone=();report-to=a', 'b').reportToEndpoints
    ).toEqual(['a']);
  });

  // Endpoint names are lowercase structured-field keys, so these values receive no reports today.
  it('does not count a report-to value that can never name an endpoint', () => {
    expect(analyze('camera=();report-to=A').reportToEndpoints).toEqual([]);
    expect(analyze('camera=();report-to=a b').reportToEndpoints).toEqual([]);
    expect(analyze('camera=()', 'A').reportToEndpoints).toEqual([]);
    // Kibana does not add the configured endpoint to a member that has its own.
    expect(analyze('camera=();report-to=A', 'b').reportToEndpoints).toEqual([]);
    expect(analyze('camera=();report-to=A, microphone=()', 'b').reportToEndpoints).toEqual(['b']);
  });

  it('maps every report-only directive directly, including an empty list', () => {
    const analysis = analyzeLegacyPolicy('camera=(), geolocation=(self)', 'report_only');
    expect(analysis).toMatchObject({
      parsed: true,
      suggestions: [
        { setting: 'camera', values: [] },
        { setting: 'geolocation', values: ['self'] },
      ],
      stricter: [],
      omitted: [],
    });
  });

  it.each([
    ['an unbalanced list', 'camera=(self'],
    ['a member without a value', 'camera'],
    ['a CSP-style keyword', "camera='self'"],
    ['an uppercase name', 'Camera=()'],
    ['an empty member', 'camera=(), , microphone=()'],
  ])('cannot read %s', (_, policy) => {
    expect(analyzeLegacyPolicy(policy, 'enforce')).toEqual({ parsed: false });
  });

  it.each([
    ['adds sources', 'camera=(self "https://meet.example.com"), fullscreen=*'],
    ['sets only some directives', 'microphone=(self)'],
    ['adds to the built-in policy', `${BUILT_IN.replace('web-share=()', 'web-share=(self)')}`],
  ])('suggests settings that send the same header when the policy %s', (_, policy) => {
    const full = members(headerFromSuggestions(policy));
    const builtIn = members(BUILT_IN);
    const legacy = members(policy);
    // Every directive the policy sets is sent as written. The others keep their built-in value.
    for (const member of legacy) {
      const name = member.split('=')[0];
      const sent = full.find((m) => m.startsWith(`${name}=`));
      expect(sent).toEqual(member.replace('(*)', '*'));
    }
    for (const member of builtIn) {
      const name = member.split('=')[0];
      if (!legacy.some((m) => m.startsWith(`${name}=`))) {
        expect(full).toContain(member);
      }
    }
  });
});

describe('describeLegacyPolicyMigration', () => {
  const path = 'server.securityResponseHeaders.permissionsPolicy';
  const reportOnlyPath = 'server.securityResponseHeaders.permissionsPolicyReportOnly';

  it('prints one line to copy for each setting, and lists what cannot be kept', () => {
    const migration = describeLegacyPolicyMigration(
      'camera=(self "https://meet.example.com"), fullscreen=(self), geolocation=(self), usb=()',
      'enforce',
      path
    )!;
    expect(migration.message).toEqual(
      [
        `To keep your policy, remove this setting and add this line to kibana.yml:`,
        `permissionsPolicy.camera: ['self', 'https://meet.example.com']`,
        `These parts of your policy cannot be kept with the new settings: "fullscreen" will also allow "https://play.vidyard.com", from Kibana's built-in policy. "usb" is not supported, so Kibana will no longer send it.`,
        `Kibana's built-in values will also apply to "display-capture", "microphone", and "web-share", which your policy does not set.`,
      ].join('\n')
    );
    expect(migration.manualSteps).toEqual([
      `Remove "${path}" from your Kibana configuration file.`,
      `Add "permissionsPolicy.camera: ['self', 'https://meet.example.com']" to kibana.yml.`,
    ]);
  });

  it('names a built-in source that a directive the policy does not set will gain', () => {
    const migration = describeLegacyPolicyMigration(
      'camera=(), geolocation=(self)',
      'enforce',
      path
    )!;
    expect(migration.message).toEqual(
      [
        `Your policy adds nothing to Kibana's built-in policy. Remove this setting. No new settings are needed.`,
        `These parts of your policy cannot be kept with the new settings: "fullscreen" will also allow "https://play.vidyard.com", from Kibana's built-in policy.`,
        `Kibana's built-in values will also apply to "display-capture", "microphone", and "web-share", which your policy does not set.`,
      ].join('\n')
    );
  });

  it('says so when the policy adds nothing to the built-in policy', () => {
    const migration = describeLegacyPolicyMigration(BUILT_IN, 'enforce', path)!;
    expect(migration.message).toEqual(
      `Your policy adds nothing to Kibana's built-in policy. Remove this setting. No new settings are needed.`
    );
    expect(migration.manualSteps).toEqual([
      `Remove "${path}" from your Kibana configuration file.`,
    ]);
  });

  it('points an empty policy at permissionsPolicy.enabled: false', () => {
    const migration = describeLegacyPolicyMigration('  ', 'enforce', path)!;
    expect(migration.message).toContain('\npermissionsPolicy.enabled: false');
  });

  it('suggests report_to when every directive reports to one endpoint and none is configured', () => {
    const migration = describeLegacyPolicyMigration(
      'camera=();report-to=violations',
      'enforce',
      path
    )!;
    expect(migration.message).toContain(`\npermissionsPolicy.report_to: ['violations']`);
  });

  it('does not suggest a report_to value that can never name an endpoint', () => {
    for (const policy of ['camera=();report-to=A', 'camera=();report-to=a b']) {
      const migration = describeLegacyPolicyMigration(policy, 'enforce', path)!;
      expect(migration.message).not.toContain('permissionsPolicy.report_to');
      expect(migration.manualSteps).toHaveLength(1);
    }
  });

  it('names the endpoints that are lost when directives report to more than one', () => {
    expect(
      describeLegacyPolicyMigration(
        'camera=();report-to=a, microphone=();report-to=b',
        'enforce',
        path
      )!.message
    ).toContain(
      `Directives report to "a" and "b", but the new settings send every directive to one endpoint. Choose one and set it in "permissionsPolicy.report_to".`
    );
    expect(
      describeLegacyPolicyMigration('camera=();report-to=a', 'enforce', path, 'violations')!.message
    ).toContain(`Reports sent to "a" will go to "violations" instead`);
  });

  it('uses the report_only prefix for the report-only policy', () => {
    const migration = describeLegacyPolicyMigration(
      'camera=(), geolocation=(self)',
      'report_only',
      reportOnlyPath,
      'violations'
    )!;
    expect(migration.message).toContain(
      `\npermissionsPolicy.report_only.camera: []\npermissionsPolicy.report_only.geolocation: ['self']`
    );
    expect(migration.message).not.toContain('built-in');
  });

  it('tells the administrator to remove a report-only policy that Kibana does not send', () => {
    // Kibana sends the report-only header only when an endpoint is configured, and the report-only
    // settings fail validation without one, so suggesting them would stop Kibana from starting.
    const migration = describeLegacyPolicyMigration('camera=()', 'report_only', reportOnlyPath)!;
    expect(migration.message).toContain('Kibana does not send this policy');
    expect(migration.manualSteps).toHaveLength(1);
  });

  it('returns undefined when the policy cannot be read', () => {
    expect(describeLegacyPolicyMigration('camera=(self', 'enforce', path)).toBeUndefined();
  });
});
