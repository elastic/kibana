/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readReportTechnologies } from './report_technologies';

const device = (product: string, kind = 'ot_ics_device') => ({
  vendor: 'Siemens',
  product,
  kind,
  platforms: [],
  evidence_quote: 'quote',
});

describe('readReportTechnologies', () => {
  it.each([[undefined], [null], ['network_appliance'], [{ kind: 'ot_ics_device' }], [42]])(
    'reads %p as not assessed, because only an array is an assessment',
    (raw) => {
      expect(readReportTechnologies(raw)).toEqual({ status: 'not_assessed' });
    }
  );

  it('reads an empty array as assessed with none named', () => {
    expect(readReportTechnologies([])).toEqual({ status: 'none_named' });
  });

  it('reads a populated array as named, keeping the label and whether every entry is a device', () => {
    expect(
      readReportTechnologies([
        device('RUGGEDCOM APE1808'),
        device('F5 BIG-IP', 'network_appliance'),
      ])
    ).toEqual({
      status: 'named',
      label: 'Siemens RUGGEDCOM APE1808 and 1 more',
      deviceOnly: true,
      hasNetworkAppliance: true,
      entries: [
        { vendor: 'Siemens', product: 'RUGGEDCOM APE1808' },
        { vendor: 'Siemens', product: 'F5 BIG-IP' },
      ],
    });
  });

  it('says a device-only list has no network appliance when every entry is an OT device', () => {
    expect(readReportTechnologies([device('RUGGEDCOM APE1808')])).toEqual(
      expect.objectContaining({ deviceOnly: true, hasNetworkAppliance: false })
    );
  });

  it.each([['os'], ['host_software'], ['cloud_service'], ['saas'], ['library']])(
    'does not read a list with a %s entry beside a device as device only',
    (kind) => {
      expect(readReportTechnologies([device('RUGGEDCOM APE1808'), device('Linux', kind)])).toEqual(
        expect.objectContaining({ status: 'named', deviceOnly: false })
      );
    }
  );

  it.each([
    ['a kind this build does not know', device('X', 'quantum_gizmo')],
    ['a missing kind', { vendor: 'Siemens', product: 'X' }],
    ['a non-string kind', { vendor: 'Siemens', product: 'X', kind: 7 }],
    ['an entry that is not an object', 'RUGGEDCOM'],
    ['a null entry', null],
  ])('does not read a list with %s as device only', (_label, entry) => {
    expect(readReportTechnologies([device('RUGGEDCOM APE1808'), entry])).toEqual(
      expect.objectContaining({ status: 'named', deviceOnly: false })
    );
  });

  it('labels a list whose entries carry no vendor or product with a generic name', () => {
    expect(readReportTechnologies([{ kind: 'ot_ics_device' }])).toEqual({
      status: 'named',
      label: 'the technology the report names',
      deviceOnly: false,
      hasNetworkAppliance: false,
      entries: [],
    });
  });

  it('does not read a list with an entry that names no vendor or product as device only', () => {
    expect(
      readReportTechnologies([device('RUGGEDCOM APE1808'), { kind: 'ot_ics_device' }])
    ).toEqual(expect.objectContaining({ status: 'named', deviceOnly: false }));
  });

  it('bounds the label and every entry so a malformed entry cannot flood a narrative', () => {
    const result = readReportTechnologies([device('x'.repeat(5000))]);
    expect(result.status).toBe('named');
    if (result.status !== 'named') return;
    expect(result.label.length).toBeLessThanOrEqual(120);
    expect(result.entries[0].product?.length).toBeLessThanOrEqual(120);
  });

  it('keeps at most ten entries to match against datasets', () => {
    const result = readReportTechnologies(Array.from({ length: 25 }, (_, i) => device(`P${i}`)));
    expect(result.status === 'named' && result.entries).toHaveLength(10);
  });

  it('is not device-only when more entries were named than can be matched, so no dataset match was hidden', () => {
    const result = readReportTechnologies(Array.from({ length: 11 }, (_, i) => device(`P${i}`)));
    expect(result.status === 'named' && result.deviceOnly).toBe(false);
  });

  it('stays device-only at exactly the matchable limit', () => {
    const result = readReportTechnologies(Array.from({ length: 10 }, (_, i) => device(`P${i}`)));
    expect(result.status === 'named' && result.deviceOnly).toBe(true);
  });

  it.each([[2], ['2'], [0], ['v1']])(
    'reads a list written as technologies_version %p as not assessed, because its kinds may mean something else',
    (version) => {
      expect(readReportTechnologies([device('RUGGEDCOM APE1808')], version)).toEqual({
        status: 'not_assessed',
      });
    }
  );

  it.each([[undefined], [null], [1], ['1']])(
    'reads a list written as technologies_version %p',
    (version) => {
      expect(readReportTechnologies([device('RUGGEDCOM APE1808')], version).status).toBe('named');
    }
  );
});
