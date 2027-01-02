/* LOCAL TIMING PATCH test, never commit. */
import {
  applyPromptVariant,
  discoveriesShareHost,
  discoveriesShareLink,
} from './ad_timing_variant';
const ATTACK_DISCOVERY_DEFAULT = `intro
Output Requirements:
- Think through the problem step by step. Show your reasoning before the json output section. This is the only output that is allowed outside of the defined json schema.
- Use the special {{ field.name fieldValue }} syntax. IMPORTANT - LIMIT the details markdown to 2750 characters and summary to 200 characters! This is to prevent hitting output context limits.`;
const ATTACK_DISCOVERY_REFINE = `Output requirements:
- Think through the problem step by step. Show your reasoning before the JSON output section.
- Return your refined analysis.`;

describe('ad timing variant helpers', () => {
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

  it('detects two discoveries that cite alerts of the same host', () => {
    const docs = [
      { pageContent: '_id,AL1\nhost.name,H1' },
      { pageContent: '_id,AL2\nhost.name,H1' },
      { pageContent: '_id,AL3\nhost.name,H2' },
    ];
    expect(discoveriesShareHost([{ alertIds: ['AL1'] }, { alertIds: ['AL2'] }], docs)).toBe(true);
    expect(discoveriesShareHost([{ alertIds: ['AL1'] }, { alertIds: ['AL3'] }], docs)).toBe(false);
    expect(discoveriesShareHost([{ alertIds: ['AL1', 'AL3'] }], docs)).toBe(false);
  });

  it('links discoveries through a shared host or parent command line, and refines when it cannot tell', () => {
    const docs = [
      { pageContent: '_id,AL1\nhost.name,H1\nprocess.parent.command_line,EXCEL.EXE doc.xlsm' },
      { pageContent: '_id,AL2\nhost.name,H2\nprocess.parent.command_line,EXCEL.EXE doc.xlsm' },
      { pageContent: '_id,AL3\nhost.name,H3\nprocess.parent.command_line,services.exe' },
      { pageContent: '_id,AL4\nhost.name,H3\nprocess.parent.command_line,' },
    ];
    const pair = (a: string, b: string) => [{ alertIds: [a] }, { alertIds: [b] }];
    expect(discoveriesShareLink(pair('AL1', 'AL2'), docs)).toBe(true); // other host, same parent command line
    expect(discoveriesShareLink(pair('AL1', 'AL3'), docs)).toBe(false);
    expect(discoveriesShareLink(pair('AL3', 'AL4'), docs)).toBe(true); // same host
    expect(discoveriesShareLink(pair('AL1', 'AL3'), docs, ['host.name'])).toBe(false);
    expect(
      discoveriesShareLink(pair('AL1', 'AL2'), [
        { pageContent: '_id,AL1' },
        { pageContent: '_id,AL2' },
      ])
    ).toBe(true);
  });
});
