/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TechnologyApplicabilityInput } from './decide_technology_applicability';
import {
  countTechnologyDatasetMatches,
  curatedNetworkDatasets,
  curatedOtDatasets,
  decideTechnologyApplicability,
  decideTechnologyApplicabilityPreSearch,
  isGenericDataset,
} from './decide_technology_applicability';

/** Every condition holds: a device-only report, first scheduled hunt, a plain data-stream environment. */
const noDataInput = (): TechnologyApplicabilityInput => ({
  report: {
    technologies: {
      status: 'named',
      label: 'Siemens RUGGEDCOM APE1808',
      deviceOnly: true,
      hasNetworkAppliance: false,
      entries: [{ vendor: 'Siemens', product: 'RUGGEDCOM APE1808' }],
    },
    categories: ['vulnerability', 'ot-ics'],
    hasTechniqueIds: false,
    huntedBefore: false,
  },
  trigger: 'scheduled',
  callerSuppliedInputs: false,
  ioc: { hitIndexCount: 0, searched: true, gapReasons: [] },
  environment: {
    scopeOk: true,
    crossProjectSearch: false,
    remoteEntry: false,
    plainIndexCount: 0,
    aliasCount: 0,
    droppedPatternCount: 0,
    unparsedDataStreamCount: 0,
    datasetCount: 2,
    genericDatasetCount: 0,
    otDatasets: [],
    networkDatasets: [],
  },
  reportMatchCount: 0,
  datasetMatch: 'named_nothing',
});

describe('decideTechnologyApplicability', () => {
  it('returns no_data when every condition holds, naming the technology and what was checked', () => {
    const result = decideTechnologyApplicability(noDataInput());

    expect(result).toEqual({
      outcome: 'no_data',
      technology: 'Siemens RUGGEDCOM APE1808',
      checked: [
        'IOC Hunt found no match in any index',
        "no dataset matched the report's vendor or product",
        'none of the 2 datasets in the default data view is OT or IoT telemetry',
        'the dataset-match model named no dataset',
      ],
    });
  });

  it('says so when IOC Hunt had no indicator to search, rather than claiming a search', () => {
    const input = noDataInput();
    input.ioc.searched = false;
    const result = decideTechnologyApplicability(input);
    expect(result.outcome === 'no_data' && result.checked[0]).toBe(
      'the report had no indicator for IOC Hunt to search'
    );
  });

  it('says one dataset in the singular', () => {
    const input = noDataInput();
    input.environment.datasetCount = 1;
    const result = decideTechnologyApplicability(input);
    expect(result.outcome === 'no_data' && result.checked[2]).toBe(
      'none of the 1 dataset in the default data view is OT or IoT telemetry'
    );
  });

  it('names network telemetry among what was checked for a report with a network appliance', () => {
    const input = noDataInput();
    if (input.report.technologies.status === 'named') {
      input.report.technologies.hasNetworkAppliance = true;
    }
    const result = decideTechnologyApplicability(input);
    expect(result.outcome === 'no_data' && result.checked[2]).toBe(
      'none of the 2 datasets in the default data view is OT, IoT or network telemetry'
    );
  });

  describe('each condition flipped alone never gives no_data', () => {
    const cases: Array<
      [string, (input: TechnologyApplicabilityInput) => void, 'applicable' | 'unknown']
    > = [
      [
        'field not assessed',
        (i) => {
          i.report.technologies = { status: 'not_assessed' };
        },
        'unknown',
      ],
      [
        'assessed, none named',
        (i) => {
          i.report.technologies = { status: 'none_named' };
        },
        'unknown',
      ],
      [
        'a non-device entry beside the device',
        (i) => {
          i.report.technologies = {
            status: 'named',
            label: 'X',
            deviceOnly: false,
            hasNetworkAppliance: false,
            entries: [],
          };
        },
        'unknown',
      ],
      [
        'a technique id on the report alone',
        (i) => {
          i.report.hasTechniqueIds = true;
        },
        'unknown',
      ],
      ...[
        'apt',
        'nation-state',
        'malware',
        'ransomware',
        'cybercrime',
        'phishing',
        'insider-threat',
        'data-breach',
        'zero-day',
        'supply-chain',
        'financial',
        'cloud-security',
      ].map((category): [string, (input: TechnologyApplicabilityInput) => void, 'unknown'] => [
        `the category ${category} beside an advisory category`,
        (i) => {
          i.report.categories = ['ot-ics', category];
        },
        'unknown',
      ]),
      [
        'a category this build does not know',
        (i) => {
          i.report.categories = ['ot-ics', 'some-future-category'];
        },
        'unknown',
      ],
      [
        'no category at all',
        (i) => {
          i.report.categories = [];
        },
        'unknown',
      ],
      [
        'the caller supplied inputs of its own',
        (i) => {
          i.callerSuppliedInputs = true;
        },
        'unknown',
      ],
      [
        'IOC Hunt left a gap of any reason',
        (i) => {
          i.ioc.gapReasons = ['index_not_searched'];
        },
        'unknown',
      ],
      [
        'a data stream discovery cannot name a dataset for',
        (i) => {
          i.environment.unparsedDataStreamCount = 1;
        },
        'unknown',
      ],
      [
        'a generic log dataset',
        (i) => {
          i.environment.genericDatasetCount = 1;
        },
        'unknown',
      ],
      [
        'network telemetry present for a report with a network appliance',
        (i) => {
          i.environment.networkDatasets = ['zeek.conn'];
          if (i.report.technologies.status === 'named') {
            i.report.technologies.hasNetworkAppliance = true;
          }
        },
        'applicable',
      ],
      [
        'manual trigger',
        (i) => {
          i.trigger = 'manual';
        },
        'unknown',
      ],
      [
        'hunt history present',
        (i) => {
          i.report.huntedBefore = true;
        },
        'unknown',
      ],
      [
        'an IOC hit',
        (i) => {
          i.ioc.hitIndexCount = 1;
        },
        'applicable',
      ],
      [
        'IOC search partial',
        (i) => {
          i.ioc.gapReasons = ['search_partial'];
        },
        'unknown',
      ],
      [
        'an index went away during the IOC search',
        (i) => {
          i.ioc.gapReasons = ['index_unavailable'];
        },
        'unknown',
      ],
      [
        'search terms dropped for length',
        (i) => {
          i.ioc.gapReasons = ['input_truncated'];
        },
        'unknown',
      ],
      [
        'scope not ok',
        (i) => {
          i.environment.scopeOk = false;
        },
        'unknown',
      ],
      [
        'cross-project search on',
        (i) => {
          i.environment.crossProjectSearch = true;
        },
        'unknown',
      ],
      [
        'a remote entry in the universe',
        (i) => {
          i.environment.remoteEntry = true;
        },
        'unknown',
      ],
      [
        'a plain index in the universe',
        (i) => {
          i.environment.plainIndexCount = 1;
        },
        'unknown',
      ],
      [
        'an alias in the universe',
        (i) => {
          i.environment.aliasCount = 1;
        },
        'unknown',
      ],
      [
        'a dropped pattern',
        (i) => {
          i.environment.droppedPatternCount = 1;
        },
        'unknown',
      ],
      [
        'zero datasets',
        (i) => {
          i.environment.datasetCount = 0;
        },
        'unknown',
      ],
      [
        'more than 200 datasets',
        (i) => {
          i.environment.datasetCount = 201;
        },
        'unknown',
      ],
      [
        'a vendor or product dataset match',
        (i) => {
          i.reportMatchCount = 1;
        },
        'applicable',
      ],
      [
        'a curated OT dataset',
        (i) => {
          i.environment.otDatasets = ['claroty_ctd.alert'];
        },
        'applicable',
      ],
      [
        'model not called',
        (i) => {
          i.datasetMatch = 'not_called';
        },
        'unknown',
      ],
      [
        'model failed',
        (i) => {
          i.datasetMatch = 'failed';
        },
        'unknown',
      ],
      [
        'model matched a dataset',
        (i) => {
          i.datasetMatch = 'matched';
        },
        'applicable',
      ],
      [
        'model named a dataset the code dropped',
        (i) => {
          i.datasetMatch = 'named_unusable';
        },
        'unknown',
      ],
      [
        'model had no datasets to choose from',
        (i) => {
          i.datasetMatch = 'no_datasets';
        },
        'unknown',
      ],
      [
        'an empty answer of unknown meaning',
        (i) => {
          i.datasetMatch = 'unclear';
        },
        'unknown',
      ],
    ];

    it.each(cases)('%s', (_label, mutate, expected) => {
      const input = noDataInput();
      mutate(input);
      const result = decideTechnologyApplicability(input);
      expect(result.outcome).toBe(expected);
      expect(result.outcome).not.toBe('no_data');
    });

    it('gives a reason when the outcome is unknown', () => {
      const input = noDataInput();
      input.trigger = 'manual';
      const result = decideTechnologyApplicability(input);
      expect(result).toEqual({ outcome: 'unknown', why: expect.stringMatching(/manual/i) });
    });
  });

  it.each([[1], [200]])('boundaries: exactly %d datasets still give no_data', (datasetCount) => {
    const input = noDataInput();
    input.environment.datasetCount = datasetCount;
    expect(decideTechnologyApplicability(input).outcome).toBe('no_data');
  });

  it.each([
    [['vulnerability']],
    [['iot-ot']],
    [['iot']],
    [['ot-ics']],
    [['vulnerability', 'iot-ot', 'ot-ics', 'iot']],
    [['vulnerability', 'ot-ics', 'iot-ot', 'general']],
    [['ot-ics', 'iot-ot', 'vulnerability', 'government-policy', 'general']],
  ])('skips for the advisory categories %p', (categories) => {
    const input = noDataInput();
    input.report.categories = categories;
    expect(decideTechnologyApplicability(input).outcome).toBe('no_data');
  });

  it('does not use network telemetry to speak for an OT device', () => {
    const input = noDataInput();
    input.environment.networkDatasets = ['zeek.conn'];
    expect(decideTechnologyApplicability(input).outcome).toBe('no_data');
  });
});

describe('curatedOtDatasets', () => {
  const dataset = (name: string) => ({
    dataset: name,
    vendor: name.split(/[.-]/)[0],
    index_pattern: `logs-${name}-*`,
    data_streams: [`logs-${name}-default`],
    search_patterns: [`logs-${name}-*`],
  });

  it.each([
    ['claroty_ctd.alert'],
    ['claroty_xdome.alert'],
    ['nozomi_networks.alert'],
    ['dragos.notification'],
    ['armis.alert'],
    ['zeek.modbus'],
    ['zeek.dnp3'],
    ['zeek.s7comm'],
    ['zeek.bacnet'],
    ['zeek.enip'],
    ['zeek.iec104'],
    ['zeek.modbus-prod'],
  ])('names %s as OT or IoT telemetry', (name) => {
    expect(curatedOtDatasets([dataset(name)])).toEqual([name]);
  });

  it.each([['windows.sysmon_operational'], ['aws.cloudtrail'], ['zeek.dns'], ['zeek.modbusx']])(
    'does not name %s as OT or IoT telemetry',
    (name) => {
      expect(curatedOtDatasets([dataset(name)])).toEqual([]);
    }
  );

  it('names nothing for an environment of endpoint and cloud datasets', () => {
    expect(
      curatedOtDatasets([dataset('endpoint.events.process'), dataset('aws.cloudtrail')])
    ).toEqual([]);
  });
});

describe('curatedNetworkDatasets', () => {
  const dataset = (name: string) => ({
    dataset: name,
    vendor: name.split(/[.-]/)[0],
    index_pattern: `logs-${name}-*`,
    data_streams: [`logs-${name}-default`],
    search_patterns: [`logs-${name}-*`],
  });

  it('names the network sensor datasets and leaves OT protocols to the OT list', () => {
    expect(
      curatedNetworkDatasets([
        dataset('zeek.conn'),
        dataset('suricata.eve'),
        dataset('network_traffic.flow'),
        dataset('zeek.modbus'),
        dataset('aws.cloudtrail'),
      ])
    ).toEqual(['zeek.conn', 'suricata.eve', 'network_traffic.flow']);
  });
});

describe('isGenericDataset', () => {
  const dataset = (name: string) => ({
    dataset: name,
    vendor: name.split(/[.-]/)[0],
    index_pattern: `logs-${name}-*`,
    data_streams: [`logs-${name}-default`],
    search_patterns: [`logs-${name}-*`],
  });

  it.each([
    ['generic'],
    ['udp.generic'],
    ['tcp.generic'],
    ['filestream.generic'],
    ['log.log'],
    ['udp.generic-prod'],
    ['generic-prod-eu'],
  ])('reads %s as generic logs', (name) => {
    expect(isGenericDataset(dataset(name))).toBe(true);
  });

  it.each([['my_dataset'], ['siem'], ['app-logs']])(
    'reads %s, a name no integration package gives, as a custom dataset',
    (name) => {
      expect(isGenericDataset(dataset(name))).toBe(true);
    }
  );

  it.each([['endpoint.events.process'], ['system.auth'], ['aws.cloudtrail'], ['fortinet.log']])(
    'does not read %s as generic logs',
    (name) => {
      expect(isGenericDataset(dataset(name))).toBe(false);
    }
  );
});

describe('a dataset-match answer that saw only part of the input', () => {
  it('keeps applicability unknown', () => {
    const decision = decideTechnologyApplicability({
      ...noDataInput(),
      datasetMatch: 'input_truncated',
    });
    expect(decision).toEqual({
      outcome: 'unknown',
      why: 'the dataset-match model saw only part of the report',
    });
  });
});

describe('countTechnologyDatasetMatches', () => {
  const dataset = (name: string) => ({
    dataset: name,
    vendor: name.split(/[.-]/)[0],
    index_pattern: `logs-${name}-*`,
    data_streams: [`logs-${name}-default`],
    search_patterns: [`logs-${name}-*`],
  });
  const named = (...entries: Array<{ vendor?: string; product?: string }>) => ({
    status: 'named' as const,
    label: 'x',
    deviceOnly: true,
    hasNetworkAppliance: true,
    entries,
  });

  it('counts the datasets a technology vendor matches, as the vulnerability vendor already does', () => {
    expect(
      countTechnologyDatasetMatches(named({ vendor: 'Fortinet', product: 'FortiOS' }), [
        dataset('fortinet_fortigate.log'),
        dataset('aws.cloudtrail'),
      ])
    ).toBe(1);
  });

  it('adds up the matches of every entry', () => {
    expect(
      countTechnologyDatasetMatches(named({ vendor: 'Fortinet' }, { vendor: 'Cisco' }), [
        dataset('fortinet_fortigate.log'),
        dataset('cisco_asa.log'),
      ])
    ).toBe(2);
  });

  it('counts nothing for a report with no named technology or no vendor to match', () => {
    const datasets = [dataset('fortinet_fortigate.log')];
    expect(countTechnologyDatasetMatches({ status: 'not_assessed' }, datasets)).toBe(0);
    expect(countTechnologyDatasetMatches(named({}), datasets)).toBe(0);
  });
});

describe('decideTechnologyApplicabilityPreSearch', () => {
  const { ioc: _ioc, datasetMatch: _datasetMatch, ...preSearchOf } = noDataInput();

  /** Every way the cheap conditions can fail, so the entry point is checked against the full decision. */
  const variants: Array<
    [string, (input: TechnologyApplicabilityInput) => TechnologyApplicabilityInput]
  > = [
    ['no change', (input) => input],
    ['a manual run', (input) => ({ ...input, trigger: 'manual' })],
    ['caller inputs', (input) => ({ ...input, callerSuppliedInputs: true })],
    ['already hunted', (input) => ({ ...input, report: { ...input.report, huntedBefore: true } })],
    [
      'technique ids',
      (input) => ({ ...input, report: { ...input.report, hasTechniqueIds: true } }),
    ],
    ['no categories', (input) => ({ ...input, report: { ...input.report, categories: [] } })],
    [
      'a plain index',
      (input) => ({ ...input, environment: { ...input.environment, plainIndexCount: 1 } }),
    ],
    [
      'a remote entry',
      (input) => ({ ...input, environment: { ...input.environment, remoteEntry: true } }),
    ],
    [
      'a generic dataset',
      (input) => ({ ...input, environment: { ...input.environment, genericDatasetCount: 1 } }),
    ],
    [
      'no datasets',
      (input) => ({ ...input, environment: { ...input.environment, datasetCount: 0 } }),
    ],
    ['a vendor match', (input) => ({ ...input, reportMatchCount: 1 })],
    [
      'an OT dataset',
      (input) => ({
        ...input,
        environment: { ...input.environment, otDatasets: ['claroty.ctd'] },
      }),
    ],
  ];

  it('asks for the search when every cheap condition holds', () => {
    expect(decideTechnologyApplicabilityPreSearch(preSearchOf)).toEqual({
      outcome: 'search_needed',
    });
  });

  it('settles a report the cheap conditions rule out, and says why', () => {
    expect(decideTechnologyApplicabilityPreSearch({ ...preSearchOf, trigger: 'manual' })).toEqual({
      outcome: 'unknown',
      why: 'manual run',
    });
    expect(decideTechnologyApplicabilityPreSearch({ ...preSearchOf, reportMatchCount: 1 })).toEqual(
      { outcome: 'applicable', basis: "a dataset matched the report's vendor or product" }
    );
  });

  it.each(variants)(
    'agrees with the full decision on whether a search can end in no_data: %s',
    (_name, change) => {
      const full = change(noDataInput());
      const { ioc, datasetMatch, ...preSearch } = full;
      const early = decideTechnologyApplicabilityPreSearch(preSearch);
      const decisions = [
        decideTechnologyApplicability(full),
        decideTechnologyApplicability({ ...full, ioc: { ...ioc, hitIndexCount: 1 } }),
        decideTechnologyApplicability({ ...full, ioc: { ...ioc, gapReasons: ['search_partial'] } }),
        decideTechnologyApplicability({ ...full, datasetMatch: 'matched' }),
        decideTechnologyApplicability({ ...full, datasetMatch: 'failed' }),
      ];

      // The full decision can reach no_data only when the early one asked for the search.
      if (early.outcome !== 'search_needed') {
        expect(decisions.map(({ outcome }) => outcome)).not.toContain('no_data');
      }
      // And when it asked, the all-clear inputs do reach no_data, so the search is never wasted.
      if (early.outcome === 'search_needed') {
        expect(decisions[0].outcome).toBe('no_data');
      }
    }
  );
});
