/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import { writeFragmentValue } from './fragment_yaml';
import type { StepFormField } from './step_form_schema';
import {
  appendTrigger,
  collectStepNamesFromYaml,
  countTriggers,
  deleteStepByName,
  deleteTrigger,
  fromSectionEdit,
  getStepFragment,
  getStepSourceRange,
  getTriggerFragment,
  getTriggerSourceRange,
  insertStepAfterName,
  insertStepIntoBranch,
  prependStep,
  replaceStepFragment,
  replaceTriggerFragment,
  setStepFallback,
  uniqueStepName,
} from './yaml_mutations';
import type { MutationError, MutationResult } from './yaml_mutations';

const BASE = `name: demo
# top comment
triggers:
  - type: manual
steps:
  - name: first
    type: console
    with:
      message: "hello {{ inputs.name }}" # keep me
  - name: second
    type: http
    with:
      url: https://example.com
`;

const failureOf = (result: MutationResult): MutationError => {
  if (result.success) throw new Error('expected the mutation to fail');
  return result.error;
};

const BASE_WITH_COMMENTS = `name: demo
steps:
  # the first step
  - name: first
    type: console

  # the second step
  - name: second
    type: console
    with:
      message: hi # keep
`;

const LIBRARY_LIKE = `name: demo
description: >
  A folded
  description
tags: [a, b]
triggers:
  - type: manual
steps:
  # first
  - name: first
    type: console
    with:
      message: >
        one
        two

  # branching
  - name: branching
    type: if
    condition: "{{ true }}"
    steps:
      - name: inner
        type: console
  - name: last
    type: console
`;

describe('yaml_mutations', () => {
  describe('appendTrigger / deleteTrigger', () => {
    it('appends to triggers and removes by index', () => {
      const added = appendTrigger(BASE, 'type: scheduled\nwith:\n  every: 5m\n');
      expect(parse(added.yaml).triggers).toEqual([
        { type: 'manual' },
        { type: 'scheduled', with: { every: '5m' } },
      ]);
      const removed = deleteTrigger(added.yaml, 0);
      expect(parse(removed.yaml).triggers).toEqual([{ type: 'scheduled', with: { every: '5m' } }]);
    });

    it('counts the triggers a workflow declares', () => {
      const added = appendTrigger(BASE, 'type: scheduled\nwith:\n  every: 5m\n');

      expect(countTriggers(BASE)).toBe(1);
      expect(countTriggers(added.yaml)).toBe(2);
      expect(countTriggers(deleteTrigger(BASE, 0).yaml)).toBe(0);
    });

    it('drops the triggers key when the last trigger is removed', () => {
      const r = deleteTrigger(BASE, 0);
      expect(parse(r.yaml).triggers).toBeUndefined();
    });

    it('extracts and replaces a trigger fragment by index', () => {
      const fragment = getTriggerFragment(BASE, 0);
      expect(fragment).toContain('type: manual');
      const replaced = replaceTriggerFragment(
        BASE,
        0,
        'type: manual\ninputs:\n  - name: env\n    type: string\n'
      );
      expect(replaced.success).toBe(true);
      expect(parse(replaced.yaml).triggers[0]).toEqual({
        type: 'manual',
        inputs: [{ name: 'env', type: 'string' }],
      });
    });
  });

  describe('setStepFallback', () => {
    it('adds on-failure.fallback and keeps sibling on-failure keys', () => {
      const withRetry = BASE.replace(
        '  - name: second\n    type: http\n',
        '  - name: second\n    type: http\n    on-failure:\n      retry:\n        max-attempts: 3\n'
      );
      const r = setStepFallback(withRetry, 'second', 'name: notify\ntype: console\n');
      expect(r.success).toBe(true);
      const second = parse(r.yaml).steps[1];
      expect(second['on-failure']).toEqual({
        retry: { 'max-attempts': 3 },
        fallback: [{ name: 'notify', type: 'console' }],
      });
    });
  });

  describe('deleteStepByName', () => {
    it('removes a top-level step including its error branch', () => {
      const withFallback = setStepFallback(BASE, 'first', 'name: notify\ntype: console\n').yaml;
      const r = deleteStepByName(withFallback, 'first');
      const names = collectStepNamesFromYaml(r.yaml);
      expect([...names]).toEqual(['second']);
    });

    it('removing the only fallback step clears the parent on-failure', () => {
      const withFallback = setStepFallback(BASE, 'first', 'name: notify\ntype: console\n').yaml;
      const r = deleteStepByName(withFallback, 'notify');
      expect(parse(r.yaml).steps[0]['on-failure']).toBeUndefined();
      expect(parse(r.yaml).steps[0].name).toBe('first');
    });

    it('keeps retry config when only the fallback list is emptied', () => {
      const withRetry = BASE.replace(
        '  - name: second\n    type: http\n',
        '  - name: second\n    type: http\n    on-failure:\n      retry:\n        max-attempts: 3\n'
      );
      const withFallback = setStepFallback(
        withRetry,
        'second',
        'name: notify\ntype: console\n'
      ).yaml;
      const r = deleteStepByName(withFallback, 'notify');
      expect(parse(r.yaml).steps[1]['on-failure']).toEqual({ retry: { 'max-attempts': 3 } });
    });
  });

  describe('getStepFragment / replaceStepFragment round-trip', () => {
    it('extracts a mapping fragment with its comments and puts it back verbatim', () => {
      const fragment = getStepFragment(BASE, 'first');
      expect(fragment).toContain('name: first');
      expect(fragment).toContain('# keep me');
      expect(fragment).not.toContain('- name');

      const edited = `${fragment}retry:\n  max-attempts: 2\n`;
      const r = replaceStepFragment(BASE, 'first', edited);
      expect(r.success).toBe(true);
      expect(r.yaml).toContain('# keep me');
      expect(r.yaml).toContain('# top comment');
      expect(parse(r.yaml).steps[0]).toEqual({
        name: 'first',
        type: 'console',
        with: { message: 'hello {{ inputs.name }}' },
        retry: { 'max-attempts': 2 },
      });
      expect(parse(r.yaml).steps[1].name).toBe('second');
    });

    it('preserves unknown keys and Liquid expressions in the fragment', () => {
      const fragment =
        'name: first\ntype: console\nx-custom: 1 # unknown\nwith:\n  message: "{{ a | json }}"\n';
      const r = replaceStepFragment(BASE, 'first', fragment);
      expect(r.yaml).toContain('x-custom: 1 # unknown');
      expect(r.yaml).toContain('"{{ a | json }}"');
    });

    it('returns undefined, as for a missing step, when the step aliases an anchor defined elsewhere', () => {
      const workflow = [
        'name: demo',
        'consts:',
        '  headers: &hdr',
        '    accept: json',
        'steps:',
        '  - name: call',
        '    type: http',
        '    with:',
        '      headers: *hdr',
        '',
      ].join('\n');

      expect(() => getStepFragment(workflow, 'call')).not.toThrow();
      expect(getStepFragment(workflow, 'call')).toBeUndefined();
    });

    it('still extracts a step whose anchor and alias are both inside it', () => {
      const workflow = [
        'name: demo',
        'steps:',
        '  - name: call',
        '    type: http',
        '    with:',
        '      headers: &hdr',
        '        accept: json',
        '      other: *hdr',
        '',
      ].join('\n');

      const fragment = getStepFragment(workflow, 'call');

      expect(fragment).toContain('&hdr');
      expect(fragment).toContain('*hdr');
    });
  });

  describe('getTriggerSourceRange', () => {
    const WITH_TRIGGERS = `name: demo
triggers:
  - type: manual
  - type: scheduled
    with:
      every: 5m
steps:
  - name: first
    type: console
`;

    it('returns the range of a trigger by index, slicing to its own text', () => {
      const first = getTriggerSourceRange(WITH_TRIGGERS, 0);
      expect(first && WITH_TRIGGERS.slice(first[0], first[1])).toBe('type: manual\n');
      const second = getTriggerSourceRange(WITH_TRIGGERS, 1);
      expect(second && WITH_TRIGGERS.slice(second[0], second[1])).toBe(
        'type: scheduled\n    with:\n      every: 5m\n'
      );
    });

    it('returns undefined for an index with no trigger, or when there are none', () => {
      expect(getTriggerSourceRange(WITH_TRIGGERS, 2)).toBeUndefined();
      expect(getTriggerSourceRange(WITH_TRIGGERS, -1)).toBeUndefined();
      expect(getTriggerSourceRange('name: demo\nsteps: []\n', 0)).toBeUndefined();
    });
  });

  describe('getStepSourceRange', () => {
    it('returns the range of a top-level step, slicing to its own text', () => {
      const range = getStepSourceRange(BASE, 'first');
      expect(range).toBeDefined();
      const [start, end] = range!;
      expect(BASE.slice(start, end)).toBe(
        'name: first\n    type: console\n    with:\n      message: "hello {{ inputs.name }}" # keep me\n'
      );
    });

    it('returns the range of the last step, up to end of document', () => {
      const range = getStepSourceRange(BASE, 'second');
      expect(range).toBeDefined();
      const [start, end] = range!;
      expect(BASE.slice(start, end)).toBe(
        'name: second\n    type: http\n    with:\n      url: https://example.com\n'
      );
      expect(BASE.slice(end)).toBe('');
    });

    it('returns the range of a step nested in an if branch', () => {
      const withIf = `name: demo
steps:
  - name: gate
    type: if
    condition: x
    steps:
      - name: yes
        type: console
    else:
      - name: no
        type: console
`;
      const range = getStepSourceRange(withIf, 'yes');
      expect(range).toBeDefined();
      const [start, end] = range!;
      expect(withIf.slice(start, end)).toBe('name: yes\n        type: console\n');
    });

    it('returns the range of a fallback step under on-failure', () => {
      const withFallback = `name: demo
steps:
  - name: first
    type: console
    on-failure:
      fallback:
        - name: recover
          type: console
`;
      const range = getStepSourceRange(withFallback, 'recover');
      expect(range).toBeDefined();
      const [start, end] = range!;
      expect(withFallback.slice(start, end)).toBe('name: recover\n          type: console\n');
    });

    it('returns undefined for a step that does not exist', () => {
      expect(getStepSourceRange(BASE, 'missing')).toBeUndefined();
    });
  });

  describe('uniqueStepName', () => {
    it('suffixes on collision', () => {
      expect(uniqueStepName('a', new Set(['a', 'a_2']))).toBe('a_3');
      expect(uniqueStepName('b', new Set(['a']))).toBe('b');
    });
  });

  describe('block style for freshly-populated sequences', () => {
    // A new workflow starts with `triggers: []` / `steps: []` — the `yaml`
    // library remembers these were written inline and keeps them on one line
    // even after splicing in real content, unless the mutation resets the
    // style. Regression for an unreadable single-line `triggers`/`steps`.
    const freshWorkflow = `name: demo
enabled: false
triggers: []
steps: []
`;

    it('appendTrigger renders the triggers array in block style', () => {
      const r = appendTrigger(freshWorkflow, 'type: manual\n');
      expect(r.success).toBe(true);
      expect(r.yaml).not.toMatch(/triggers: \[/);
      expect(r.yaml).toMatch(/triggers:\n\s+- type: manual/);
    });

    it('prependStep renders the steps array in block style', () => {
      const r = prependStep(freshWorkflow, 'name: first\ntype: console\n');
      expect(r.success).toBe(true);
      expect(r.yaml).not.toMatch(/steps: \[/);
      expect(r.yaml).toMatch(/steps:\n\s+- name: first/);
    });

    it('a second insert into an already-populated (previously inline) array stays block style', () => {
      const once = appendTrigger(freshWorkflow, 'type: manual\n').yaml;
      const twice = appendTrigger(once, 'type: scheduled\nwith:\n  every: 5m\n');
      expect(twice.success).toBe(true);
      expect(twice.yaml).not.toMatch(/triggers: \[/);
      expect(parse(twice.yaml).triggers).toEqual([
        { type: 'manual' },
        { type: 'scheduled', with: { every: '5m' } },
      ]);
    });

    it('insertStepIntoBranch renders a freshly-created branch array in block style', () => {
      const withEmptyElse = `name: demo
steps:
  - name: gate
    type: if
    condition: x
    steps:
      - name: yes
        type: console
    else: []
`;
      const r = insertStepIntoBranch(withEmptyElse, 'name: no\ntype: console\n', 'gate', {
        kind: 'else',
      });
      expect(r.success).toBe(true);
      expect(r.yaml).not.toMatch(/else: \[/);
      expect(r.yaml).toMatch(/else:\n\s+- name: no/);
    });
  });

  describe('a switch whose first case is added through the form', () => {
    const workflow = `name: demo
triggers:
  - type: manual
steps:
  - name: route
    type: switch
    expression: x
    cases: []
`;
    const casesField: StepFormField = {
      key: 'cases',
      path: ['cases'],
      label: 'cases',
      required: false,
      kind: 'switch-cases',
    };
    const multiLineStep = [
      'name: report',
      'type: data.set',
      'with:',
      '  text: |-',
      '    line one',
      '    **Evidence:** {{ x }}',
      '    done',
      '',
    ].join('\n');

    it('keeps the cases and the steps inserted under them in block style, so multi-line text stays a block scalar', () => {
      const fragment = getStepFragment(workflow, 'route') ?? '';
      const edited = replaceStepFragment(
        workflow,
        'route',
        writeFragmentValue(fragment, casesField, [{ match: 'a', steps: [] }], 2)
      );
      expect(edited.success).toBe(true);

      const inserted = insertStepIntoBranch(edited.yaml, multiLineStep, 'route', {
        kind: 'case',
        index: 0,
        match: 'a',
      });

      expect(inserted.success).toBe(true);
      expect(inserted.yaml).not.toMatch(/cases: \[/);
      expect(inserted.yaml).toContain('text: |-\n');
      // No multi-line double-quoted scalar: the form `**Evidence:**` line must stay content.
      expect(inserted.yaml).not.toMatch(/text: "line one/);
      expect(parse(inserted.yaml).steps[0].cases[0].steps[0].with.text).toBe(
        'line one\n**Evidence:** {{ x }}\ndone'
      );
    });
  });

  describe('steps under switch cases, default and parallel branches', () => {
    const branching = `name: demo
triggers:
  - type: manual
steps:
  - name: route
    type: switch
    expression: x
    cases:
      - match: a
        steps: []
    default: []
  - name: fan_out
    type: parallel
    branches:
      - name: left
        steps: []
`;
    const child = 'name: child\ntype: console\n';
    const withMessage = 'name: child\ntype: console\nwith:\n  message: hi\n';
    const slots = [
      {
        label: 'default',
        owner: 'route',
        slot: { kind: 'default' } as const,
        path: ['steps', 0, 'default', 0],
      },
      {
        label: 'case',
        owner: 'route',
        slot: { kind: 'case', index: 0, match: 'a' } as const,
        path: ['steps', 0, 'cases', 0, 'steps', 0],
      },
      {
        label: 'branch',
        owner: 'fan_out',
        slot: { kind: 'branch', index: 0 } as const,
        path: ['steps', 1, 'branches', 0, 'steps', 0],
      },
    ];
    const isContainer = (value: unknown): value is Record<string | number, unknown> =>
      typeof value === 'object' && value !== null;
    // Walks objects and arrays alike; yields undefined when the path leaves the document.
    const getAt = (value: unknown, path: ReadonlyArray<string | number>): unknown =>
      path.reduce<unknown>((acc, key) => (isContainer(acc) ? acc[key] : undefined), value);

    it.each(slots)('replaceStepFragment edits a step inserted into the $label slot', (s) => {
      const inserted = insertStepIntoBranch(branching, child, s.owner, s.slot).yaml;
      const r = replaceStepFragment(inserted, 'child', withMessage);
      expect(r.success).toBe(true);
      expect(getAt(parse(r.yaml), [...s.path, 'with'])).toEqual({ message: 'hi' });
    });

    it.each(slots)('getStepFragment finds a step in the $label slot', (s) => {
      const inserted = insertStepIntoBranch(branching, child, s.owner, s.slot).yaml;
      expect(getStepFragment(inserted, 'child')).toContain('name: child');
    });

    it.each(slots)('deleteStepByName removes a step from the $label slot', (s) => {
      const inserted = insertStepIntoBranch(branching, child, s.owner, s.slot).yaml;
      const r = deleteStepByName(inserted, 'child');
      expect(r.success).toBe(true);
      expect(collectStepNamesFromYaml(r.yaml).has('child')).toBe(false);
    });

    it('insertStepAfterName appends in the same default sequence as its anchor', () => {
      const inserted = insertStepIntoBranch(branching, child, 'route', { kind: 'default' }).yaml;
      const r = insertStepAfterName(inserted, 'name: sibling\ntype: console\n', 'child');
      expect(r.success).toBe(true);
      expect(parse(r.yaml).steps[0].default.map((s: { name: string }) => s.name)).toEqual([
        'child',
        'sibling',
      ]);
    });

    it('collectStepNamesFromYaml includes nested steps but not a parallel branch name', () => {
      const inserted = insertStepIntoBranch(branching, child, 'fan_out', {
        kind: 'branch',
        index: 0,
      }).yaml;
      expect([...collectStepNamesFromYaml(inserted)].sort()).toEqual(['child', 'fan_out', 'route']);
    });
  });

  describe('failure paths', () => {
    const FRAGMENT = 'name: extra\ntype: console\n';
    const broken = 'name: demo\nsteps: [unclosed\n';

    it.each([
      ['prependStep', (y: string) => prependStep(y, FRAGMENT)],
      ['insertStepAfterName', (y: string) => insertStepAfterName(y, FRAGMENT, 'first')],
      [
        'insertStepIntoBranch',
        (y: string) => insertStepIntoBranch(y, FRAGMENT, 'first', { kind: 'steps' }),
      ],
      ['appendTrigger', (y: string) => appendTrigger(y, 'type: manual\n')],
      ['deleteTrigger', (y: string) => deleteTrigger(y, 0)],
      ['replaceTriggerFragment', (y: string) => replaceTriggerFragment(y, 0, 'type: manual\n')],
      ['setStepFallback', (y: string) => setStepFallback(y, 'first', FRAGMENT)],
      ['deleteStepByName', (y: string) => deleteStepByName(y, 'first')],
      ['replaceStepFragment', (y: string) => replaceStepFragment(y, 'first', FRAGMENT)],
    ])('%s returns the input unchanged and a parse failure for invalid YAML', (_name, mutate) => {
      const r = mutate(broken);
      expect(r.success).toBe(false);
      expect(r.yaml).toBe(broken);
      expect(failureOf(r).code).toBe('yaml-parse-error');
    });

    it('fails when the YAML root is not a mapping', () => {
      const r = prependStep('- a\n- b\n', FRAGMENT);
      expect(r.yaml).toBe('- a\n- b\n');
      expect(failureOf(r)).toEqual({ code: 'yaml-root-not-mapping' });
    });

    it('fails with the fragment error when the fragment is not valid step YAML', () => {
      expect(failureOf(prependStep(BASE, 'just text')).code).toBe('fragment-not-mapping');
      expect(failureOf(prependStep(BASE, 'name: [unclosed\n')).code).toBe('fragment-parse-error');
      expect(failureOf(appendTrigger(BASE, '- a\n')).code).toBe('fragment-not-mapping');
      const r = replaceStepFragment(BASE, 'first', 'just text');
      expect(r.yaml).toBe(BASE);
      expect(r.success).toBe(false);
    });

    it('reports the step name when the target step does not exist', () => {
      const missing = { code: 'step-not-found', stepName: 'nope' };
      expect(failureOf(insertStepAfterName(BASE, FRAGMENT, 'nope'))).toEqual(missing);
      expect(failureOf(insertStepIntoBranch(BASE, FRAGMENT, 'nope', { kind: 'steps' }))).toEqual(
        missing
      );
      expect(failureOf(setStepFallback(BASE, 'nope', FRAGMENT))).toEqual(missing);
      expect(failureOf(deleteStepByName(BASE, 'nope'))).toEqual(missing);
      expect(failureOf(replaceStepFragment(BASE, 'nope', FRAGMENT))).toEqual(missing);
      expect(deleteStepByName(BASE, 'nope').yaml).toBe(BASE);
    });

    it('rejects a trigger index that is out of range, negative included', () => {
      expect(failureOf(deleteTrigger(BASE, 1))).toEqual({
        code: 'trigger-not-found',
        triggerIndex: 1,
      });
      expect(failureOf(deleteTrigger(BASE, -1))).toEqual({
        code: 'trigger-not-found',
        triggerIndex: -1,
      });
      expect(failureOf(replaceTriggerFragment(BASE, 5, 'type: manual\n')).code).toBe(
        'trigger-not-found'
      );
      expect(failureOf(replaceTriggerFragment(BASE, -1, 'type: manual\n')).code).toBe(
        'trigger-not-found'
      );
      expect(deleteTrigger(BASE, -1).yaml).toBe(BASE);
      expect(getTriggerFragment(BASE, -1)).toBeUndefined();
      expect(getTriggerFragment(BASE, 1)).toBeUndefined();
    });

    it('rejects deleting a trigger when the workflow declares none', () => {
      const noTriggers = 'name: demo\nsteps: []\n';
      expect(failureOf(deleteTrigger(noTriggers, 0)).code).toBe('trigger-not-found');
    });

    describe('branch slots', () => {
      const workflow = `name: demo
steps:
  - name: route
    type: switch
    expression: x
    cases:
      - match: a
        steps: []
  - name: fan_out
    type: parallel
    branches:
      - name: left
        steps: []
      - just-a-string
  - name: plain
    type: console
`;

      it('rejects a branch index that is out of range', () => {
        const r = insertStepIntoBranch(workflow, FRAGMENT, 'fan_out', { kind: 'branch', index: 2 });
        expect(failureOf(r)).toEqual({ code: 'branch-not-found', index: 2 });
        expect(r.yaml).toBe(workflow);
      });

      it('rejects a negative branch index', () => {
        const r = insertStepIntoBranch(workflow, FRAGMENT, 'fan_out', {
          kind: 'branch',
          index: -1,
        });
        expect(failureOf(r)).toEqual({ code: 'branch-not-found', index: -1 });
      });

      it('rejects a branch whose wrapper is not a mapping', () => {
        const r = insertStepIntoBranch(workflow, FRAGMENT, 'fan_out', { kind: 'branch', index: 1 });
        expect(failureOf(r)).toEqual({ code: 'branch-not-map', index: 1 });
      });

      it('rejects a branch slot on a step without branches', () => {
        const r = insertStepIntoBranch(workflow, FRAGMENT, 'plain', { kind: 'branch', index: 0 });
        expect(failureOf(r).code).toBe('branch-not-found');
      });

      it('rejects a case index that is out of range, negative included', () => {
        const slot = (index: number) => ({ kind: 'case', index, match: 'a' }) as const;
        expect(failureOf(insertStepIntoBranch(workflow, FRAGMENT, 'route', slot(3)))).toEqual({
          code: 'case-not-found',
          index: 3,
        });
        expect(failureOf(insertStepIntoBranch(workflow, FRAGMENT, 'route', slot(-1)))).toEqual({
          code: 'case-not-found',
          index: -1,
        });
      });

      it('rejects a case slot on a step without cases', () => {
        const r = insertStepIntoBranch(workflow, FRAGMENT, 'plain', {
          kind: 'case',
          index: 0,
          match: 'a',
        });
        expect(failureOf(r)).toEqual({ code: 'cases-missing' });
      });
    });
  });

  describe('duplicate step names', () => {
    const duplicated = `name: demo
steps:
  - name: gate
    type: if
    condition: x
    steps:
      - name: dup
        type: console
        with:
          message: nested
  - name: dup
    type: console
    with:
      message: top-level
`;

    it('locates the first match in document order, descending into a step before its next sibling', () => {
      expect(getStepFragment(duplicated, 'dup')).toContain('message: nested');
    });

    it('deleteStepByName removes only the first match', () => {
      const r = deleteStepByName(duplicated, 'dup');
      expect(r.success).toBe(true);
      const parsed = parse(r.yaml);
      expect(parsed.steps[0].steps).toEqual([]);
      expect(parsed.steps[1].with.message).toBe('top-level');
    });

    it('replaceStepFragment replaces only the first match', () => {
      const r = replaceStepFragment(duplicated, 'dup', 'name: dup\ntype: http\n');
      expect(r.success).toBe(true);
      const parsed = parse(r.yaml);
      expect(parsed.steps[0].steps[0].type).toBe('http');
      expect(parsed.steps[1].type).toBe('console');
    });

    it('top-level duplicates resolve to the earlier one', () => {
      const flat = `name: demo
steps:
  - name: dup
    type: console
    with:
      message: one
  - name: dup
    type: console
    with:
      message: two
`;
      expect(getStepFragment(flat, 'dup')).toContain('message: one');
      expect(parse(deleteStepByName(flat, 'dup').yaml).steps).toHaveLength(1);
      expect(parse(deleteStepByName(flat, 'dup').yaml).steps[0].with.message).toBe('two');
    });

    it('collectStepNamesFromYaml reports a duplicated name once', () => {
      expect([...collectStepNamesFromYaml(duplicated)].sort()).toEqual(['dup', 'gate']);
    });
  });

  describe('collectStepNamesFromYaml', () => {
    it('trims names and skips blank ones, like the definition-based collector', () => {
      const padded = `name: demo
steps:
  - name: "  padded  "
    type: console
  - name: "   "
    type: console
  - name: ""
    type: console
`;
      expect([...collectStepNamesFromYaml(padded)]).toEqual(['padded']);
    });

    it('lets a padded name collide with its trimmed form in uniqueStepName', () => {
      const padded = 'name: demo\nsteps:\n  - name: "a "\n    type: console\n';
      expect(uniqueStepName('a', collectStepNamesFromYaml(padded))).toBe('a_2');
    });

    it('returns an empty set for unparseable or non-mapping YAML', () => {
      expect(collectStepNamesFromYaml('- a\n- b\n').size).toBe(0);
      expect(collectStepNamesFromYaml('').size).toBe(0);
    });

    it('ignores a numeric map key that happens to equal a container key', () => {
      expect(collectStepNamesFromYaml('name: demo\nsteps:\n  - 1: x\n    name: ok\n').size).toBe(1);
    });
  });

  describe('failure fallbacks', () => {
    const workflow = `name: demo
steps:
  - name: loop
    type: foreach
    foreach: "{{ items }}"
    steps:
      - name: body
        type: console
    iteration-on-failure:
      fallback:
        - name: loop_recover
          type: console
  - name: call
    type: http
    on-failure:
      fallback:
        - name: call_recover
          type: console
`;

    it.each(['loop_recover', 'call_recover'])('finds the fallback step %s', (name) => {
      expect(getStepFragment(workflow, name)).toContain(`name: ${name}`);
      expect(getStepSourceRange(workflow, name)).toBeDefined();
    });

    it.each([
      ['loop', 'loop_recover', 'iteration-on-failure'],
      ['call', 'call_recover', 'on-failure'],
    ])('deleting the only fallback step of %s clears its %s block', (owner, fallback, key) => {
      const r = deleteStepByName(workflow, fallback);
      expect(r.success).toBe(true);
      const step = parse(r.yaml).steps.find((s: { name: string }) => s.name === owner);
      expect(step[key]).toBeUndefined();
    });

    it('inserts after a fallback step inside the same fallback list', () => {
      const r = insertStepAfterName(workflow, 'name: after\ntype: console\n', 'call_recover');
      expect(r.success).toBe(true);
      expect(
        parse(r.yaml).steps[1]['on-failure'].fallback.map((s: { name: string }) => s.name)
      ).toEqual(['call_recover', 'after']);
    });

    it('setStepFallback replaces a fallback that already exists instead of appending', () => {
      const r = setStepFallback(workflow, 'call', 'name: other\ntype: console\n');
      expect(r.success).toBe(true);
      expect(parse(r.yaml).steps[1]['on-failure'].fallback).toEqual([
        { name: 'other', type: 'console' },
      ]);
      expect(collectStepNamesFromYaml(r.yaml).has('call_recover')).toBe(false);
    });
  });

  describe('read paths do not depend on block style normalisation', () => {
    const flowSteps = 'name: demo\nsteps: [{name: a, type: console}, {name: b, type: console}]\n';

    it('reads a step from a flow-style sequence', () => {
      expect(getStepFragment(flowSteps, 'b')).toContain('name: b');
      expect(getStepSourceRange(flowSteps, 'b')).toBeDefined();
    });

    it('writes still render the touched sequence in block style', () => {
      const r = deleteStepByName(flowSteps, 'a');
      expect(r.success).toBe(true);
      expect(r.yaml).toMatch(/steps:\n\s+- /);
      expect(parse(r.yaml).steps).toEqual([{ name: 'b', type: 'console' }]);
    });
  });

  describe('the file keeps the formatting it was written in', () => {
    const UNINDENTED = `name: demo
steps:
- name: a
  type: console
  with:
    tags: [x, y]
    note: {k: v}
- name: b
  type: console
`;

    it('keeps list items at the key column when the file writes them that way', () => {
      const r = insertStepAfterName(UNINDENTED, 'name: c\ntype: console\n', 'a');
      expect(r.yaml).toBe(`name: demo
steps:
- name: a
  type: console
  with:
    tags: [x, y]
    note: {k: v}
- name: c
  type: console
- name: b
  type: console
`);
    });

    it('keeps indented list items indented', () => {
      const r = insertStepAfterName(BASE, 'name: c\ntype: console\n', 'first');
      expect(r.yaml).toContain('steps:\n  - name: first');
      expect(r.yaml).toContain('  - name: c\n    type: console\n  - name: second');
    });

    it('keeps flow collections without padding when the file has none', () => {
      const r = deleteStepByName(UNINDENTED, 'b');
      expect(r.yaml).toContain('tags: [x, y]');
      expect(r.yaml).toContain('note: {k: v}');
    });

    it('keeps flow collections padded when the file pads them', () => {
      const padded =
        'name: demo\nsteps:\n  - name: a\n    type: console\n    with:\n      tags: [ x, y ]\n';
      const r = appendTrigger(padded, 'type: manual\n');
      expect(r.yaml).toContain('tags: [ x, y ]');
    });

    it('ignores template braces in strings when it looks for padding', () => {
      const withTemplate = `name: demo
steps:
  - name: a
    type: console
    with:
      message: "{{ inputs.name }}"
      tags: [x, y]
`;
      const r = appendTrigger(withTemplate, 'type: manual\n');
      expect(r.yaml).toContain('tags: [x, y]');
    });

    it('keeps CRLF line endings', () => {
      const crlf = BASE.replace(/\n/g, '\r\n');
      const r = insertStepAfterName(crlf, 'name: c\ntype: console\n', 'first');
      expect(r.success).toBe(true);
      expect(r.yaml.replace(/\r\n/g, '')).not.toContain('\n');
      expect(r.yaml).toContain('- name: c\r\n');
    });

    it('does not introduce CR into an LF file', () => {
      expect(insertStepAfterName(BASE, 'name: c\ntype: console\n', 'first').yaml).not.toContain(
        '\r'
      );
    });
  });

  describe('fragment comments', () => {
    const WITH_COMMENTS = `steps:
  - name: a
    type: console
    # timeout: 30s

  # about b
  - name: b
    type: console
`;

    it('a no-op replace keeps the comment after the last key, the leading comment and the blank line', () => {
      const fragment = getStepFragment(WITH_COMMENTS, 'a');
      expect(fragment).toBeDefined();
      const r = replaceStepFragment(WITH_COMMENTS, 'a', fragment as string);
      expect(r.yaml).toContain('# timeout: 30s');
      expect(r.yaml).toContain('# about b');
      expect(r.yaml).toContain('\n\n');
    });

    it('keeps a leading comment written on the fragment itself', () => {
      const r = replaceStepFragment(
        WITH_COMMENTS,
        'b',
        '# new leading\nname: b\ntype: console\n# trailing\n'
      );
      expect(r.yaml).toContain('# new leading');
      expect(r.yaml).toContain('# trailing');
    });
  });

  describe('a document that cannot be written back', () => {
    // `b` reads the anchor `a` defines, so dropping `a` leaves an alias without an anchor.
    const ANCHORED = `steps:
  - name: a
    type: http
    with:
      headers: &hdr
        accept: json
  - name: b
    type: http
    with:
      headers: *hdr
`;

    it('deleteStepByName returns a typed failure instead of throwing', () => {
      const r = deleteStepByName(ANCHORED, 'a');
      expect(r.success).toBe(false);
      expect(failureOf(r).code).toBe('yaml-serialize-error');
      expect(r.yaml).toBe(ANCHORED);
    });

    it('replaceStepFragment returns a typed failure when the new fragment drops the anchor', () => {
      const r = replaceStepFragment(ANCHORED, 'a', 'name: a\ntype: http\n');
      expect(failureOf(r).code).toBe('yaml-serialize-error');
      expect(r.yaml).toBe(ANCHORED);
    });

    it('getTriggerFragment returns undefined for a trigger that aliases an anchor outside it', () => {
      const yaml = `defaults: &d
  every: 5m
triggers:
  - type: scheduled
    with: *d
`;
      expect(getTriggerFragment(yaml, 0)).toBeUndefined();
    });
  });

  describe('getStepSourceRange with a trailing nested comment', () => {
    const NESTED = `steps:
  - name: search
    type: x
    with:
      index: logs
      # size: 10
  - name: b
    type: console
`;

    it('stops at the end of the last line instead of the next line indentation', () => {
      const range = getStepSourceRange(NESTED, 'search');
      expect(range).toBeDefined();
      const [start, end] = range as readonly [number, number];
      const text = NESTED.slice(start, end);
      expect(text.endsWith('# size: 10\n')).toBe(true);
    });

    it('leaves the other steps ranges as they were', () => {
      const [start, end] = getStepSourceRange(NESTED, 'b') as readonly [number, number];
      expect(NESTED.slice(start, end)).toBe('name: b\n    type: console\n');
    });
  });

  describe('only the changed lines are written back', () => {
    const STEP = 'name: added\ntype: console\nwith:\n  message: added\n';
    const linesOf = (text: string) => text.split('\n');
    const written = (result: MutationResult): string => {
      if (!result.success) throw new Error(`mutation failed: ${result.error.code}`);
      return result.yaml;
    };

    it('keeps a list that is not indented under its key, and folded text, as written', () => {
      const source = `name: demo
description: >
  A folded
  description
triggers:
- type: manual
steps:
- name: first
  type: console
  with:
    message: >
      one
      two
- name: second
  type: console
`;
      const result = written(insertStepAfterName(source, STEP, 'first'));
      expect(result).toBe(`name: demo
description: >
  A folded
  description
triggers:
- type: manual
steps:
- name: first
  type: console
  with:
    message: >
      one
      two
- name: added
  type: console
  with:
    message: added
- name: second
  type: console
`);
    });

    it('keeps flow collections elsewhere in the file as written', () => {
      const source = `name: demo
tags: [a, b]
steps:
  - name: first
    type: console
    with: {message: hi}
`;
      expect(
        written(deleteStepByName(insertStepAfterName(source, STEP, 'first').yaml, 'added'))
      ).toBe(source);
      expect(written(insertStepAfterName(source, STEP, 'first'))).toContain('tags: [a, b]\n');
      expect(written(insertStepAfterName(source, STEP, 'first'))).toContain(
        'with: {message: hi}\n'
      );
    });

    it('keeps the line endings of a CRLF file on every line', () => {
      const source = 'name: demo\r\nsteps:\r\n  - name: first\r\n    type: console\r\n';
      const result = written(insertStepAfterName(source, STEP, 'first'));
      expect(result).toBe(
        `${source}  - name: added\r\n    type: console\r\n    with:\r\n      message: added\r\n`
      );
    });

    it('leaves the comments and blank lines around the other steps alone', () => {
      const fragment = (getStepFragment(BASE_WITH_COMMENTS, 'first') ?? '').replace(
        'type: console',
        'type: wait'
      );
      const result = written(replaceStepFragment(BASE_WITH_COMMENTS, 'first', fragment));
      expect(result).toBe(BASE_WITH_COMMENTS.replace('type: console\n\n', 'type: wait\n\n'));
    });

    describe.each([
      ['insertStepAfterName', (yaml: string) => insertStepAfterName(yaml, STEP, 'first')],
      ['prependStep', (yaml: string) => prependStep(yaml, STEP)],
      [
        'insertStepIntoBranch',
        (yaml: string) => insertStepIntoBranch(yaml, STEP, 'branching', { kind: 'steps' }),
      ],
      ['appendTrigger', (yaml: string) => appendTrigger(yaml, 'type: manual\n')],
    ])('%s', (_name, mutate) => {
      it('adds lines and removes none', () => {
        const result = written(mutate(LIBRARY_LIKE));
        const before = linesOf(LIBRARY_LIKE);
        const after = linesOf(result);
        expect(after.length).toBeGreaterThan(before.length);
        // Every line of the file is still there, in order: the change only added lines between them.
        let at = 0;
        for (const line of before) {
          at = after.indexOf(line, at);
          expect(at).not.toBe(-1);
          at += 1;
        }
      });
    });

    it('saves a step unchanged without touching its comments or the next step', () => {
      const source = `steps:
  - name: a
    type: console
    # timeout: 30s

  # about b
  - name: b
    type: console
`;
      const fragment = getStepFragment(source, 'a') ?? '';
      expect(written(replaceStepFragment(source, 'a', fragment))).toBe(source);
    });

    it('writes a step whose only change is a comment', () => {
      const source =
        'steps:\n  - name: a\n    type: console\n    # timeout: 30s\n  - name: b\n    type: console\n';
      const fragment = (getStepFragment(source, 'a') ?? '').replace('30s', '60s');
      expect(written(replaceStepFragment(source, 'a', fragment))).toBe(
        source.replace('30s', '60s')
      );
    });

    it('gives back the file after an insert and a delete of the same step', () => {
      const withStep = written(insertStepAfterName(LIBRARY_LIKE, STEP, 'first'));
      expect(written(deleteStepByName(withStep, 'added'))).toBe(LIBRARY_LIKE);
    });

    it('changes only the lines of the step that is replaced or given a fallback', () => {
      const replaced = written(
        replaceStepFragment(LIBRARY_LIKE, 'first', 'name: first\ntype: wait\n')
      );
      expect(linesOf(replaced).filter((line) => !linesOf(LIBRARY_LIKE).includes(line))).toEqual([
        '    type: wait',
      ]);
      const withFallback = written(
        setStepFallback(LIBRARY_LIKE, 'first', 'name: recover\ntype: console\n')
      );
      expect(linesOf(withFallback).filter((line) => !linesOf(LIBRARY_LIKE).includes(line))).toEqual(
        expect.arrayContaining(['    on-failure:', '      fallback:'])
      );
      expect(withFallback).toContain('tags: [a, b]\n');
    });

    it.each([
      ['an empty list', 'name: demo\nsteps: []\n'],
      ['a missing list', 'name: demo\n'],
      ['a list in flow style', 'name: demo\nsteps: [{name: a, type: console}]\n'],
    ])('writes the whole document for %s', (_name, source) => {
      const result = written(prependStep(source, STEP));
      expect(parse(result).steps.map((step: { name: string }) => step.name)).toEqual(
        expect.arrayContaining(['added'])
      );
    });

    it('writes the whole document when the last step or trigger goes with the key that held it', () => {
      expect(
        parse(written(deleteTrigger('name: demo\ntriggers:\n  - type: manual\nsteps: []\n', 0)))
      ).toEqual({
        name: 'demo',
        steps: [],
      });
    });

    it('writes the whole document when the edit would not give the mutated document back', () => {
      // A step whose anchor another step reads goes away: no edit of the text can be right.
      const source = 'steps:\n  - &s\n    name: a\n    type: console\n  - *s\n';
      const result = deleteStepByName(source, 'a');
      expect(result.success ? parse(result.yaml) : result.error.code).toBeDefined();
    });

    it('applies to a long workflow: the steps around the one that is changed keep every line', () => {
      const steps = Array.from(
        { length: 40 },
        (_, i) => `  # step ${i}
  - name: step_${i}
    type: console
    with:
      message: >
        text of
        step ${i}
`
      ).join('\n');
      const source = `name: long\ntags: [a, b]\nsteps:\n${steps}`;
      const result = written(insertStepAfterName(source, STEP, 'step_17'));
      expect(linesOf(result).length - linesOf(source).length).toBe(4);
      expect(written(deleteStepByName(result, 'added'))).toBe(source);

      const withFallback = written(
        setStepFallback(source, 'step_17', 'name: recover\ntype: console\n')
      );
      const startOfStep = source.indexOf('  - name: step_17\n');
      const endOfStep = source.indexOf('        step 17\n') + '        step 17\n'.length;
      expect(withFallback.startsWith(source.slice(0, startOfStep))).toBe(true);
      expect(withFallback.endsWith(source.slice(endOfStep))).toBe(true);
      expect(parse(withFallback).steps[17]['on-failure']).toEqual({
        fallback: [{ name: 'recover', type: 'console' }],
      });
    });
  });

  describe('fromSectionEdit', () => {
    it('passes a successful section edit through', () => {
      expect(fromSectionEdit({ success: true, yaml: 'a: 1' })).toEqual({
        success: true,
        yaml: 'a: 1',
      });
    });

    it('keeps the YAML of a refused edit and carries the reason as a section-edit-failed error', () => {
      expect(
        fromSectionEdit({ success: false, yaml: 'a: 1', error: 'Sections cannot be nested' })
      ).toEqual({
        success: false,
        yaml: 'a: 1',
        error: { code: 'section-edit-failed', detail: 'Sections cannot be nested' },
      });
    });

    it('has an empty reason when the edit gave none', () => {
      expect(fromSectionEdit({ success: false, yaml: 'a: 1' })).toEqual({
        success: false,
        yaml: 'a: 1',
        error: { code: 'section-edit-failed', detail: '' },
      });
    });
  });
});
