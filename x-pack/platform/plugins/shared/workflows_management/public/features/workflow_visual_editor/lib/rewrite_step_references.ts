/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeRegExp } from 'lodash';
import { isMap, isScalar, isSeq, parseDocument, Scalar, visit } from 'yaml';
import { appendPathSegment } from './reference_path';
import { detectYamlFormat, stringifyWithFormat } from './yaml_format';
import { applyTextEdits, hasContentOf, planScalarEdit } from './yaml_text_edit';
import type { TextEdit } from './yaml_text_edit';

const PLAIN_NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const AWAIT_EXECUTIONS_TYPE = 'workflow.awaitExecutions';
/** What may not come right before `steps`: it would make it the tail of another name or path. */
const ROOT_BOUNDARY = '(^|[^A-Za-z0-9_.\\]])';

/**
 * Rewrites `steps.<oldName>` and `steps["<oldName>"]` in every string value of the workflow to
 * point at `newName`, so a renamed step keeps the references to it. A mention in plain prose is
 * rewritten too, as a reference can't be told from text outside `{{ }}`. The step is also renamed
 * in the `from-steps` list of a `workflow.awaitExecutions` step, which holds literal names.
 * Each value that changes is written again where it stands: the rest of the file is as it was.
 * Returns the input unchanged when nothing refers to the step or the YAML can't be read.
 */
export const rewriteStepReferences = (
  yamlString: string,
  oldName: string,
  newName: string
): string => {
  if (!oldName || oldName === newName) return yamlString;
  const doc = parseDocument(yamlString);
  if (doc.errors.length > 0) return yamlString;
  const format = detectYamlFormat(yamlString, doc);

  const replacement = appendPathSegment('steps', newName);
  const patterns = [
    new RegExp(
      `${ROOT_BOUNDARY}steps\\[\\s*"${escapeRegExp(JSON.stringify(oldName).slice(1, -1))}"\\s*\\]`,
      'g'
    ),
    new RegExp(`${ROOT_BOUNDARY}steps\\[\\s*'${escapeRegExp(oldName)}'\\s*\\]`, 'g'),
  ];
  if (PLAIN_NAME.test(oldName)) {
    patterns.push(
      new RegExp(`${ROOT_BOUNDARY}steps\\.${escapeRegExp(oldName)}(?![A-Za-z0-9_-])`, 'g')
    );
  }

  const rewriteText = (text: string): string =>
    patterns.reduce(
      (current, pattern) => current.replace(pattern, (_all, before) => `${before}${replacement}`),
      text
    );

  let changed = false;
  /** One edit per changed value; `undefined` once a value cannot be written where it stands. */
  let edits: TextEdit[] | undefined = [];
  const record = (edit: TextEdit | undefined): void => {
    changed = true;
    edits = edit && edits ? [...edits, edit] : undefined;
  };

  visit(doc, {
    Map(_key, node) {
      if (node.get('type') !== AWAIT_EXECUTIONS_TYPE) return;
      const input = node.get('with', true);
      const fromSteps = isMap(input) ? input.get('from-steps', true) : undefined;
      if (!isSeq(fromSteps)) return;
      fromSteps.items.forEach((item) => {
        if (!isScalar(item) || item.value !== oldName) return;
        item.value = newName;
        record(planScalarEdit(item, format));
      });
    },
    Scalar(key, node) {
      if (key === 'key' || typeof node.value !== 'string') return;
      const next = rewriteText(node.value);
      if (next === node.value) return;
      const isBlock = node.type === Scalar.BLOCK_LITERAL || node.type === Scalar.BLOCK_FOLDED;
      // A block scalar is edited in its own text: its lines keep their indentation and folding.
      const raw = node.range ? yamlString.slice(node.range[0], node.range[1]) : '';
      const rawNext = isBlock ? rewriteText(raw) : raw;
      node.value = next;
      record(
        isBlock && node.range && rawNext !== raw
          ? { start: node.range[0], end: node.range[1], text: rawNext }
          : isBlock
            ? undefined
            : planScalarEdit(node, format)
      );
    },
  });
  if (!changed) return yamlString;
  if (edits) {
    const text = applyTextEdits(yamlString, edits);
    if (hasContentOf(text, doc)) return text;
  }
  return stringifyWithFormat(doc, format);
};
