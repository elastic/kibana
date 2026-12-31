/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { emptyHuntForThreatResult } from '../tier1/hunt_for_threat';
import {
  buildIocGateInput,
  buildPreSearchGateInput,
  datasetMatchAnswerOf,
} from './evaluate_technology_gate';
import type { PreSearchGateParams } from './evaluate_technology_gate';
import type { ReportTechnologies } from './report_technologies';

const named: ReportTechnologies = {
  status: 'named',
  label: 'Siemens RUGGEDCOM APE1808',
  deviceOnly: true,
  hasNetworkAppliance: false,
  entries: [{ vendor: 'Siemens', product: 'RUGGEDCOM APE1808' }],
};

const dataset = (name: string, vendor: string) => ({
  index_pattern: `logs-${name}-*`,
  dataset: name,
  vendor,
  data_streams: [`logs-${name}-default`],
  search_patterns: [`logs-${name}-*`],
});

const reportContext: PreSearchGateParams['reportContext'] = {
  technologies: named,
  categories: ['vulnerability'],
  text: 'advisory text',
  has_technique_behaviors: false,
  adversary_activity: 'potential',
  has_deferred_iocs: false,
  hunted_before: false,
};

const scope: PreSearchGateParams['scope'] = {
  status: 'ok',
  visibility: {
    plain_index_count: 0,
    alias_count: 0,
    remote_entry: false,
    unparsed_data_stream_count: 0,
  },
  discovered: [dataset('okta.system', 'okta'), dataset('zeek.dns', 'zeek')],
  report_matches: [],
};

const params: PreSearchGateParams = {
  reportContext,
  techniques: [] as string[],
  trigger: 'scheduled' as const,
  callerSuppliedInputs: false,
  crossProjectSearch: false,
  scope,
  scopeGapCount: 0,
};

describe('buildPreSearchGateInput', () => {
  it('reads the report, the trigger and the environment the decision asks for', () => {
    expect(buildPreSearchGateInput(params)).toEqual({
      report: {
        technologies: named,
        categories: ['vulnerability'],
        mayDescribeAttack: false,
        textLength: 13,
        hasDeferredIocs: false,
        huntedBefore: false,
      },
      trigger: 'scheduled',
      callerSuppliedInputs: false,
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
        networkDatasets: ['zeek.dns'],
      },
      reportMatchCount: 0,
    });
  });

  it('treats a report without a loaded context as already hunted and not assessed', () => {
    const { report } = buildPreSearchGateInput({ ...params, reportContext: null });

    expect(report).toEqual({
      technologies: { status: 'not_assessed' },
      categories: [],
      mayDescribeAttack: true,
      textLength: 0,
      hasDeferredIocs: false,
      huntedBefore: true,
    });
  });

  describe('mayDescribeAttack', () => {
    it.each([
      [undefined, false, true],
      ['potential', false, false],
      ['observed', false, true],
      [undefined, true, true],
      ['potential', true, true],
      ['observed', true, true],
    ] as const)(
      'with activity %s and a behavior mapped to ATT&CK %s, is %s',
      (activity, mapped, expected) => {
        const { report } = buildPreSearchGateInput({
          ...params,
          reportContext: {
            ...reportContext,
            has_technique_behaviors: mapped,
            adversary_activity: activity,
          },
        });
        expect(report.mayDescribeAttack).toBe(expected);
      }
    );

    it('is true when the run hunts techniques, whatever enrich answered', () => {
      const { report } = buildPreSearchGateInput({
        ...params,
        techniques: ['T1190'],
      });
      expect(report.mayDescribeAttack).toBe(true);
    });
  });

  it.each([
    ['missing', undefined, 0],
    ['only whitespace', ' \n '.repeat(500), 0],
    ['padded with whitespace', '  advisory \n', 8],
  ])('measures a report text that is %s', (_label, text, expected) => {
    const { report } = buildPreSearchGateInput({
      ...params,
      reportContext: { ...reportContext, text },
    });
    expect(report.textLength).toBe(expected);
  });

  it('passes on that the report has indicators no model has reviewed yet', () => {
    expect(
      buildPreSearchGateInput({
        ...params,
        reportContext: { ...reportContext, has_deferred_iocs: true },
      }).report.hasDeferredIocs
    ).toBe(true);
  });

  it('adds the scope patterns and the datasets the technology matches to the match count', () => {
    const matched = buildPreSearchGateInput({
      ...params,
      scope: {
        ...scope,
        report_matches: ['logs-siemens.ruggedcom-*'],
        discovered: [...scope.discovered, dataset('siemens.ruggedcom', 'siemens')],
      },
    });

    expect(matched.reportMatchCount).toBeGreaterThanOrEqual(2);
  });

  it('does not trust a scope without visibility', () => {
    const { environment } = buildPreSearchGateInput({
      ...params,
      scope: { ...scope, visibility: undefined },
    });

    expect(environment).toMatchObject({
      scopeOk: false,
      remoteEntry: true,
      plainIndexCount: 0,
      aliasCount: 0,
      unparsedDataStreamCount: 0,
    });
  });
});

describe('buildIocGateInput', () => {
  const tier1 = (overrides: Record<string, unknown> = {}) => ({
    ...emptyHuntForThreatResult('no_environment_hits', [], [], { from: 'a', to: 'b' }, ''),
    searched_ioc_count: 3,
    ...overrides,
  });

  it('reports a search that found nothing and recorded no gap', () => {
    expect(buildIocGateInput(tier1(), [])).toEqual({
      hitIndexCount: 0,
      searched: true,
      gapReasons: [],
    });
  });

  it('counts a confirmed hit as one index even when no index was listed', () => {
    expect(buildIocGateInput(tier1({ has_confirmed_hit: true }), []).hitIndexCount).toBe(1);
  });

  it('joins the gaps IOC Hunt and the input bounds recorded', () => {
    expect(
      buildIocGateInput(tier1({ incomplete: [{ reason: 'search_partial', detail: 'x' }] }), [
        'input_truncated',
      ]).gapReasons
    ).toEqual(['search_partial', 'input_truncated']);
  });
});

describe('datasetMatchAnswerOf', () => {
  it('reads an absent match as not called', () => {
    expect(datasetMatchAnswerOf({})).toBe('not_called');
  });

  it('passes a matched or failed call through', () => {
    expect(datasetMatchAnswerOf({ dataset_match: { status: 'matched' } })).toBe('matched');
    expect(datasetMatchAnswerOf({ dataset_match: { status: 'failed' } })).toBe('failed');
  });

  it('reads an empty answer as what it meant, or as unclear', () => {
    expect(
      datasetMatchAnswerOf({ dataset_match: { status: 'empty' }, empty_answer: 'named_nothing' })
    ).toBe('named_nothing');
    expect(datasetMatchAnswerOf({ dataset_match: { status: 'empty' } })).toBe('unclear');
  });
});
