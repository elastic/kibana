/*
 * LOCAL-ONLY TIMING PATCH for security-team#20887. Never commit.
 *
 * Reads a small variant file on every graph invocation so the timing levers can be switched between runs without
 * restarting Kibana. Without the file (or with every flag false) nothing changes: alert id aliases (shipped in
 * #311120) stay on, refine always runs.
 *   longIds      : turns the shipped alert id aliasing off (long `_id` values in the prompt), for the A/B against it
 *   skipRefine   : the refine node returns the unrefined results without a model call
 *   noReasoning  : the prompts no longer ask for visible reasoning before the JSON
 *   shortDetails : the details markdown limit in the generate prompt is lowered to 500 characters (summary 150)
 */
import fs from 'fs';

import type { CombinedPrompts } from '.';

export interface AdTimingVariant {
  name?: string;
  /** evaluation switch: do not alias alert ids (the behavior before #311120), to compare against the shipped aliasing */
  longIds?: boolean;
  skipRefine?: boolean;
  /** run refine only when two discoveries of the unrefined result touch a common host (a sign of one attack in pieces) */
  refineIfFragmented?: boolean;
  /** like refineIfFragmented, but two discoveries also count as linked when they share a parent process command line */
  refineIfLinked?: boolean;
  noReasoning?: boolean;
  /** rewords "Show your reasoning" to "Explain your analysis" (the wording of the open fix for Opus 5.5 content-filter refusals) */
  explainReasoning?: boolean;
  shortDetails?: boolean;
  /** overhead levers (not graph levers): see poll_for_workflow_completion and the workflow engine patch */
  fastPoll?: boolean;
  nudge?: boolean;
}

const VARIANT_FILE =
  process.env.AD_TIMING_VARIANT_FILE ?? `${process.env.HOME ?? ''}/.config/ad-timing/variant.json`;

export const readAdTimingVariant = (): AdTimingVariant => {
  try {
    return JSON.parse(fs.readFileSync(VARIANT_FILE, 'utf8')) as AdTimingVariant;
  } catch (e) {
    return {};
  }
};

/** True when at least two discoveries cite alerts of a common host.name value (anonymized or not): one attack may be split in pieces. */
export const discoveriesShareHost = (
  discoveries: ReadonlyArray<{ alertIds?: readonly string[] }>,
  docs: ReadonlyArray<{ pageContent: string }>
): boolean => {
  const hostOfId = new Map<string, string>();
  for (const { pageContent } of docs) {
    const id = /^_id,(.*)$/m.exec(pageContent)?.[1]?.trim();
    const host = /^host\.name,(.*)$/m.exec(pageContent)?.[1]?.trim();
    if (id && host) hostOfId.set(id, host);
  }
  const hostSets = discoveries.map(
    ({ alertIds }) =>
      new Set((alertIds ?? []).map((id) => hostOfId.get(id)).filter((h): h is string => h != null))
  );
  return hostSets.some((hosts, i) =>
    hostSets.slice(i + 1).some((other) => [...hosts].some((host) => other.has(host)))
  );
};

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * True when two discoveries cite alerts that share a value of one of the link fields (default: host.name or the parent
 * process command line), or when none of the alerts carries any of the fields (the rule cannot tell, so refine should run).
 */
export const discoveriesShareLink = (
  discoveries: ReadonlyArray<{ alertIds?: readonly string[] }>,
  docs: ReadonlyArray<{ pageContent: string }>,
  fields: readonly string[] = ['host.name', 'process.parent.command_line']
): boolean => {
  const patterns = fields.map((field) => new RegExp(`^${escapeRegExp(field)},(.*)$`, 'm'));
  const valuesOfId = new Map<string, string[]>();
  let anyField = false;
  for (const { pageContent } of docs) {
    const id = /^_id,(.*)$/m.exec(pageContent)?.[1]?.trim();
    const values = patterns.flatMap((pattern, index) => {
      const value = pattern.exec(pageContent)?.[1]?.trim();
      return value ? [`${fields[index]}=${value}`] : [];
    });
    if (values.length > 0) anyField = true;
    if (id) valuesOfId.set(id, values);
  }
  if (!anyField) return true;
  const valueSets = discoveries.map(
    ({ alertIds }) => new Set((alertIds ?? []).flatMap((id) => valuesOfId.get(id) ?? []))
  );
  return valueSets.some((values, i) =>
    valueSets.slice(i + 1).some((other) => [...values].some((value) => other.has(value)))
  );
};

const REASONING_DEFAULT =
  '- Think through the problem step by step. Show your reasoning before the json output section. This is the only output that is allowed outside of the defined json schema.';
const REASONING_REFINE =
  '- Think through the problem step by step. Show your reasoning before the JSON output section.';
const LIMITS_DEFAULT =
  'LIMIT the details markdown to 2750 characters and summary to 200 characters!';

export const applyPromptVariant = (
  prompts: CombinedPrompts,
  variant: AdTimingVariant
): { prompts: CombinedPrompts; applied: string[]; notApplied: string[] } => {
  let { default: defaultPrompt, refine } = prompts;
  const applied: string[] = [];
  const notApplied: string[] = [];
  const swap = (text: string, from: string, to: string, label: string): string => {
    if (text.includes(from)) {
      applied.push(label);
      return text.replace(from, to);
    }
    notApplied.push(label);
    return text;
  };
  if (variant.noReasoning) {
    defaultPrompt = swap(
      defaultPrompt,
      REASONING_DEFAULT,
      '- Output only the JSON. Do not write any reasoning or other text outside the JSON.',
      'noReasoning:default'
    );
    refine = swap(
      refine,
      REASONING_REFINE,
      '- Output only the JSON. Do not write any reasoning or other text outside the JSON.',
      'noReasoning:refine'
    );
  }
  if (variant.explainReasoning && !variant.noReasoning) {
    defaultPrompt = swap(
      defaultPrompt,
      REASONING_DEFAULT,
      REASONING_DEFAULT.replace('Show your reasoning', 'Explain your analysis'),
      'explainReasoning:default'
    );
    refine = swap(
      refine,
      REASONING_REFINE,
      REASONING_REFINE.replace('Show your reasoning', 'Explain your analysis'),
      'explainReasoning:refine'
    );
  }
  if (variant.shortDetails) {
    defaultPrompt = swap(
      defaultPrompt,
      LIMITS_DEFAULT,
      'LIMIT the details markdown to 500 characters and summary to 150 characters!',
      'shortDetails:default'
    );
  }
  return { prompts: { ...prompts, default: defaultPrompt, refine }, applied, notApplied };
};
