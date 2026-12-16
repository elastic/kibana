/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TechnologyApplicabilityInput } from './decide_technology_applicability';
import {
  curatedOtDatasets,
  decideTechnologyApplicability,
} from './decide_technology_applicability';

/** Every condition holds: a device-only report, first scheduled hunt, a plain data-stream environment. */
const noDataInput = (): TechnologyApplicabilityInput => ({
  report: {
    technologies: { status: 'named', label: 'Siemens RUGGEDCOM APE1808', deviceOnly: true },
    categories: ['vulnerability', 'ot-ics'],
    hasTechniqueIds: false,
    huntedBefore: false,
  },
  trigger: 'scheduled',
  ioc: { hitIndexCount: 0, gapReasons: [] },
  environment: {
    scopeOk: true,
    crossProjectSearch: false,
    remoteEntry: false,
    plainIndexCount: 0,
    aliasCount: 0,
    droppedPatternCount: 0,
    datasetCount: 2,
    otDatasets: [],
  },
  reportMatchCount: 0,
  datasetMatch: 'named_nothing',
});

describe('decideTechnologyApplicability', () => {
  it('returns no_data when every condition holds, naming the technology and what was checked', () => {
    const result = decideTechnologyApplicability(noDataInput());

    expect(result.outcome).toBe('no_data');
    if (result.outcome !== 'no_data') return;
    expect(result.technology).toBe('Siemens RUGGEDCOM APE1808');
    expect(result.checked.length).toBeGreaterThanOrEqual(4);
    expect(result.checked.join(' ')).toMatch(/IOC Hunt/);
    expect(result.checked.join(' ')).toMatch(/2 datasets/);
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
          i.report.technologies = { status: 'named', label: 'X', deviceOnly: false };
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
      [
        'the category apt alone',
        (i) => {
          i.report.categories = ['ot-ics', 'apt'];
        },
        'unknown',
      ],
      [
        'the category ransomware alone',
        (i) => {
          i.report.categories = ['ransomware'];
        },
        'unknown',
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

  it('boundaries: exactly 1 and exactly 200 datasets still give no_data', () => {
    for (const datasetCount of [1, 200]) {
      const input = noDataInput();
      input.environment.datasetCount = datasetCount;
      expect(decideTechnologyApplicability(input).outcome).toBe('no_data');
    }
  });

  it('tolerates category values it does not know and an empty category list', () => {
    for (const categories of [['some-future-category', 'ot-ics'], []]) {
      const input = noDataInput();
      input.report.categories = categories;
      expect(decideTechnologyApplicability(input).outcome).toBe('no_data');
    }
  });

  it('is still no_data when names the scope removes by policy are present and the report text is long', () => {
    // Neither is an input at all: policy-removed names never reach the decision, and the text length does not either.
    expect(decideTechnologyApplicability(noDataInput()).outcome).toBe('no_data');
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

  it('names the OT and IoT telemetry datasets present, by vendor or ICS protocol', () => {
    expect(
      curatedOtDatasets([
        dataset('claroty_ctd.alert'),
        dataset('nozomi_networks.alert'),
        dataset('dragos.notification'),
        dataset('armis.alert'),
        dataset('zeek.modbus'),
        dataset('zeek.dnp3'),
        dataset('windows.sysmon_operational'),
        dataset('aws.cloudtrail'),
        dataset('zeek.dns'),
      ])
    ).toEqual([
      'claroty_ctd.alert',
      'nozomi_networks.alert',
      'dragos.notification',
      'armis.alert',
      'zeek.modbus',
      'zeek.dnp3',
    ]);
  });

  it('names nothing for an environment of endpoint and cloud datasets', () => {
    expect(
      curatedOtDatasets([dataset('endpoint.events.process'), dataset('aws.cloudtrail')])
    ).toEqual([]);
  });
});
