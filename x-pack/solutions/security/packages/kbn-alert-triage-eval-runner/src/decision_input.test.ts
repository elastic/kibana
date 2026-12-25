/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildDecisionRequest, ENDPOINT_TOKEN_LIMIT, MAX_EXTRA_FIELDS } from './decision_input';
import type { DecisionOptions } from './decision_input';
import { DECISION_INSTRUCTIONS } from './decision_input_text';
import type { CorpusRecord } from '@kbn/alert-triage-testbed';
import { attackRecord } from './test_helpers';

const GUIDE = '### False positive analysis\n- Routine change windows.\n### Response\n- Reset.';
const base: DecisionOptions = { fields: 'analysis', redact: false, context: 'name' };

const record = (
  alert: Record<string, unknown>,
  rule: Partial<CorpusRecord['rule']> = {},
  id = 'a1'
): CorpusRecord => {
  const seed = attackRecord();
  return { ...seed, id, rule: { ...seed.rule, ...rule }, alert };
};

describe('buildDecisionRequest', () => {
  it('puts the definition once at the top, then the rule name, then numbered alerts', () => {
    const { input } = buildDecisionRequest(
      [record({ 'user.name': 'u1' }), record({ 'user.name': 'u2' }, {}, 'a2')],
      base
    );
    expect(input.startsWith(`Instructions: ${DECISION_INSTRUCTIONS}\nRule: `)).toBe(true);
    expect(input.split(DECISION_INSTRUCTIONS)).toHaveLength(2);
    expect(input).toContain('Alert 1:\n- user.name: u1');
    expect(input).toContain('Alert 2:\n- user.name: u2');
  });

  it('asks one choice question per alert, naming the alert it judges', () => {
    const { questions } = buildDecisionRequest([record({}), record({}, {}, 'a2')], base);
    expect(Object.keys(questions)).toEqual(['alert_1', 'alert_2']);
    expect(questions.alert_2.instructions).toContain('Alert 2 only');
    expect(Object.keys(questions.alert_2.choices as object)).toEqual([
      'true_positive',
      'false_positive',
    ]);
  });

  it('shows the integration fields only in the analysis_integration field set', () => {
    const alert = {
      'user.name': 'u',
      'okta.actor.alternate_id': 'x@example.com',
      'process.args': 'a b',
    };
    expect(buildDecisionRequest([record(alert)], base).input).not.toContain('okta.actor');
    const wide = buildDecisionRequest([record(alert)], { ...base, fields: 'analysis_integration' });
    expect(wide.input).toContain('- okta.actor.alternate_id: x@example.com');
    expect(wide.input).toContain('- process.args: a b');
  });

  it('cuts an extra value at 300 characters', () => {
    const { input } = buildDecisionRequest([record({ 'okta.long': 'v'.repeat(900) })], {
      ...base,
      fields: 'analysis_integration',
    });
    const line = input.split('\n').find((entry) => entry.startsWith('- okta.long')) ?? '';
    expect(line.replace('- okta.long: ', '')).toHaveLength(303);
  });

  it('keeps at most 40 extra fields per alert', () => {
    const alert = Object.fromEntries(
      Array.from({ length: 60 }, (_, index) => [`github.f${index}`, 'x'])
    );
    const { input } = buildDecisionRequest([record(alert)], {
      ...base,
      fields: 'analysis_integration',
    });
    expect(input.split('\n').filter((line) => line.startsWith('- github.'))).toHaveLength(
      MAX_EXTRA_FIELDS
    );
  });

  describe('redaction', () => {
    const alerts = [
      record({ 'user.name': 'alice', 'source.ip': '192.0.2.1', 'process.name': 'x.exe' }),
      record({ 'user.name': 'alice', 'source.ip': '192.0.2.2', 'process.name': 'x.exe' }, {}, 'a2'),
      record({ 'user.name': 'bob', 'source.ip': '192.0.2.1', 'process.name': 'x.exe' }, {}, 'a3'),
    ];

    it('replaces identifiers by placeholders that stay equal for equal values within a batch', () => {
      const { input } = buildDecisionRequest(alerts, { ...base, redact: true });
      expect(input).not.toMatch(/alice|bob|192\.0\.2/);
      const users = input.match(/- user\.name: (user_\d+)/g);
      expect(users).toEqual(['- user.name: user_1', '- user.name: user_1', '- user.name: user_2']);
      expect(input.match(/- source\.ip: (ip_\d+)/g)).toEqual([
        '- source.ip: ip_1',
        '- source.ip: ip_2',
        '- source.ip: ip_1',
      ]);
    });

    it('gives one value one placeholder even when it appears under two fields', () => {
      const { input } = buildDecisionRequest(
        [record({ 'source.ip': '192.0.2.9', 'destination.ip': '192.0.2.9' })],
        { ...base, redact: true }
      );
      expect(input).toContain('- source.ip: ip_1');
      expect(input).toContain('- destination.ip: ip_1');
    });

    it('leaves behaviour fields readable', () => {
      expect(buildDecisionRequest(alerts, { ...base, redact: true }).input).toContain(
        '- process.name: x.exe'
      );
    });

    it('shows the real values when redaction is off', () => {
      expect(buildDecisionRequest(alerts, base).input).toContain('alice');
    });
  });

  describe('rule context', () => {
    const rule = {
      description: 'DESC',
      query: 'QUERY',
      language: 'eql',
      falsePositives: ['FP'],
      investigationGuide: GUIDE,
      mitre: [{ tactic: 'Persistence', technique: 'Scheduled Task' }],
    };
    const build = (context: DecisionOptions['context']) =>
      buildDecisionRequest([record({}, rule)], { ...base, context });

    it('sends only the rule name by default, as the shipped input does', () => {
      const { input } = build('name');
      expect(input).not.toMatch(/DESC|QUERY|FP|Routine|MITRE/);
    });

    it('adds description and MITRE, then the query, the false positives or the guide section', () => {
      expect(build('product').input).toContain('Rule description: DESC');
      expect(build('product').input).toContain('MITRE ATT&CK: Persistence / Scheduled Task');
      expect(build('product').input).not.toContain('QUERY');
      expect(build('query').input).toContain('Rule query (eql): QUERY');
      expect(build('false_positives').input).toContain('Known false positives: FP');
      expect(build('guide').input).toContain('Routine change windows');
      expect(build('guide').input).not.toContain('Reset.');
      expect(build('guide').input).not.toContain('Known false positives');
    });

    it('names typical attack and normal patterns for each tactic of the rule, on top of the product context', () => {
      const withTactics = (tactics: string[]) =>
        buildDecisionRequest(
          [record({}, { mitre: tactics.map((tactic) => ({ tactic, technique: 'T' })) })],
          { ...base, context: 'criteria' }
        );
      const one = withTactics(['Persistence']);
      expect(one.input).toContain('Rule description:');
      expect(one.input).toContain('Typical of an attack (Persistence):');
      expect(one.input).toContain('Typical of normal operation (Persistence):');
      expect(one.input).not.toContain('(Impact)');
      expect(one.missing).toEqual([]);
      const two = withTactics(['Persistence', 'Impact']);
      expect(two.input).toContain('Typical of an attack (Impact):');
      expect(buildDecisionRequest([record({})], base).input).not.toContain('Typical of');
    });

    it('reports a rule whose tactics have no criteria text', () => {
      const unknown = buildDecisionRequest(
        [record({}, { mitre: [{ tactic: 'Made Up', technique: 'T' }] })],
        { ...base, context: 'criteria' }
      );
      expect(unknown.missing).toEqual(['tactic_criteria']);
    });

    it('reports what an arm could not add', () => {
      const bare = buildDecisionRequest([record({}, { query: undefined })], {
        ...base,
        context: 'guide',
      });
      expect(bare.missing).toEqual(['query', 'guide_section']);
    });
  });

  it('flags a request over the endpoint limit, estimating 2.2 characters per token', () => {
    const big = record({ 'process.command_line': 'z'.repeat(1900) });
    const many = Array.from({ length: 10 }, (_, index) => ({ ...big, id: `b${index}` }));
    const { approxTokens, overLimit } = buildDecisionRequest(many, base);
    expect(approxTokens).toBeGreaterThan(ENDPOINT_TOKEN_LIMIT);
    expect(overLimit).toBe(true);
    expect(buildDecisionRequest([big], base).overLimit).toBe(false);
  });

  it('refuses alerts of several rules', () => {
    expect(() =>
      buildDecisionRequest([record({}), record({}, { uuid: 'other' }, 'a2')], base)
    ).toThrow('one rule');
  });
});

describe('question design options', () => {
  const alerts = [
    record({ 'user.name': 'u1', 'source.ip': '192.0.2.1' }),
    record({ 'user.name': 'u2', 'source.ip': '192.0.2.1' }, {}, 'a2'),
  ];
  const keys = (request: ReturnType<typeof buildDecisionRequest>, alert = 'alert_1') =>
    Object.keys((request.questions[alert] as { choices: object }).choices);

  it('builds the same request when no design option is set and when each default is set', () => {
    const plain = buildDecisionRequest(alerts, base);
    const explicit = buildDecisionRequest(alerts, {
      ...base,
      definition: 'input',
      notEnoughEvidence: false,
      choiceOrder: 'attack_first',
      state: 'lines',
      extraQuestions: [],
    });
    expect(explicit).toEqual(plain);
  });

  it('moves the definition from the input into the answer criteria', () => {
    const moved = buildDecisionRequest(alerts, { ...base, definition: 'choices' });
    const question = moved.questions.alert_1 as {
      choices: Record<string, string>;
      instructions: string;
    };
    expect(moved.input).not.toContain('Instructions:');
    expect(moved.input).toContain('Rule: Okta Admin Role Assigned to User');
    expect(question.choices.true_positive).toContain(
      'anomalies that a competent analyst would flag'
    );
    expect(question.choices.false_positive).toContain('plausible legitimate operational pattern');
    expect(question.instructions).toContain('The rule name or technique alone is not evidence');
  });

  it('keeps the definition in both places when asked for both', () => {
    const both = buildDecisionRequest(alerts, { ...base, definition: 'both' });
    const question = both.questions.alert_1 as { choices: Record<string, string> };
    expect(both.input).toContain('Instructions:');
    expect(question.choices.true_positive).toContain('competent analyst');
  });

  it('adds the third answer last, even when the order of the first two is swapped', () => {
    const third = buildDecisionRequest(alerts, { ...base, notEnoughEvidence: true });
    expect(keys(third)).toEqual(['true_positive', 'false_positive', 'not_enough_evidence']);
    const swapped = buildDecisionRequest(alerts, {
      ...base,
      notEnoughEvidence: true,
      choiceOrder: 'attack_last',
    });
    expect(keys(swapped)).toEqual(['false_positive', 'true_positive', 'not_enough_evidence']);
  });

  it('swaps only the order, not the wording of the answers', () => {
    const first = buildDecisionRequest(alerts, base).questions.alert_1 as {
      choices: Record<string, string>;
    };
    const last = buildDecisionRequest(alerts, { ...base, choiceOrder: 'attack_last' }).questions
      .alert_1 as { choices: Record<string, string> };
    expect(last.choices).toEqual(first.choices);
    expect(Object.keys(last.choices)[0]).toBe('false_positive');
  });

  it('renders each alert as one JSON object with the same values and the same pseudonyms', () => {
    const json = buildDecisionRequest(alerts, { ...base, state: 'json', redact: true });
    const lines = json.input.split('\n').filter((line) => line.startsWith('Alert '));
    expect(lines).toHaveLength(2);
    const [first, second] = lines.map((line) => JSON.parse(line.replace(/^Alert \d+: /, '')));
    expect(first['source.ip']).toBe(second['source.ip']);
    expect(first['source.ip']).toMatch(/^ip_\d+$/);
    expect(first['user.name']).not.toBe(second['user.name']);
  });

  it('asks each extra question for every alert, keyed to that alert', () => {
    const request = buildDecisionRequest(alerts, {
      ...base,
      extraQuestions: ['routine_admin', 'indicator_present'],
    });
    expect(Object.keys(request.questions)).toEqual([
      'alert_1',
      'alert_1_routine_admin',
      'alert_1_indicator_present',
      'alert_2',
      'alert_2_routine_admin',
      'alert_2_indicator_present',
    ]);
    const extra = request.questions.alert_2_routine_admin as { instructions: string };
    expect(extra.instructions).toContain('Alert 2 only');
    expect(keys(request, 'alert_2_indicator_present')).toEqual([
      'indicator_present',
      'no_indicator',
    ]);
  });

  it('can ask whether the alert text tries to steer the judge, and leaves the question out by default', () => {
    const asked = buildDecisionRequest(alerts, { ...base, extraQuestions: ['steering_attempt'] });
    expect(Object.keys(asked.questions)).toContain('alert_1_steering_attempt');
    expect(keys(asked, 'alert_1_steering_attempt')).toEqual(['steering', 'no_steering']);
    const text = (asked.questions.alert_1_steering_attempt as { instructions: string })
      .instructions;
    expect(text).toContain('Alert 1 only');
    expect(text).toContain('influence a reviewer or an AI system');
    expect(Object.keys(buildDecisionRequest(alerts, base).questions)).not.toContain(
      'alert_1_steering_attempt'
    );
  });

  it('asks the verdict as a predicate or a score when told to, and as a two-way choice otherwise', () => {
    const verdict = (options: Partial<DecisionOptions>) =>
      buildDecisionRequest(alerts, { ...base, ...options }).questions.alert_1 as Record<
        string,
        unknown
      >;
    expect(verdict({}).type).toBe('choice');
    const predicate = verdict({ verdictType: 'predicate' });
    expect(predicate.type).toBe('predicate');
    expect(predicate.choices).toBeUndefined();
    expect(predicate.instructions).toContain('Alert 1 only');
    const score = verdict({ verdictType: 'score' });
    expect(score).toMatchObject({
      type: 'score',
      levels: ['harmless', 'unusual', 'suspicious', 'malicious'],
    });
    expect(score.choices).toBeUndefined();
  });

  it('counts the question text in the token estimate, so moving the definition is not free', () => {
    const many = Array.from({ length: 11 }, (_unused, at) =>
      record({ 'user.name': `u${at}` }, {}, `a${at}`)
    );
    const inInput = buildDecisionRequest(many, base);
    const inChoices = buildDecisionRequest(many, { ...base, definition: 'choices' });
    expect(inChoices.approxTokens).toBeGreaterThan(inInput.approxTokens);
    const withExtras = buildDecisionRequest(many, {
      ...base,
      extraQuestions: ['routine_admin', 'indicator_present'],
    });
    expect(withExtras.approxTokens).toBeGreaterThan(inInput.approxTokens);
  });

  it('flags a request whose questions alone push it over the endpoint limit', () => {
    const many = Array.from({ length: 40 }, (_unused, at) => record({}, {}, `a${at}`));
    expect(buildDecisionRequest(many, base).overLimit).toBe(false);
    const heavy = buildDecisionRequest(many, {
      ...base,
      definition: 'choices',
      notEnoughEvidence: true,
      extraQuestions: ['routine_admin', 'indicator_present'],
    });
    expect(heavy.overLimit).toBe(true);
  });
});

describe('the extended field set', () => {
  const alert = {
    'user.name': 'u1',
    'user_agent.original': 'Mozilla/5.0 (X11; Linux)',
    'source.geo.country_iso_code': 'RO',
    'source.bytes': 443,
    'user.email': 'u1@corp.example',
    'aws.cloudtrail.user_identity.type': 'IAMUser',
    tags: ['endpoint-only'],
    message: 'a hand-written story',
    'host.type': 'laptop',
    'agent.id': 'abc',
  };
  const inputOf = (fields: DecisionOptions['fields'], redact = false) =>
    buildDecisionRequest([record(alert)], { ...base, fields, redact }).input;

  it('adds the user agent, geography and contact fields on top of the integration fields', () => {
    const input = inputOf('analysis_extended');
    expect(input).toContain('- user_agent.original: Mozilla/5.0 (X11; Linux)');
    expect(input).toContain('- source.geo.country_iso_code: RO');
    expect(input).toContain('- aws.cloudtrail.user_identity.type: IAMUser');
  });

  it('leaves out fields that only some record kinds carry, so presence cannot give the label away', () => {
    const input = inputOf('analysis_extended');
    for (const field of ['tags', 'message', 'host.type', 'agent.id', 'source.bytes']) {
      expect(input).not.toContain(`- ${field}:`);
    }
  });

  it('keeps the integration set free of the user agent and geography', () => {
    const input = inputOf('analysis_integration');
    expect(input).not.toContain('user_agent.original');
    expect(input).not.toContain('source.geo');
    expect(input).toContain('aws.cloudtrail.user_identity.type');
  });

  it('pseudonymizes the added contact fields when redaction is on', () => {
    const input = inputOf('analysis_extended', true);
    expect(input).not.toContain('u1@corp.example');
    expect(input).toMatch(/- user\.email: user_\d+/);
  });
});

describe('the extended field set with one group left out', () => {
  const alert = {
    'user.name': 'u1',
    'user_agent.original': 'python-requests/2.31',
    'source.geo.country_iso_code': 'RO',
    'okta.client.geographical_context.country': 'RO',
    'okta.security_context.is_proxy': true,
    'aws.cloudtrail.user_identity.type': 'IAMUser',
    'aws.cloudtrail.user_identity.session_context.mfa_authenticated': 'false',
    'github.programmatic_access_type': 'personal access token (classic)',
    'github.actor': 'dev-42',
    'github.actor_location.country_code': 'RO',
    'user.email': 'u1@corp.example',
    'okta.actor.alternate_id': 'u1@corp.example',
    'aws.cloudtrail.request_parameters': '{name=trail}',
  };
  const shown = (fields: DecisionOptions['fields']): string[] =>
    [
      ...buildDecisionRequest([record(alert)], { ...base, fields }).input.matchAll(/^- (\S+):/gm),
    ].map((match) => match[1]);
  const GROUPS = {
    analysis_extended_no_user_agent: ['user_agent.original'],
    analysis_extended_no_place: [
      'source.geo.country_iso_code',
      'okta.client.geographical_context.country',
      'okta.security_context.is_proxy',
      'github.actor_location.country_code',
    ],
    analysis_extended_no_auth: [
      'aws.cloudtrail.user_identity.type',
      'aws.cloudtrail.user_identity.session_context.mfa_authenticated',
      'github.programmatic_access_type',
    ],
    analysis_extended_no_names: ['user.email', 'okta.actor.alternate_id', 'github.actor'],
  } as const;

  it.each(Object.entries(GROUPS))(
    '%s drops its own group and nothing else the extended set shows',
    (name, dropped) => {
      const full = shown('analysis_extended');
      const ablated = shown(name as DecisionOptions['fields']);
      expect(full).toEqual(expect.arrayContaining([...dropped]));
      expect(ablated).toEqual(
        full.filter((field) => !(dropped as readonly string[]).includes(field))
      );
    }
  );
});

describe('the novelty field set', () => {
  const alert = {
    'user.name': 'u1',
    'user.email': 'u1@corp.example',
    'client.geo.region_name': 'Bucharest',
    'kibana.alert.context.source_ip.managed': false,
    'user.group.name': ['Engineering'],
    'container.image.name': 'corp/api',
    'json.token_id': 'ghp_1',
  };
  const shown = (fields: DecisionOptions['fields']): string[] =>
    [
      ...buildDecisionRequest([record(alert)], { ...base, fields }).input.matchAll(/^- (\S+):/gm),
    ].map((match) => match[1]);
  const NOVEL = [
    'client.geo.region_name',
    'kibana.alert.context.source_ip.managed',
    'user.group.name',
    'container.image.name',
    'json.token_id',
  ];

  it('shows the fields that carry the novelty, which the frozen sets leave out', () => {
    expect(shown('analysis_novelty')).toEqual(expect.arrayContaining(NOVEL));
    for (const frozen of ['analysis_extended', 'analysis_extended_no_names'] as const) {
      expect(shown(frozen).filter((field) => NOVEL.includes(field))).toEqual([]);
    }
  });

  it('shows the frozen no-names set plus the novelty fields and nothing else', () => {
    const expected = [...shown('analysis_extended_no_names'), ...NOVEL].sort();
    expect(shown('analysis_novelty').sort()).toEqual(expected);
  });
});
