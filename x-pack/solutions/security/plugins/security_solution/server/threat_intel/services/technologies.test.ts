/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { ENRICH_REPORT_CORE_MAX_TECHNOLOGIES } from '../../../common/threat_intel';
import { extractTechnologies, technologySchema, type ReportTechnologies } from './technologies';

const MAX_REPORT_TECHNOLOGIES = ENRICH_REPORT_CORE_MAX_TECHNOLOGIES;

const entry = (
  product: string,
  evidence_quote: string,
  kind: 'host_software' | 'ot_ics_device' | 'network_appliance' = 'host_software'
) => ({ vendor: 'Acme', product, kind, platforms: [], evidence_quote });

const TEXT = 'Attackers exploited the Widget Server admin console and the Gizmo PLC. Patch now.';

const run = (
  technologies: ReportTechnologies,
  options: { title?: string; degraded?: boolean; text?: string } = {}
) => ({
  technologies: extractTechnologies(
    technologies,
    { title: options.title, text: options.text ?? TEXT },
    options.degraded ? 'degraded_context' : 'full',
    loggingSystemMock.createLogger()
  ),
});

describe('extractTechnologies', () => {
  it('keeps a device whose quote and product appear in the text, ignoring case and spacing', () => {
    const result = run([entry('Gizmo PLC', 'the  GIZMO plc', 'ot_ics_device')]);
    expect(result.technologies).toHaveLength(1);
  });

  it('keeps a device whose quote and product appear in the report title', () => {
    const result = run(
      [entry('Gadget Router', 'Critical Gadget Router Flaw', 'network_appliance')],
      {
        title: 'Critical Gadget Router Flaw',
      }
    );
    expect(result.technologies).toHaveLength(1);
  });

  it('demotes a device whose quote is not in the title or text to host_software', () => {
    const result = run([entry('Gizmo PLC', 'a product the report never names', 'ot_ics_device')]);
    expect(result.technologies?.map(({ kind }) => kind)).toEqual(['host_software']);
  });

  it('demotes a device whose product is not in the report even when the quote is to host_software', () => {
    const result = run([
      entry('Fortinet FortiGate', 'Widget Server admin console', 'network_appliance'),
    ]);
    expect(result.technologies?.map(({ kind }) => kind)).toEqual(['host_software']);
  });

  it('demotes a device with a quote too short to be evidence to host_software', () => {
    const result = run([entry('Gizmo PLC', 'PLC', 'ot_ics_device')]);
    expect(result.technologies?.map(({ kind }) => kind)).toEqual(['host_software']);
  });

  it('demotes a device whose quote is real but does not name the product to host_software', () => {
    const result = run([
      entry('Gizmo PLC', 'Attackers exploited the Widget Server admin console', 'ot_ics_device'),
    ]);
    expect(result.technologies?.map(({ kind }) => kind)).toEqual(['host_software']);
  });

  it('demotes a device whose product is too short to be evidence to host_software', () => {
    const result = run([entry('PL', 'the PL controller attacks', 'ot_ics_device')], {
      text: 'The attackers abused the PL controller attacks in the plant.',
    });
    expect(result.technologies?.map(({ kind }) => kind)).toEqual(['host_software']);
  });

  it('dedupes on vendor and product', () => {
    const result = run([
      entry('Engineering Studio', 'Engineering Studio'),
      entry(' engineering  studio ', 'Engineering Studio again'),
    ]);
    expect(result.technologies?.map(({ product }) => product)).toEqual(['Engineering Studio']);
  });

  it('keeps a non-device entry with a blank product, so it still blocks a skip', () => {
    const result = run([
      entry('Gizmo PLC', 'the Gizmo PLC', 'ot_ics_device'),
      { ...entry('  ', '', 'host_software'), vendor: 'Microsoft' },
    ]);
    expect(result.technologies?.map(({ kind }) => kind)).toEqual([
      'ot_ics_device',
      'host_software',
    ]);
  });

  it('demotes a device with a blank product to host_software', () => {
    const result = run([entry('  ', 'the Gizmo PLC', 'ot_ics_device')]);
    expect(result.technologies?.map(({ kind }) => kind)).toEqual(['host_software']);
  });

  it('keeps a software entry when an unsupported device entry names the same product first', () => {
    const result = run([
      entry('Gizmo PLC', 'never in the report', 'ot_ics_device'),
      entry('Gizmo PLC', 'the Gizmo PLC', 'host_software'),
    ]);
    expect(result.technologies?.map(({ product, kind }) => [product, kind])).toEqual([
      ['Gizmo PLC', 'host_software'],
    ]);
  });

  it('keeps the non-device entry when the same product is labeled both ways, in either order', () => {
    const device = entry('Gizmo PLC', 'the Gizmo PLC', 'ot_ics_device');
    const software = entry('Gizmo PLC', 'the Gizmo PLC', 'host_software');
    const deviceFirst = run([device, software]);
    const softwareFirst = run([software, device]);
    expect(deviceFirst.technologies?.map(({ kind }) => kind)).toEqual(['host_software']);
    expect(softwareFirst.technologies?.map(({ kind }) => kind)).toEqual(['host_software']);
  });

  it('demotes a device whose product is a bare category word to host_software', () => {
    const result = run([entry('PLC', 'the Gizmo PLC', 'ot_ics_device')]);
    expect(result.technologies?.map(({ kind }) => kind)).toEqual(['host_software']);
  });

  it.each(['VPN gateway', 'firewall appliance', 'wireless router', 'industrial controller'])(
    'demotes a device whose product is only category words: %s',
    (product) => {
      const result = run([entry(product, `the ${product}`, 'network_appliance')], {
        text: `Attackers abused the ${product} in this campaign.`,
      });
      expect(result.technologies?.map(({ kind }) => kind)).toEqual(['host_software']);
    }
  );

  it('demotes a device whose product only matches inside another word of the quote to host_software', () => {
    const result = run([entry('ASA', 'the casa gateway login', 'network_appliance')], {
      text: 'Operators reached the casa gateway login page.',
    });
    expect(result.technologies?.map(({ kind }) => kind)).toEqual(['host_software']);
  });

  it('never leaves a devices-only list when a mislabeled host product fails the check', () => {
    const result = run(
      [
        entry('FortiGate', 'the FortiGate firewall', 'network_appliance'),
        entry('FortiClient EMS', 'a paraphrase of the report', 'network_appliance'),
      ],
      { text: 'Attackers exploited the FortiGate firewall and FortiClient EMS.' }
    );
    expect(result.technologies?.map(({ kind }) => kind)).toEqual([
      'network_appliance',
      'host_software',
    ]);
  });

  it.each([
    { vendor: 'Cisco', product: 'Cisco' },
    { vendor: 'Fortinet', product: 'Fortinet firewall' },
    { vendor: 'Siemens', product: 'Siemens PLC' },
  ])(
    'demotes a device whose product is only the vendor plus a category word: $product',
    ({ vendor, product }) => {
      const result = run([{ ...entry(product, `the ${product}`, 'network_appliance'), vendor }], {
        text: `Attackers abused the ${product} in this campaign.`,
      });
      expect(result.technologies?.map(({ kind }) => kind)).toEqual(['host_software']);
    }
  );

  it('keeps a device whose product has a model name after the vendor and a category word', () => {
    const result = run(
      [
        {
          ...entry('Cisco ASA firewall', 'the Cisco ASA firewall', 'network_appliance'),
          vendor: 'Cisco',
        },
      ],
      { text: 'Attackers abused the Cisco ASA firewall.' }
    );
    expect(result.technologies?.map(({ kind }) => kind)).toEqual(['network_appliance']);
  });

  it('keeps a device whose vendor is blank and whose product names a model', () => {
    const result = run(
      [{ ...entry('Cisco router', 'the Cisco router', 'network_appliance'), vendor: '' }],
      { text: 'Attackers abused the Cisco router.' }
    );
    expect(result.technologies?.map(({ kind }) => kind)).toEqual(['network_appliance']);
  });

  it('keeps the first twenty after filtering, never keeping a device ahead of a non-device', () => {
    const nonDevices = Array.from({ length: 15 }, (_, index) =>
      entry(`Studio ${index}`, `Studio ${index}`)
    );
    const devices = Array.from({ length: 10 }, (_, index) =>
      entry(`Gizmo PLC ${index}`, `Gizmo PLC ${index}`, 'ot_ics_device')
    );
    const text = `${TEXT} ${devices.map(({ product }) => product).join(' ')}`;
    const mixed = run([...devices, ...nonDevices], { text });
    expect(mixed.technologies).toHaveLength(MAX_REPORT_TECHNOLOGIES);
    expect(mixed.technologies?.map(({ kind }) => kind)).toEqual([
      ...Array(15).fill('host_software'),
      ...Array(5).fill('ot_ics_device'),
    ]);
    const manyNonDevices = Array.from({ length: 25 }, (_, index) =>
      entry(`Tool ${index}`, `Tool ${index}`)
    );
    const onlyNonDevices = run([...devices, ...manyNonDevices], { text });
    expect(onlyNonDevices.technologies?.some(({ kind }) => kind === 'ot_ics_device')).toBe(false);
  });

  it('keeps a non-device entry even when its quote is not in the report, because it can only block a skip', () => {
    const result = run([
      entry('Gizmo PLC', 'the Gizmo PLC', 'ot_ics_device'),
      entry('Engineering Studio', 'a paraphrase of the source', 'host_software'),
    ]);
    expect(result.technologies?.map(({ product }) => product)).toEqual([
      'Gizmo PLC',
      'Engineering Studio',
    ]);
  });

  it('normalizes kind before checking, demotes a device without evidence, and keeps an unknown kind as software', () => {
    const entries = [
      { ...entry('Gizmo PLC', 'invented support'), kind: ' OT_ICS_DEVICE ' },
      { ...entry('Engineering Studio', 'a paraphrase'), kind: 'firmware' },
    ].map((raw) => technologySchema.parse(raw));
    expect(run(entries).technologies?.map(({ product, kind }) => [product, kind])).toEqual([
      ['Gizmo PLC', 'host_software'],
      ['Engineering Studio', 'host_software'],
    ]);
  });

  it('sets no demoted_from on an entry the check did not change', () => {
    const result = run([entry('Gizmo PLC', 'the Gizmo PLC', 'ot_ics_device')]).technologies;
    expect(result?.[0]).not.toHaveProperty('demoted_from');
  });

  it('keeps the rest of a demoted entry and logs how many it demoted', () => {
    const warnLogger = loggingSystemMock.createLogger();
    const device = {
      ...entry('Gizmo PLC', 'never in the report', 'ot_ics_device'),
      platforms: ['windows'],
    };
    const result = extractTechnologies([device], { text: TEXT }, 'full', warnLogger);
    expect(result).toEqual([{ ...device, kind: 'host_software', demoted_from: 'ot_ics_device' }]);
    expect(warnLogger.warn).toHaveBeenCalledWith(
      'enrich_report_core demoted 1 device technologies the report does not support to host_software'
    );
  });

  it('returns null for a missing list and an empty list for an assessed list with none named', () => {
    const logger = loggingSystemMock.createLogger();
    expect(extractTechnologies(null, { text: TEXT }, 'full', logger)).toBeNull();
    expect(extractTechnologies(undefined, { text: TEXT }, 'full', logger)).toBeNull();
    expect(extractTechnologies([], { text: TEXT }, 'full', logger)).toEqual([]);
  });

  it('returns null, as not assessed, when the model saw only part of the report', () => {
    expect(
      run([entry('Gizmo PLC', 'the Gizmo PLC', 'ot_ics_device')], { degraded: true }).technologies
    ).toBeNull();
  });

  it('warns when it keeps only the first entries over the cap', () => {
    const warnLogger = loggingSystemMock.createLogger();
    const many = Array.from({ length: MAX_REPORT_TECHNOLOGIES + 3 }, (_, index) =>
      entry(`product-${index}`, `product-${index}`)
    );
    const text = many.map(({ product }) => product).join(' ');
    const result = extractTechnologies(many, { text }, 'full', warnLogger);
    expect(result).toHaveLength(MAX_REPORT_TECHNOLOGIES);
    expect(warnLogger.warn).toHaveBeenCalledWith(
      `enrich_report_core returned ${MAX_REPORT_TECHNOLOGIES + 3} technologies; keeping the first ${MAX_REPORT_TECHNOLOGIES}`
    );
  });
});
