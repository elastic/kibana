/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConflictType, NamespaceConflictWarning } from '../types';

import {
  getDataStreamsWithConflictOutcome,
  getNamespaceConflictOutcome,
  getNextNamespaceCustomizationEnabledFor,
} from './namespace_customization';

const warning = (dataStreamName: string, ...types: string[]): NamespaceConflictWarning => ({
  dataStreamName,
  namespace: 'prod',
  baseTemplateName: 'logs-nginx.access',
  nsTemplateName: 'logs-nginx.access@namespace.prod',
  conflictingTemplates: types.map((conflictType, i) => ({
    name: `custom-${i}`,
    priority: 300,
    conflictType: conflictType as ConflictType,
  })),
});

describe('getNamespaceConflictOutcome', () => {
  it.each([
    ['overrides_fleet', 'blocked'],
    ['blocked_by_same_priority', 'blocked'],
    ['overridden_by_fleet', 'overridden'],
  ])('maps %s to %s', (conflictType, outcome) => {
    expect(getNamespaceConflictOutcome(conflictType as ConflictType)).toBe(outcome);
  });

  it('counts a conflict type it does not know as blocked', () => {
    expect(getNamespaceConflictOutcome('from_a_newer_server' as ConflictType)).toBe('blocked');
  });
});

describe('getDataStreamsWithConflictOutcome', () => {
  const warnings = [
    warning('logs-nginx.access-prod', 'overrides_fleet'),
    warning('logs-nginx.error-prod', 'overridden_by_fleet'),
    warning('metrics-nginx.stubstatus-prod', 'blocked_by_same_priority', 'overridden_by_fleet'),
  ];

  it('returns the data streams with a blocking conflict', () => {
    expect(getDataStreamsWithConflictOutcome(warnings, 'blocked')).toEqual([
      'logs-nginx.access-prod',
      'metrics-nginx.stubstatus-prod',
    ]);
  });

  it('returns the data streams with an overridden template', () => {
    expect(getDataStreamsWithConflictOutcome(warnings, 'overridden')).toEqual([
      'logs-nginx.error-prod',
      'metrics-nginx.stubstatus-prod',
    ]);
  });

  it('returns nothing without warnings', () => {
    expect(getDataStreamsWithConflictOutcome([], 'blocked')).toEqual([]);
  });
});

describe('getNextNamespaceCustomizationEnabledFor', () => {
  it('adds the namespace when opting in, keeping the others', () => {
    expect(getNextNamespaceCustomizationEnabledFor(['dev'], 'prod', true)).toEqual(['dev', 'prod']);
  });

  it('removes the namespace when opting out', () => {
    expect(getNextNamespaceCustomizationEnabledFor(['dev', 'prod'], 'prod', false)).toEqual([
      'dev',
    ]);
  });

  it('trims the namespace', () => {
    expect(getNextNamespaceCustomizationEnabledFor([], ' prod ', true)).toEqual(['prod']);
  });

  it.each([
    ['already opted in', ['prod'], 'prod', true],
    ['already opted out', ['dev'], 'prod', false],
    ['an empty namespace', ['dev'], '  ', true],
    ['no namespace', ['dev'], undefined, true],
  ])('returns undefined for %s', (_, enabledFor, namespace, enabled) => {
    expect(
      getNextNamespaceCustomizationEnabledFor(
        enabledFor as string[],
        namespace as string | undefined,
        enabled as boolean
      )
    ).toBeUndefined();
  });
});
