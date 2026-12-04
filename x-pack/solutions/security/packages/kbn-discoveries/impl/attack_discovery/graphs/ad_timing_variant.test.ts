/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/* Test for the timing levers test build (security-team#20887), not for merge. */
import {
  aliasAlertIds,
  applyPromptVariant,
  choosePrefix,
  countOtherHexTokens,
  normalizeAlias,
  restoreAlertIds,
  restoreAlertIdsWithStats,
  scrubAliasesInText,
} from './ad_timing_variant';
const ATTACK_DISCOVERY_DEFAULT = `intro
Output Requirements:
- Think through the problem step by step. Show your reasoning before the json output section. This is the only output that is allowed outside of the defined json schema.
- Use the special {{ field.name fieldValue }} syntax. IMPORTANT - LIMIT the details markdown to 2750 characters and summary to 200 characters! This is to prevent hitting output context limits.`;
const ATTACK_DISCOVERY_REFINE = `Output requirements:
- Think through the problem step by step. Show your reasoning before the JSON output section.
- Return your refined analysis.`;

const hex = (c: string) => c.repeat(64);

describe('ad timing variant helpers', () => {
  it('aliases only the _id line and restores the original tokens', () => {
    const docs = [
      { pageContent: `@timestamp,x\n_id,${hex('a')}\nfile.name,${hex('b')}`, metadata: {} },
      { pageContent: `_id,${hex('c')}\nhost.name,h`, metadata: {} },
    ];
    const { alerts, aliasToToken } = aliasAlertIds(docs as never);
    expect(alerts[0].pageContent).toBe(`@timestamp,x\n_id,A1\nfile.name,${hex('b')}`);
    expect(alerts[1].pageContent).toBe(`_id,A2\nhost.name,h`);
    expect(restoreAlertIds([{ alertIds: ['A2', 'A1', 'A99'] }] as never, aliasToToken)).toEqual([
      { alertIds: [hex('c'), hex('a'), 'A99'] },
    ]);
  });

  it('rewrites the reasoning and limit sentences and reports what it applied', () => {
    const prompts = { default: ATTACK_DISCOVERY_DEFAULT, refine: ATTACK_DISCOVERY_REFINE } as never;
    const {
      prompts: out,
      applied,
      notApplied,
    } = applyPromptVariant(prompts, {
      noReasoning: true,
      shortDetails: true,
    });
    expect(notApplied).toEqual([]);
    expect(applied).toEqual(['noReasoning:default', 'noReasoning:refine', 'shortDetails:default']);
    expect(out.default).not.toContain('Show your reasoning');
    expect(out.default).toContain('500 characters');
    expect(out.refine).not.toContain('Show your reasoning');
  });

  it('rewords the reasoning instruction without removing it', () => {
    const prompts = { default: ATTACK_DISCOVERY_DEFAULT, refine: ATTACK_DISCOVERY_REFINE } as never;
    const {
      prompts: out,
      applied,
      notApplied,
    } = applyPromptVariant(prompts, {
      explainReasoning: true,
    });
    expect(notApplied).toEqual([]);
    expect(applied).toEqual(['explainReasoning:default', 'explainReasoning:refine']);
    expect(out.default).toContain('Explain your analysis before the json output section.');
    expect(out.refine).toContain('Explain your analysis before the JSON output section.');
    expect(out.default).not.toContain('Show your reasoning');
  });

  it('changes nothing for an empty variant', () => {
    const prompts = { default: ATTACK_DISCOVERY_DEFAULT, refine: ATTACK_DISCOVERY_REFINE } as never;
    const { prompts: out, applied } = applyPromptVariant(prompts, {});
    expect(applied).toEqual([]);
    expect(out).toEqual(prompts);
  });

  it('picks a prefix that does not already occur in the alert text', () => {
    const docs = [{ pageContent: `_id,${hex('a')}\nrule.name,Rule A1 fired`, metadata: {} }];
    expect(choosePrefix(docs as never)).toBe('AL');
    const { alerts, aliasToToken, prefix } = aliasAlertIds(docs as never);
    expect(prefix).toBe('AL');
    expect(alerts[0].pageContent).toBe(`_id,AL1\nrule.name,Rule A1 fired`);
    expect(aliasToToken.get('AL1')).toBe(hex('a'));
  });

  it('counts the 64-hex tokens left outside the _id line', () => {
    const docs = [
      {
        pageContent: `_id,${hex('a')}\nfile.hash.sha256,${hex('b')}\nfile.name,${hex('c')}`,
        metadata: {},
      },
    ];
    expect(countOtherHexTokens(docs as never)).toBe(2);
  });

  it('normalizes aliases the model wrote with quotes, backticks or lower case', () => {
    expect(normalizeAlias(' `a12`, ')).toBe('A12');
    expect(normalizeAlias('"A3"')).toBe('A3');
  });

  it('restores normalized aliases, counts unknown aliases and aliases leaked into the text', () => {
    const docs = [
      { pageContent: `_id,${hex('a')}`, metadata: {} },
      { pageContent: `_id,${hex('b')}`, metadata: {} },
    ];
    const { aliasToToken } = aliasAlertIds(docs as never);
    const { insights, stats } = restoreAlertIdsWithStats(
      [
        {
          alertIds: ['A1', ' `a2`', 'A77'],
          title: 't',
          summaryMarkdown: 'see A2',
          detailsMarkdown: 'd',
          entitySummaryMarkdown: '',
        },
      ] as never,
      aliasToToken
    );
    expect(insights?.[0].alertIds).toEqual([hex('a'), hex('b'), 'A77']);
    expect(stats).toEqual({
      restored: 1,
      restoredAfterNormalizing: 1,
      unknown: 1,
      aliasesInText: 1,
    });
    expect(restoreAlertIds(null, aliasToToken)).toBeNull();
  });

  it('scrubs alias citations from the text fields', () => {
    expect(
      scrubAliasesInText('certutil decoded a file (AL8\u2013AL9). Then AL12 ran.', 'AL')
    ).toEqual({
      text: 'certutil decoded a file. Then ran.',
      removed: 2,
    });
    expect(scrubAliasesInText('Rule A1 fired', 'AL')).toEqual({
      text: 'Rule A1 fired',
      removed: 0,
    });
  });
});
