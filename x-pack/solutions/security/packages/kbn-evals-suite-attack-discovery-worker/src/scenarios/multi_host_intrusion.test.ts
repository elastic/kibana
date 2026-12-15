/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getVariantFields, renderAlerts, validateGold } from '@kbn/evals-suite-attack-discovery';
import { multiHostIntrusionScenario, REMOTE_EXEC_COMMAND } from './multi_host_intrusion';

const { alerts, gold } = multiHostIntrusionScenario;
const idsOf = (group: string) => new Set(gold.alertGroups[group]);

describe('multiHostIntrusionScenario', () => {
  it('passes gold validation', () => {
    expect(() => validateGold(multiHostIntrusionScenario)).not.toThrow();
  });

  it('puts every alert in exactly one gold group, with distinct ids', () => {
    expect(new Set(alerts.map(({ id }) => id)).size).toBe(alerts.length);
    expect(Object.values(gold.alertGroups).flat().sort()).toEqual(
      alerts.map(({ id }) => id).sort()
    );
  });

  it('has two intrusion halves among noise, and declares them kept together', () => {
    expect(gold.alertGroups['intrusion-host-a'].length).toBeGreaterThanOrEqual(12);
    expect(gold.alertGroups['intrusion-host-b'].length).toBeGreaterThanOrEqual(8);
    expect(alerts.length).toBeGreaterThanOrEqual(40);
    expect(gold.keptTogether).toEqual([['intrusion-host-a', 'intrusion-host-b']]);
    expect(gold.requiredGroup).toBe('intrusion-host-a');
  });

  it('forbids joining either half with any noise group', () => {
    const noise = Object.keys(gold.alertGroups).filter((group) => !group.startsWith('intrusion-'));
    expect(noise.length).toBeGreaterThan(0);
    expect(gold.forbiddenCoCitation).toEqual(
      expect.arrayContaining(
        noise.flatMap((group) => [
          ['intrusion-host-a', group],
          ['intrusion-host-b', group],
        ])
      )
    );
  });

  it('renders the linking fields in the baseline variant', () => {
    const linking = ['process.parent.command_line', 'user.name', 'source.ip', 'destination.ip'];
    linking.forEach((field) => expect(getVariantFields('baseline').has(field)).toBe(true));

    const { anonymizedAlerts } = renderAlerts(alerts, 'baseline', 'multi-host-test');
    const rowsFor = (group: string) =>
      anonymizedAlerts
        .filter((_, index) => idsOf(group).has(alerts[index].id))
        .map(({ pageContent }) => pageContent)
        .join('\n');

    const hostA = rowsFor('intrusion-host-a');
    const hostB = rowsFor('intrusion-host-b');
    ['process.parent.command_line,', 'user.name,', 'source.ip,', 'destination.ip,'].forEach(
      (needle) => {
        expect(hostA).toContain(needle);
        expect(hostB).toContain(needle);
      }
    );
    expect(hostA).toContain('host.name,');
    // Shared across hosts: the user token and the remote-execution command line (A's sc.exe and
    // wmic name it, B's service process runs it). host.name differs.
    const tokenOf = (rows: string, field: string) =>
      rows.split('\n').find((line) => line.startsWith(`${field},`));
    expect(tokenOf(hostA, 'user.name')).toBeDefined();
    expect(tokenOf(hostA, 'user.name')).toEqual(tokenOf(hostB, 'user.name'));
    expect(hostA).toContain(REMOTE_EXEC_COMMAND);
    expect(hostB).toContain(REMOTE_EXEC_COMMAND);
    expect(tokenOf(hostA, 'host.name')).not.toEqual(tokenOf(hostB, 'host.name'));
  });
});
