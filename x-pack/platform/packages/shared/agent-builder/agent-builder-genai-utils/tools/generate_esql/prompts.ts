/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BaseMessageLike } from '@langchain/core/messages';
import { EsResourceType } from '@kbn/agent-builder-common';
import type { ResolvedResourceWithSampling } from '../utils/resources';
import { formatResourceWithSampledValues } from '../utils/resources';
import type { Action } from './actions';
import { formatAction, isRequestDocumentationAction } from './actions';
import { getEsqlInstructions } from './prompts/instructions_template';
import type { EsqlLoadedDocumentation } from './documentation';
import { EsqlDocEntry } from './documentation';

// followed by a blank line, so that the prompt is unchanged when there is no additional context
const formatAdditionalContext = (additionalContext?: string): string =>
  additionalContext ? `<additional-context>\n${additionalContext}\n</additional-context>\n\n` : '';

export const createRequestDocumentationPrompt = ({
  nlQuery,
  resource,
  documentation,
  additionalContext,
}: {
  nlQuery: string;
  resource: ResolvedResourceWithSampling;
  documentation: EsqlLoadedDocumentation;
  additionalContext?: string;
}): BaseMessageLike[] => {
  return [
    [
      'system',
      `You are an Elasticsearch assistant that helps with writing ES|QL queries.

Your current task is to examine the information provided by the user, and to request documentation
from the ES|QL handbook to help you get the right information needed to generate a query.
That documentation will be used in a later step to actually generate the query.

${getDocumentationSection({ resource, documentation })}`,
    ],
    [
      'user',
      `Your task is to write a single, valid ES|QL query based on the following information:

<user-query>
${nlQuery}
</user-query>

${formatAdditionalContext(additionalContext)}${formatResourceWithSampledValues({ resource })}

Now, based on that information, request documentation from the ES|QL handbook to help you get the right information needed to generate a query.`,
    ],
  ];
};

// Variant used when the resource (field stats) is not yet available — e.g. when pre-fetching
// docs in parallel with index discovery. Keyword selection is based on NL query alone.
export const createRequestDocumentationPromptNoResource = ({
  nlQuery,
  documentation,
  additionalContext,
}: {
  nlQuery: string;
  documentation: EsqlLoadedDocumentation;
  additionalContext?: string;
}): BaseMessageLike[] => {
  return [
    [
      'system',
      `You are an Elasticsearch assistant that helps with writing ES|QL queries.

Your current task is to examine the user's query and request documentation
from the ES|QL handbook that will be needed to generate a valid ES|QL query.

${getDocumentationSection({ documentation })}`,
    ],
    [
      'user',
      `Your task is to write a single, valid ES|QL query based on the following information:

<user-query>
${nlQuery}
</user-query>

${formatAdditionalContext(
  additionalContext
)}Now, based on that information, request documentation from the ES|QL handbook to help you get the right information needed to generate a query.`,
    ],
  ];
};

/** Tells the model which sources the query must read, and which it may switch to. */
export interface SourceGuidance {
  /** The sources the query reads, exactly as they follow the source command. */
  target: string;
  /** Sources the query may switch to when the user asks for other data; none when absent. */
  availableSources?: string[];
}

const formatSourceGuidance = ({ target, availableSources }: SourceGuidance): string => {
  if (!availableSources) {
    return `## Sources

Read exactly these sources: \`${target}\`, with the same names, wildcards and exclusions.`;
  }
  return `## Sources

The query being edited reads \`${target}\`. Keep reading exactly these sources, with the same names, wildcards and exclusions, unless the user asks for other data. A value to filter on, such as "only errors", is a WHERE condition, not a request for other data, even when a source name contains it.

When the user asks for other data, read only sources from this list; a family such as \`logs-nginx*\` can be read as written:

<available-sources>
${availableSources.join('\n')}
</available-sources>`;
};

export const createGenerateEsqlPrompt = ({
  nlQuery,
  resource,
  documentation,
  previousActions,
  additionalInstructions,
  additionalContext,
  rowLimit,
  disableNamedParams,
  sourceGuidance,
}: {
  nlQuery: string;
  resource: ResolvedResourceWithSampling;
  documentation: EsqlLoadedDocumentation;
  previousActions: Action[];
  additionalInstructions?: string;
  additionalContext?: string;
  rowLimit?: number;
  disableNamedParams?: boolean;
  sourceGuidance?: SourceGuidance;
}): BaseMessageLike[] => {
  // always add the extended documentation of a command if the agent requested doc about it
  const isDocRequested = (command: string) =>
    previousActions.some(
      (a) => isRequestDocumentationAction(a) && a.requestedKeywords.includes(command)
    );
  const tsDocRequested = isDocRequested('TS');
  const promqlDocRequested = isDocRequested('PROMQL');

  return [
    [
      'system',
      `You are an Elasticsearch assistant that helps with writing ES|QL queries.
Given a natural language query, you will generate an ES|QL query that can be executed against the data source.

# Current task

Your current task is to respond to the user's question by providing a valid ES|QL query.

Please use the information accessible from your past actions when relevant.

${getDocumentationSection({
  resource,
  documentation,
  tsDocRequested,
  promqlDocRequested,
})}

## Instructions

${getEsqlInstructions({ defaultLimit: rowLimit, disableNamedParams })}

${
  additionalInstructions
    ? `<user-instructions>\n${additionalInstructions}\n</user-instructions>

*Note: When conflicting, user instructions should take precedence over the default instructions.*`
    : ''
}

Take your time and think step by step about the natural language query and how to convert it into ES|QL.

Format any ES|QL query as follows:
 \`\`\`esql
 <query>
 \`\`\`
`,
    ],
    [
      'user',
      `Your task is to write a single, valid ES|QL query based on the following information:

## Context

<user-query>
${nlQuery}
</user-query>

${additionalContext ? `<additional-context>\n${additionalContext}\n</additional-context>` : ''}

${formatResourceWithSampledValues({ resource })}

${sourceGuidance ? formatSourceGuidance(sourceGuidance) : ''}

Now, based on that information, please generate the ES|QL query.`,
    ],
    ...previousActions.flatMap((a) => formatAction(a)),
  ];
};

const getDocumentationSection = ({
  resource,
  documentation,
  tsDocRequested = false,
  promqlDocRequested = false,
}: {
  resource?: ResolvedResourceWithSampling;
  documentation: EsqlLoadedDocumentation;
  tsDocRequested?: boolean;
  promqlDocRequested?: boolean;
}): string => {
  const isTsdb = resource?.isTsdb || tsDocRequested;
  const isDataset = resource?.type === EsResourceType.dataset;

  return `# ES|QL Documentation

<syntax-overview>
${documentation.getDocContent(EsqlDocEntry.syntax)}
</syntax-overview>
${
  isTsdb
    ? `\n<tsds-documentation>
${documentation.getDocContent(EsqlDocEntry.tsQueries)}
</tsds-documentation>`
    : ''
}${
    promqlDocRequested
      ? `\n<promql-documentation>
${documentation.getDocContent(EsqlDocEntry.promqlQueries)}
</promql-documentation>`
      : ''
  }${
    isDataset
      ? `\n<dataset-documentation>
${documentation.getDocContent(EsqlDocEntry.datasetQueries)}
</dataset-documentation>`
      : ''
  }

<esql-examples>
${documentation.getDocContent(EsqlDocEntry.examples)}
</esql-examples>`;
};
