/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StepHandlerContext } from '@kbn/workflows-extensions/server';
import { KibanaApiCallError } from '@kbn/workflows-extensions/server';
import type { RuleResponse } from '../../../../common/api/detection_engine/model/rule_schema';
import { REVIEW_RULE_INSTALLATION_URL } from '../../../../common/api/detection_engine/prebuilt_rules/urls';
import { DETECTION_ENGINE_RULES_URL_FIND } from '../../../../common/constants';
import type { findCoverageCandidatesInputSchema } from '../../../../common/workflows/step_types/find_coverage_candidates_step/find_coverage_candidates_step_common';
import { findCoverageCandidatesStepDefinition } from './find_coverage_candidates_step';

type Context = StepHandlerContext<typeof findCoverageCandidatesInputSchema>;

const rule = (fields: Partial<RuleResponse>): RuleResponse =>
  ({
    id: 'so-id',
    rule_id: 'rule-id',
    name: 'Rule',
    enabled: false,
    version: 1,
    description: 'Detects something.',
    type: 'query',
    query: 'process.name: x',
    index: ['logs-*'],
    threat: [],
    related_integrations: [],
    ...fields,
  }) as RuleResponse;

const smb = rule({ rule_id: 'smb', name: 'SMB Admin Share Access', enabled: true });
const installableSmb = rule({
  rule_id: 'smb-prebuilt',
  name: 'Lateral Movement via SMB Admin Shares',
  description: 'x'.repeat(1200),
  query: 'y'.repeat(4500),
  language: 'kuery',
  filters: [{ query: { match_phrase: { 'event.module': 'system' } } }],
} as Partial<RuleResponse>);
const unrelated = rule({ rule_id: 'dns', name: 'DNS Tunneling' });

type Read = (page: number) => { rules: RuleResponse[]; total: number };

const idsIn = (filter = ''): string[] | undefined =>
  /(ruleId|rule_id): \(/.test(filter)
    ? [...filter.matchAll(/"([^"]+)"/g)].map(([, id]) => id)
    : undefined;

describe('findCoverageCandidatesStepDefinition', () => {
  let callKibanaApi: jest.Mock;
  const run = (input: Context['input']) =>
    findCoverageCandidatesStepDefinition.handler({
      input,
      contextManager: { callKibanaApi },
    } as unknown as Context);
  const pageOf = (rules: RuleResponse[], total = rules.length) => ({ rules, total });
  const all =
    (rules: RuleResponse[]): Read =>
    () =>
      pageOf(rules);

  /** Serves both routes; a filter by rule ids gets those rules back, as the routes do. */
  const serve = (installed: Read, installable: Read) => {
    const known = new Map<string, RuleResponse>();
    callKibanaApi.mockImplementation(async ({ path, query, body }) => {
      const isFind = path === DETECTION_ENGINE_RULES_URL_FIND;
      const filter: string = isFind ? query.filter : body.filter?.term;
      const ids = idsIn(filter);
      const page = ids
        ? pageOf(ids.flatMap((id) => known.get(id) ?? []))
        : (isFind ? installed : installable)(isFind ? query.page : body.page);
      page.rules.forEach((r) => known.set(r.rule_id, r));
      return {
        status: 200,
        headers: {},
        body: isFind ? { data: page.rules, total: page.total } : page,
      };
    });
  };
  const callsTo = (path: string, byIds = false) =>
    callKibanaApi.mock.calls
      .map(([params]) => params)
      .filter(
        ({ path: called, query, body }) =>
          called === path &&
          Boolean(
            idsIn(path === DETECTION_ENGINE_RULES_URL_FIND ? query.filter : body.filter?.term)
          ) === byIds
      );

  beforeEach(() => {
    callKibanaApi = jest.fn();
    serve(all([smb, unrelated]), all([installableSmb, unrelated]));
  });

  it('returns the best scored installed rules, then the best installable ones', async () => {
    const result = await run({ phrases: ['admin share'], word: 'SMB', limit: 8 });

    expect(result.output).toEqual({
      candidates: [
        expect.objectContaining({ rule_id: 'smb', installed: true, id: 'so-id', enabled: true }),
        expect.objectContaining({ rule_id: 'smb-prebuilt', installed: false }),
      ],
      installed_total: 1,
      installable_total: 1,
    });
    const [, installable] = result.output?.candidates ?? [];
    expect(installable).not.toHaveProperty('id');
    expect(installable.description.length).toBe(1001);
    expect(installable.query?.length).toBe(4001);
    expect(installable.query?.endsWith('…')).toBe(true);
    expect(installable).toMatchObject({
      type: 'query',
      language: 'kuery',
      filters: '[{"query":{"match_phrase":{"event.module":"system"}}}]',
    });
    expect(installable.score).toBeGreaterThan(0);
  });

  it('reads only the rules the filters return, then the whole best rules by id', async () => {
    await run({ techniques: ['T1021.002'], word: 'SMB', limit: 8 });

    const [find] = callsTo(DETECTION_ENGINE_RULES_URL_FIND);
    expect(find.query.filter).toContain('alert.attributes.name: (*smb*)');
    expect(find.query.filter).toContain(
      'alert.attributes.params.description: (*smb* OR *SMB* OR *Smb*)'
    );
    const [review] = callsTo(REVIEW_RULE_INSTALLATION_URL);
    expect(review.body.filter.term).toContain(
      'security-rule.threat.technique.subtechnique.id: ("T1021.002")'
    );
    expect(callsTo(DETECTION_ENGINE_RULES_URL_FIND, true)[0].query).toMatchObject({
      filter: 'alert.attributes.params.ruleId: ("smb")',
      per_page: 1,
    });
    expect(callsTo(REVIEW_RULE_INSTALLATION_URL, true)[0].body.filter.term).toBe(
      'security-rule.rule_id: ("smb-prebuilt")'
    );
  });

  // A filter scores every hit the same, so without a sort pages can overlap and skip rules.
  it('pages both lists in a stable order', async () => {
    await run({ techniques: ['T1021.002'], word: 'SMB', limit: 8 });

    expect(callsTo(DETECTION_ENGINE_RULES_URL_FIND)[0].query).toMatchObject({
      sort_field: 'name',
      sort_order: 'asc',
    });
    expect(callsTo(REVIEW_RULE_INSTALLATION_URL)[0].body.sort).toEqual([
      { field: 'name', order: 'asc' },
    ]);
  });

  it('sends what each rule type matches on besides its query', async () => {
    const threshold = rule({
      rule_id: 'smb-threshold',
      name: 'SMB Brute Force',
      type: 'threshold',
      threshold: { field: ['source.ip'], value: 100 },
    } as Partial<RuleResponse>);
    const ml = rule({
      rule_id: 'smb-ml',
      name: 'Unusual SMB Activity',
      type: 'machine_learning',
      query: undefined,
      machine_learning_job_id: ['smb_rare'],
      anomaly_threshold: 75,
    } as Partial<RuleResponse>);
    serve(all([]), all([threshold, ml, unrelated]));

    const { output } = await run({ word: 'SMB', limit: 8 });

    const byId = Object.fromEntries((output?.candidates ?? []).map((c) => [c.rule_id, c]));
    expect(byId['smb-threshold'].conditions).toBe(
      '{"threshold":{"field":["source.ip"],"value":100}}'
    );
    expect(byId['smb-ml'].conditions).toBe(
      '{"machine_learning_job_id":["smb_rare"],"anomaly_threshold":75}'
    );
    expect(byId['smb-ml'].query).toBeUndefined();
  });

  it('counts a rule a page shift returned twice once', async () => {
    serve(all([]), (page) =>
      pageOf(page === 1 ? [installableSmb] : [installableSmb, unrelated], 3)
    );

    const { output } = await run({ word: 'SMB', limit: 8 });

    expect(output?.candidates.map(({ rule_id: id }) => id)).toEqual(['smb-prebuilt']);
    expect(output?.installable_total).toBe(1);
  });

  it('fails rather than score a list it could not read whole', async () => {
    serve(() => pageOf([smb], 50_000), all([installableSmb]));

    await expect(run({ word: 'SMB', limit: 8 })).rejects.toThrow('too many to score');
    expect(callsTo(DETECTION_ENGINE_RULES_URL_FIND)).toHaveLength(40);
  });

  it('reads every page of both lists, one request at a time', async () => {
    serve(
      (page) => pageOf(page === 1 ? [smb] : [], 1),
      (page) => pageOf(page < 3 ? [installableSmb] : [unrelated], 3)
    );

    await run({ word: 'SMB', limit: 8 });

    const reviews = callsTo(REVIEW_RULE_INSTALLATION_URL);
    expect(reviews.map(({ body }) => body.page)).toEqual([1, 2, 3]);
    expect(reviews[0].body).toMatchObject({ per_page: 500 });
  });

  it('caps each list at the limit and reads only those rules whole', async () => {
    const many = Array.from({ length: 5 }, (_, i) =>
      rule({ rule_id: `smb-${i}`, name: `SMB rule ${i}` })
    );
    serve(all([]), all(many));

    const result = await run({ word: 'SMB', limit: 2 });

    expect(result.output?.candidates).toHaveLength(2);
    expect(result.output?.installable_total).toBe(5);
    expect(idsIn(callsTo(REVIEW_RULE_INSTALLATION_URL, true)[0].body.filter.term)).toHaveLength(2);
  });

  it('skips a best rule deleted before it was read whole', async () => {
    serve(all([smb]), all([]));
    const respond = callKibanaApi.getMockImplementation();
    callKibanaApi.mockImplementation(async (params) =>
      idsIn(params.query?.filter)
        ? { status: 200, headers: {}, body: { data: [], total: 0 } }
        : respond?.(params)
    );

    const { output } = await run({ word: 'SMB', limit: 8 });

    expect(output?.candidates).toEqual([]);
    expect(output?.installed_total).toBe(1);
  });

  it('fails for a gap without terms, so an empty list never reads as no coverage', async () => {
    await expect(run({ phrases: ['suspicious process'], limit: 8 })).rejects.toThrow(
      'no search terms'
    );
    expect(callKibanaApi).not.toHaveBeenCalled();
  });

  it('retries a busy prebuilt route', async () => {
    const busy = new KibanaApiCallError({
      status: 429,
      body: {},
      headers: {},
      message: 'Too Many Requests',
    });
    const respond = callKibanaApi.getMockImplementation();
    let refused = false;
    callKibanaApi.mockImplementation(async (params) => {
      if (params.path === REVIEW_RULE_INSTALLATION_URL && !refused) {
        refused = true;
        throw busy;
      }
      return respond?.(params);
    });

    const result = await run({ word: 'SMB', limit: 8 });

    expect(result.output?.installable_total).toBe(1);
  });

  it('fails the step when a read fails', async () => {
    callKibanaApi.mockRejectedValueOnce(
      new KibanaApiCallError({ status: 403, body: {}, headers: {}, message: 'forbidden' })
    );
    await expect(run({ word: 'SMB', limit: 8 })).rejects.toThrow(
      'Failed to find coverage candidates'
    );
  });
});
