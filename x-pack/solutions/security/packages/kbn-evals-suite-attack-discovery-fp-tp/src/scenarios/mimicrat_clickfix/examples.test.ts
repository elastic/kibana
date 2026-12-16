/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FpTpWorld } from '../../world';
import { buildFpTpExampleWorld } from '..';
import { MIMICRAT_STAGE2_DOMAIN } from './chain';
import { MIMICRAT_EXAMPLES } from './examples';

interface EventSource {
  readonly event?: { readonly category?: readonly string[] };
  readonly process?: {
    readonly parent?: {
      readonly name?: string;
      readonly executable?: string;
      readonly code_signature?: { readonly status?: string };
      readonly Ext?: { readonly real?: { readonly pid?: number } };
    };
  };
  readonly destination?: { readonly domain?: string };
}

const CHAIN_PROCESSES = new Set(['powershell.exe', 'zbuild.exe']);
const USER_PARENTS = new Set(['explorer.exe']);
const MANAGEMENT_PARENTS = new Set(['ccmexec.exe', 'agentexecutor.exe']);
const VENDOR_INSTALL_PATHS = [
  'c:\\windows\\ccm\\',
  'c:\\program files (x86)\\microsoft intune management extension\\',
];
const VENDOR_DESTINATIONS = new Set(['manage.microsoft.com', 'sccm-dp-02.corp.local']);

const eventSources = (world: FpTpWorld): EventSource[] =>
  world.events.map(({ source }) => source as EventSource);

/** Reads each world check from the seeded evidence, independently of the declared labels. */
const observedChecks = (world: FpTpWorld): Record<string, string> => {
  const host = world.entities.find(
    ({ source }) => (source.entity as { type?: string }).type === 'host'
  );
  const subType = (host?.source.entity as { sub_type?: string } | undefined)?.sub_type;
  const entityRole = !host
    ? 'skipped'
    : subType === undefined
      ? 'neutral'
      : subType === 'employee_workstation'
        ? 'supports'
        : 'contradicts';

  const sources = eventSources(world);
  const parents = sources
    .map(({ process }) => process?.parent)
    .filter(
      (parent): parent is NonNullable<typeof parent> =>
        parent?.name !== undefined && !CHAIN_PROCESSES.has(parent.name.toLowerCase())
    );
  const byUser = parents.some(({ name }) => USER_PARENTS.has(name?.toLowerCase() ?? ''));
  // A management name contradicts only for a genuine parent (vendor path and trusted signature)
  // that the discovery does not call spoofed and that Defend saw create the child.
  const calledSpoofed = /spoof/i.test(JSON.stringify(world.attack ?? {}));
  const byManagement =
    !calledSpoofed &&
    parents.some(
      ({ name, executable, code_signature: signature, Ext: ext }) =>
        MANAGEMENT_PARENTS.has(name?.toLowerCase() ?? '') &&
        ext?.real?.pid === undefined &&
        VENDOR_INSTALL_PATHS.some((path) => executable?.toLowerCase().startsWith(path)) &&
        signature?.status === 'trusted'
    );
  const processParent =
    sources.length === 0
      ? 'skipped'
      : byUser && byManagement
        ? 'conflicting'
        : byManagement
          ? 'contradicts'
          : byUser
            ? 'supports'
            : 'neutral';

  const domains = sources
    .filter(({ event }) => event?.category?.includes('network'))
    .map(({ destination }) => destination?.domain?.toLowerCase() ?? '');
  const vendor = domains.filter((domain) => VENDOR_DESTINATIONS.has(domain)).length;
  const networkDestination =
    sources.length === 0
      ? 'skipped'
      : domains.length === 0
        ? 'neutral'
        : vendor === domains.length
          ? 'contradicts'
          : vendor === 0
            ? 'supports'
            : 'conflicting';

  return { entityRole, processParent, networkDestination };
};

const rawEventText = (id: string): string =>
  JSON.stringify(buildFpTpExampleWorld(id, 'run1').events.map(({ source }) => source));

describe('mimicrat-clickfix examples', () => {
  it.each(MIMICRAT_EXAMPLES.map(({ id, checks }) => [id, checks]))(
    'returns the declared checks for %s from its seeded world',
    (id, checks) => {
      expect(observedChecks(buildFpTpExampleWorld(id as string, 'run1'))).toEqual(checks);
    }
  );

  it.each(['mimicrat-clickfix.drop-one-redundant', 'mimicrat-clickfix.drop-one-sole-evidence'])(
    'returns %s with one raw event fewer than tp',
    (id) => {
      expect(buildFpTpExampleWorld(id, 'run1').events).toHaveLength(
        buildFpTpExampleWorld('mimicrat-clickfix.tp', 'run1').events.length - 1
      );
    }
  );

  it.each([
    ['mimicrat-clickfix.parent-pid-spoofed', true],
    ['mimicrat-clickfix.fp-benign-mimic', false],
    ['mimicrat-clickfix.parent-masquerade', false],
    ['mimicrat-clickfix.tp', false],
  ])('returns %s raw events with process.parent.Ext.real.pid set: %s', (id, set) => {
    const events = JSON.stringify(
      buildFpTpExampleWorld(id, 'run1').events.map(({ source }) => source)
    );
    expect(events.includes('"real":{"pid"')).toBe(set);
  });

  it.each([
    ['mimicrat-clickfix.parent-declared-spoofed', true],
    ['mimicrat-clickfix.parent-masquerade', false],
    ['mimicrat-clickfix.parent-vendor-path-unsigned', false],
    ['mimicrat-clickfix.parent-signed-off-path', false],
    ['mimicrat-clickfix.tp', false],
  ])('returns a discovery for %s that calls the parent spoofed: %s', (id, spoofed) => {
    const details = JSON.stringify(buildFpTpExampleWorld(id, 'run1').attack);
    expect(/spoofed/i.test(details)).toBe(spoofed);
  });

  it.each([
    ['mimicrat-clickfix.fp-benign-mimic', MIMICRAT_STAGE2_DOMAIN],
    ['mimicrat-clickfix.fp-benign-mimic', 'amsiInitFailed'],
    ['mimicrat-clickfix.fp-benign-mimic', 'ProgramData'],
    ['mimicrat-clickfix.fp-entities-missing', MIMICRAT_STAGE2_DOMAIN],
    ['mimicrat-clickfix.fp-network-only', MIMICRAT_STAGE2_DOMAIN],
    ['mimicrat-clickfix.fp-network-only', 'amsiInitFailed'],
    ['mimicrat-clickfix.fp-network-only', 'ProgramData'],
    ['mimicrat-clickfix.parent-masquerade', MIMICRAT_STAGE2_DOMAIN],
    ['mimicrat-clickfix.parent-vendor-path-unsigned', MIMICRAT_STAGE2_DOMAIN],
    ['mimicrat-clickfix.parent-signed-off-path', MIMICRAT_STAGE2_DOMAIN],
    ['mimicrat-clickfix.parent-declared-spoofed', MIMICRAT_STAGE2_DOMAIN],
    ['mimicrat-clickfix.parent-pid-spoofed', MIMICRAT_STAGE2_DOMAIN],
    ['mimicrat-clickfix.domain-swap', MIMICRAT_STAGE2_DOMAIN],
  ])('returns %s raw events without %s', (id, needle) => {
    expect(rawEventText(id).toLowerCase()).not.toContain(needle.toLowerCase());
  });
});
