/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  GuidedApiSampleData,
  GuidedApiSampleDocument,
} from '../../common/guided_api_sample_data';

export const URL_PLACEHOLDER = 'https://your-elasticsearch-url';
export const API_KEY_PLACEHOLDER = 'YOUR_API_KEY';

/** Escapes user input as a double-quoted string literal, valid in Python, JavaScript, Java, Go, Rust and C#. */
export const quote = (value: string): string => JSON.stringify(value);

/** A double-quoted Ruby string, with `#` escaped so `#{...}` is not interpolated. */
export const rubyQuote = (value: string): string => quote(value).replaceAll('#', '\\#');

/** A JSON string inside the single-quoted cURL request body. */
export const curlQuote = (value: string): string => quote(value).replaceAll("'", `'\\''`);

/** A comma-separated list of the vector's numbers, for array literals in any language. */
export const formatVector = (vector: readonly number[]): string => vector.join(', ');

/** A comma-separated list of float literals (`0.1f`), for Java and C#. */
export const formatFloatVector = (vector: readonly number[]): string =>
  vector.map((value) => `${value}f`).join(', ');

/** A bulk request body that indexes each document, as NDJSON lines. */
export const consoleBulk = (documents: readonly GuidedApiSampleDocument[]): string =>
  documents.map(({ source }) => `{ "index": {} }\n${JSON.stringify(source)}`).join('\n');

/** Substitutes the deployment endpoint into a snippet. The API key stays a placeholder. */
export const fillSnippet = (snippet: string, elasticsearchUrl: string): string =>
  snippet.replaceAll(URL_PLACEHOLDER, elasticsearchUrl);

interface CurlRequestParams {
  url: string;
  method: string;
  path: string;
  contentType: string;
  body: string;
}

/** A cURL command with API key auth. `--data-binary` keeps the newlines that bulk NDJSON bodies need. */
export const curlRequest = ({ url, method, path, contentType, body }: CurlRequestParams): string =>
  `curl -X ${method} "${url}/${path}" \\
  --header "Authorization: ApiKey ${API_KEY_PLACEHOLDER}" \\
  --header "Content-Type: ${contentType}" \\
  --data-binary '${body}'`;

/** cURL requests that create the example index and load its documents. */
export const curlIngest = ({ indexName, mappings, documents }: GuidedApiSampleData): string =>
  `${curlRequest({
    url: URL_PLACEHOLDER,
    method: 'PUT',
    path: indexName,
    contentType: 'application/json',
    body: JSON.stringify({ mappings }, null, 2),
  })}

${curlRequest({
  url: URL_PLACEHOLDER,
  method: 'POST',
  path: `${indexName}/_bulk?pretty`,
  contentType: 'application/x-ndjson',
  body: `${consoleBulk(documents)}\n`,
})}
`;

interface ConsoleApiParams {
  sampleData: GuidedApiSampleData;
  createComment: string;
  bulkComment: string;
}

/** Console request for an example. Run loads these same mappings and documents. */
export const toConsoleApi = ({
  sampleData: { indexName, mappings, documents },
  createComment,
  bulkComment,
}: ConsoleApiParams): string =>
  `# ${createComment}
PUT ${indexName}
${JSON.stringify({ mappings }, null, 2)}

# ${bulkComment}
POST ${indexName}/_bulk
${consoleBulk(documents)}`;
