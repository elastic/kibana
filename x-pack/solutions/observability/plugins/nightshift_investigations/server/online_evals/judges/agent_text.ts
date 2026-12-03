/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationEvidenceReaders } from '@kbn/nightshift-investigation-evaluators';
import investigatorInstructions from '../../agents/investigation/instructions/investigator.md.text';
import decisionTreesInstructions from '../../agents/investigation/instructions/decision_trees.text';
import knowledgeWikiInstructions from '../../agents/investigation/instructions/knowledge_wiki.text';
import responseStyleInstructions from '../../agents/investigation/instructions/response_style.md.text';
import semanticMemoryInstructions from '../../agents/investigation/instructions/semantic_memory.text';
import {
  CONNECTOR_MANIFEST_GUIDES,
  CONNECTOR_MANIFEST_INTRO,
  SANDBOX_BASH_TOOL_DESCRIPTION,
} from '../../tools/sandbox_bash/agent_guidance';
import { CONNECTOR_DOCS, CONNECTOR_MANIFEST_PATH } from '../../tools/sandbox_bash/connector_docs';

/** The guidance we write that the investigation agent reads. */
export const OUR_AGENT_TEXT: InvestigationEvidenceReaders['agentText'] = [
  { source: 'investigator instructions', text: investigatorInstructions },
  { source: 'decision tree instructions', text: decisionTreesInstructions },
  { source: 'wiki instructions', text: knowledgeWikiInstructions },
  { source: 'semantic memory instructions', text: semanticMemoryInstructions },
  { source: 'response style instructions', text: responseStyleInstructions },
  { source: 'nightshift_sandbox_bash description', text: SANDBOX_BASH_TOOL_DESCRIPTION },
  {
    source: CONNECTOR_MANIFEST_PATH,
    text: [...CONNECTOR_MANIFEST_INTRO, ...CONNECTOR_MANIFEST_GUIDES].join('\n'),
  },
  ...CONNECTOR_DOCS.map(({ path, content }) => ({ source: path, text: content })),
];
