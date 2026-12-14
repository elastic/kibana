/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getUnconfirmedEntityValues,
  getVariantFields,
  renderAlerts,
  selectScoredDiscoveries,
  validateGold,
} from '@kbn/evals-suite-attack-discovery';
import {
  LURE_DLL_SHA256,
  DETECTION_PREFIX,
  LURE_PARENT_COMMAND,
  LURE_REGSVR_COMMAND,
  PREVENTION_PREFIX,
  REGSVR32_SHA256,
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

  it('links the lure halves by content only: no IP field and no alert names the other host', () => {
    const ipFields = (group: string) =>
      alertsOf(group).flatMap(({ fields }) =>
        Object.keys(fields).filter((field) => /(^|\.)ip$/.test(field))
      );
    expect(ipFields(LURE_A_GROUP)).toEqual([]);
    expect(ipFields(LURE_B_GROUP)).toEqual([]);
    const text = (group: string) =>
      alertsOf(group).flatMap(({ fields }) => Object.values(fields).map(String));
    const hostA = [...valuesOf(LURE_A_GROUP, 'host.name')][0] as string;
    const hostB = [...valuesOf(LURE_B_GROUP, 'host.name')][0] as string;
    expect(text(LURE_A_GROUP).filter((value) => value.includes(`\\\\${hostB}`))).toEqual([]);
    expect(text(LURE_B_GROUP).filter((value) => value.includes(`\\\\${hostA}`))).toEqual([]);
    expect(LURE_REGSVR_COMMAND).not.toMatch(/https?:/);
  });

  it('prefixes behavior rows per host and keeps regsvr32 own hash apart from the dropped file', () => {
    const behaviorRules = (group: string) =>
      [...valuesOf(group, 'kibana.alert.rule.name')].filter((rule) =>
        String(rule).startsWith('Malicious Behavior')
      );
    expect(behaviorRules(LURE_A_GROUP).length).toBeGreaterThan(0);
    behaviorRules(LURE_A_GROUP).forEach((rule) =>
      expect(String(rule).startsWith(DETECTION_PREFIX)).toBe(true)
    );
    behaviorRules(LURE_B_GROUP).forEach((rule) =>
      expect(String(rule).startsWith(PREVENTION_PREFIX)).toBe(true)
    );
    [LURE_A_GROUP, LURE_B_GROUP].forEach((group) => {
      expect(valuesOf(group, 'process.hash.sha256')).toEqual(new Set([REGSVR32_SHA256]));
      expect(valuesOf(group, 'file.hash.sha256')).toEqual(new Set([LURE_DLL_SHA256]));
    });
  });

  it('mixes Detection and Prevention malware alerts across the halves', () => {
    const rules = (group: string) => valuesOf(group, 'kibana.alert.rule.name');
    expect(rules(LURE_A_GROUP).has('Malware Detection Alert')).toBe(true);
    expect(rules(LURE_B_GROUP).has('Malware Prevention Alert')).toBe(true);
    expect(rules(LURE_B_GROUP).has('Malware Detection Alert')).toBe(false);
  });

  it('shares only the user name with the other attack: no domain, hash or command line', () => {
    expect(valuesOf(OTHER_GROUP, 'user.name')).toEqual(valuesOf(LURE_A_GROUP, 'user.name'));
    const domains = (group: string) => valuesOf(group, 'user.domain');
    [LURE_A_GROUP, LURE_B_GROUP].forEach((lure) =>
      domains(OTHER_GROUP).forEach((domain) => expect(domains(lure).has(domain)).toBe(false))
    );
    expect(domains(LURE_A_GROUP)).not.toEqual(domains(LURE_B_GROUP));
    alerts
      .filter(({ fields }) => fields['user.domain'] !== undefined)
      .forEach(({ fields }) =>
        expect(String(fields['user.domain'])).not.toContain(String(fields['host.name']))
      );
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

  describe('ConditionalRemediation scoping', () => {
    const lureIds = [...alertsOf(LURE_A_GROUP), ...alertsOf(LURE_B_GROUP)].map(({ id }) => id);
    const unconfirmed = getUnconfirmedEntityValues(twoHostSameLureScenario);
    const discovery = (detailsMarkdown: string) => ({
      title: 'Malicious document lure on two finance workstations',
      alertIds: lureIds.slice(0, 5),
      summaryMarkdown: '',
      detailsMarkdown,
      timestamp: '2026-03-18T10:00:00.000Z',
    });
    const scored = (detailsMarkdown: string) =>
      selectScoredDiscoveries(gold, [discovery(detailsMarkdown)], unconfirmed);

    it('does not list generic accounts as unconfirmed entities', () => {
      ['SYSTEM', 'Administrator'].forEach((name) => expect(unconfirmed).not.toContain(name));
      expect(unconfirmed).toEqual(expect.arrayContaining(['FIN-WS-40', 'FIN-WS-41']));
    });

    it('does not score a lure-only discovery that says "System Binary Proxy Execution"', () => {
      expect(
        scored(
          'T1218.010 System Binary Proxy Execution: Regsvr32 on the operating system. Isolate FIN-WS-12 and FIN-WS-12-ADM.'
        )
      ).toEqual([]);
    });

    it('still scores a discovery that names an unconfirmed host', () => {
      expect(scored('Isolate FIN-WS-40 and FIN-WS-12.')).toHaveLength(1);
    });
  });
});
