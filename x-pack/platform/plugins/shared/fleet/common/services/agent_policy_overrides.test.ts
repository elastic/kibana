/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getDeniedAgentPolicyOverrideKey,
  overridesRequireSettingsPrivilege,
  sanitizeAgentPolicyOverrides,
} from './agent_policy_overrides';

describe('agent policy overrides', () => {
  describe('getDeniedAgentPolicyOverrideKey', () => {
    it.each([
      ['inputs', 'inputs'],
      ['output_permissions.foo', 'output_permissions'],
      ['receivers', 'receivers'],
      ['exporters', 'exporters'],
      ['processors.batch', 'processors'],
      ['connectors', 'connectors'],
      ['extensions.pprof.save_to_file', 'extensions'],
      ['service.pipelines', 'service'],
    ])('denies %s', (key, expected) => {
      expect(getDeniedAgentPolicyOverrideKey(key)).toBe(expected);
    });

    it.each(['outputs', 'fleet', 'agent.logging.level', 'servicefoo', 'agent.service'])(
      'allows %s',
      (key) => {
        expect(getDeniedAgentPolicyOverrideKey(key)).toBeUndefined();
      }
    );
  });

  describe('overridesRequireSettingsPrivilege', () => {
    it.each([
      ['outputs', { outputs: { default: { hosts: ['https://es.example:9200'] } } }],
      ['outputs dotted', { 'outputs.default.hosts': ['https://es.example:9200'] }],
      ['fleet', { fleet: { hosts: ['https://fleet.example:8220'] } }],
      ['fleet dotted', { 'fleet.hosts': ['https://fleet.example:8220'] }],
      ['agent.download', { 'agent.download': { sourceURI: 'https://artifacts.example' } }],
      ['agent.download dotted', { 'agent.download.sourceURI': 'https://artifacts.example' }],
      // Nested form must be caught too: it deep-merges identically to the dotted form.
      [
        'agent.download nested',
        { agent: { download: { sourceURI: 'https://artifacts.example' } } },
      ],
      ['outputs nested', { outputs: { default: { hosts: ['https://es.example:9200'] } } }],
      ['fleet nested', { fleet: { hosts: ['https://fleet.example:8220'] } }],
      ['gated among others', { 'agent.logging.level': 'debug', outputs: {} }],
    ])('requires Settings for %s', (_label, overrides) => {
      expect(overridesRequireSettingsPrivilege(overrides)).toBe(true);
    });

    it.each([
      ['undefined', undefined],
      ['null', null],
      ['empty', {}],
      ['agent.logging.level', { 'agent.logging.level': 'debug' }],
      ['agent.logging.level nested', { agent: { logging: { level: 'debug' } } }],
      ['agent.monitoring', { 'agent.monitoring': { enabled: true } }],
      ['agent.monitoring nested', { agent: { monitoring: { enabled: true } } }],
      // `agent.download` gating must not catch other `agent.*` or prefix-collision keys.
      ['agent.downloadfoo', { 'agent.downloadfoo': {} }],
      ['outputsfoo', { outputsfoo: {} }],
      ['fleetfoo', { fleetfoo: {} }],
    ])('does not require Settings for %s', (_label, overrides) => {
      expect(overridesRequireSettingsPrivilege(overrides as Record<string, unknown>)).toBe(false);
    });
  });

  describe('sanitizeAgentPolicyOverrides', () => {
    it('removes denied keys and keeps the others', () => {
      expect(
        sanitizeAgentPolicyOverrides({
          receivers: {},
          'extensions.pprof.save_to_file': '/tmp/x',
          outputs: { default: { hosts: ['https://es:9200'] } },
          'agent.logging.level': 'debug',
        })
      ).toEqual({
        overrides: {
          outputs: { default: { hosts: ['https://es:9200'] } },
          'agent.logging.level': 'debug',
        },
        removedKeys: ['receivers', 'extensions.pprof.save_to_file'],
      });
    });
  });
});
