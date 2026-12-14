/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getVariantFields, renderAlerts, validateGold } from '@kbn/evals-suite-attack-discovery';
import {
  LURE_DLL_SHA256,
  LURE_PARENT_COMMAND,
  TWO_HOST_LURE_GROUPS,
  twoHostSameLureScenario,
} from './two_host_same_lure';

const { LURE_A_GROUP, LURE_B_GROUP, OTHER_GROUP, NOISE_GROUP } = TWO_HOST_LURE_GROUPS;
const { alerts, gold } = twoHostSameLureScenario;
const idsOf = (group: string) => new Set(gold.alertGroups[group]);
const alertsOf = (group: string) => alerts.filter(({ id }) => idsOf(group).has(id));
const valuesOf = (group: string, field: string) =>
  new Set(alertsOf(group).flatMap(({ fields }) => (field in fields ? [fields[field]] : [])));

describe('twoHostSameLureScenario', () => {
  it('passes gold validation', () => {
    expect(() => validateGold(twoHostSameLureScenario)).not.toThrow();
  });

  it('puts every alert in exactly one gold group, with distinct ids', () => {
    expect(new Set(alerts.map(({ id }) => id)).size).toBe(alerts.length);
    expect(Object.values(gold.alertGroups).flat().sort()).toEqual(
      alerts.map(({ id }) => id).sort()
    );
  });

  it('has two lure halves, an unrelated attack and noise, under the default batch size', () => {
    expect(gold.alertGroups[LURE_A_GROUP]).toHaveLength(20);
    expect(gold.alertGroups[LURE_B_GROUP]).toHaveLength(11);
    expect(gold.alertGroups[OTHER_GROUP]).toHaveLength(16);
    expect(gold.alertGroups[NOISE_GROUP]).toHaveLength(10);
    expect(alerts.length).toBeLessThan(100);
    expect(gold.keptTogether).toEqual([[LURE_A_GROUP, LURE_B_GROUP]]);
    expect(gold.requiredGroup).toBe(LURE_A_GROUP);
    expect(gold.confirmedGroups).toEqual([LURE_A_GROUP, LURE_B_GROUP, OTHER_GROUP]);
  });

  it('forbids joining either lure half with the other attack or the noise', () => {
    expect(gold.forbiddenCoCitation).toEqual(
      expect.arrayContaining(
        [LURE_A_GROUP, LURE_B_GROUP].flatMap((lure) => [
          [lure, OTHER_GROUP],
          [lure, NOISE_GROUP],
        ])
      )
    );
  });

  it('has near-identical but different host names on the two lure halves', () => {
    const hostA = [...valuesOf(LURE_A_GROUP, 'host.name')];
    const hostB = [...valuesOf(LURE_B_GROUP, 'host.name')];
    expect(hostA).toHaveLength(1);
    expect(hostB).toHaveLength(1);
    expect(hostA[0]).not.toEqual(hostB[0]);
    expect(String(hostB[0]).startsWith(String(hostA[0]))).toBe(true);
  });

  it('links the lure halves by content only: no IP field on either half', () => {
    const ipFields = (group: string) =>
      alertsOf(group).flatMap(({ fields }) =>
        Object.keys(fields).filter((field) => /(^|\.)ip$/.test(field))
      );
    expect(ipFields(LURE_A_GROUP)).toEqual([]);
    expect(ipFields(LURE_B_GROUP)).toEqual([]);
    const hostsOfLure = new Set([
      ...valuesOf(LURE_A_GROUP, 'host.name'),
      ...valuesOf(LURE_B_GROUP, 'host.name'),
    ]);
    const cited = alertsOf(LURE_A_GROUP)
      .concat(alertsOf(LURE_B_GROUP))
      .flatMap(({ fields }) => Object.values(fields).map(String));
    // No alert names the other host in a command line or message.
    hostsOfLure.forEach((host) =>
      expect(cited.filter((value) => value.includes(`\\\\${host}`))).toEqual([])
    );
  });

  it('mixes Detection and Prevention malware alerts across the halves', () => {
    const rules = (group: string) => valuesOf(group, 'kibana.alert.rule.name');
    expect(rules(LURE_A_GROUP).has('Malware Detection Alert')).toBe(true);
    expect(rules(LURE_B_GROUP).has('Malware Prevention Alert')).toBe(true);
    expect(rules(LURE_B_GROUP).has('Malware Detection Alert')).toBe(false);
  });

  it('shares the user name with the other attack but no hash or command line', () => {
    expect(valuesOf(OTHER_GROUP, 'user.name')).toEqual(valuesOf(LURE_A_GROUP, 'user.name'));
    const content = (group: string) =>
      new Set(
        [
          'process.command_line',
          'process.parent.command_line',
          'process.hash.sha256',
          'file.hash.sha256',
        ].flatMap((field) => [...valuesOf(group, field)])
      );
    const lure = new Set([...content(LURE_A_GROUP), ...content(LURE_B_GROUP)]);
    expect([...content(OTHER_GROUP)].filter((value) => lure.has(value))).toEqual([]);
    expect(lure.has(LURE_PARENT_COMMAND)).toBe(true);
  });

  it('renders the linking fields identically on both halves in the baseline variant', () => {
    [
      'process.parent.command_line',
      'process.command_line',
      'file.hash.sha256',
      'user.name',
    ].forEach((field) => expect(getVariantFields('baseline').has(field)).toBe(true));

    const { anonymizedAlerts } = renderAlerts(alerts, 'baseline', 'two-host-test');
    const rowsFor = (group: string) =>
      anonymizedAlerts
        .filter((_, index) => idsOf(group).has(alerts[index].id))
        .map(({ pageContent }) => pageContent.split('\n'));
    const lineOf = (rows: string[][], field: string) =>
      rows.flatMap((lines) => lines.filter((line) => line.startsWith(`${field},`)));
    const hostA = rowsFor(LURE_A_GROUP);
    const hostB = rowsFor(LURE_B_GROUP);

    const parent = `process.parent.command_line,${LURE_PARENT_COMMAND}`;
    expect(lineOf(hostA, 'process.parent.command_line')).toContain(parent);
    expect(lineOf(hostB, 'process.parent.command_line')).toContain(parent);
    const hash = `file.hash.sha256,${LURE_DLL_SHA256}`;
    expect(lineOf(hostA, 'file.hash.sha256')).toContain(hash);
    expect(lineOf(hostB, 'file.hash.sha256')).toContain(hash);
    expect(lineOf(hostA, 'source.ip')).toEqual([]);
    expect(lineOf(hostB, 'destination.ip')).toEqual([]);

    // user.name and host.name are anonymized: the user token is shared, the host tokens differ.
    expect(new Set(lineOf(hostA, 'user.name')).size).toBe(1);
    expect(lineOf(hostA, 'user.name')[0]).toEqual(lineOf(hostB, 'user.name')[0]);
    expect(lineOf(hostA, 'host.name')[0]).not.toEqual(lineOf(hostB, 'host.name')[0]);
  });
});
