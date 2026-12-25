/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  FidelityConstruct,
  FidelityReport,
  FidelityVerdict,
  GeneratedWorkflow,
} from '../../types';

const FIDELITY_LABEL: Record<FidelityVerdict, string> = {
  translated: '🟢 Full',
  partial: '🟡 Partial',
  untranslatable: '🔴 Untranslatable',
};

const list = (items: string[], empty: string) =>
  items.length ? items.map((i) => `- ${i}`).join('\n') : empty;

/** Keep table cells on one line and escape column delimiters. */
const cell = (value: string | null) =>
  (value ?? '-')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/\s*\n\s*/g, ' ');

const getActionVerdict = (rows: FidelityConstruct[]): FidelityVerdict =>
  rows.some((r) => r.verdict === 'untranslatable')
    ? 'untranslatable'
    : rows.some((r) => r.verdict === 'partial')
      ? 'partial'
      : 'translated';

export const renderUnsupportedWorkflow = (unsupportedReasons: string[]): string =>
  `## Translation summary\n\nUntranslatable\n\n## Translation gaps\n\n### Untranslatable\n\n${list(unsupportedReasons, '')}`;

export const renderFidelityReport = (
  generatedWorkflow: GeneratedWorkflow,
  markers: Record<'partial' | 'untranslatable', boolean>,
  fidelityReport?: FidelityReport
): string => {
  const constructs = fidelityReport?.constructs ?? [];
  const counts = { translated: 0, partial: 0, untranslatable: 0 };
  const groups = new Map<string | number, FidelityConstruct[]>();
  constructs.forEach((row, index) => {
    counts[row.verdict]++;
    // A workflow-level finding has no Action GUID and must stand on its own.
    const key = row.action_guid ?? index;
    const group = groups.get(key);
    if (group) {
      group.push(row);
    } else {
      groups.set(key, [row]);
    }
  });
  const actions = Array.from(groups.values());
  const sections = [
    '## Translation summary',
    `Constructs — Full: ${counts.translated} · Partial: ${counts.partial} · Untranslatable: ${counts.untranslatable}`,
  ];

  const gaps: string[] = [];
  const addGaps = (verdict: 'partial' | 'untranslatable', heading: string) => {
    if (!counts[verdict] && !markers[verdict]) {
      return;
    }
    gaps.push(`### ${heading}`);
    if (!counts[verdict]) {
      gaps.push(
        '#### Workflow',
        verdict === 'partial'
          ? 'Review the `# Partial:` comments or remaining `REPLACE_ME` values in Translation.'
          : 'Review the `# Untranslatable:` comments in Translation.'
      );
      return;
    }
    let actionNumber = 0;
    actions.forEach((group) => {
      const findings = group.filter((r) => r.verdict === verdict);
      if (!findings.length) {
        return;
      }
      const { action_name: name, target } = findings[0];
      const shared = target && findings.every((r) => r.target === target);
      actionNumber++;
      gaps.push(`#### ${actionNumber}. ${cell(name)}${shared ? ` — ${target}` : ''}`);
      for (const row of findings) {
        if (!shared && row.target) {
          gaps.push(`**Workflow step:** ${row.target}`);
        }
        gaps.push(row.reason);
        if (row.remediation) {
          gaps.push(`**Resolution:** ${row.remediation}`);
        }
      }
    });
  };

  addGaps('untranslatable', 'Untranslatable');
  if (!generatedWorkflow.valid) {
    gaps.push(
      '### Failed',
      '#### Workflow validation',
      list(generatedWorkflow.errors, 'Workflow validation failed.')
    );
  }
  addGaps('partial', 'Partial');
  if (gaps.length) {
    sections.push('## Translation gaps', ...gaps);
  }

  const resources = constructs.filter((r) => r.construct === 'resource');
  if (resources.length) {
    sections.push(
      '## Resources',
      list(
        resources.map((r) => r.intent),
        ''
      )
    );
  }

  const next = Array.from(new Set(fidelityReport?.further_actions));
  if (next.length) {
    sections.push('## Next steps', next.map((s, i) => `${i + 1}. ${s}`).join('\n'));
  }

  const mapping = actions.filter(([row]) => row.action_guid !== null);
  if (mapping.length) {
    sections.push(
      '## Action-to-step mapping',
      [
        '| Tines Action | Workflow step | Intent | Status |',
        '| --- | --- | --- | --- |',
        ...mapping.map((group) => {
          const [action] = group;
          const targets = [...new Set(group.map((r) => r.target).filter(Boolean))].join(', ');
          return `| ${cell(action.action_name)} | ${cell(targets || null)} | ${cell(action.intent)} | ${FIDELITY_LABEL[getActionVerdict(group)]} |`;
        }),
      ].join('\n')
    );
  }
  return sections.join('\n\n');
};
