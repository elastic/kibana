/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { HOME_PATHS } from '../../common/constants';
import { API_KEY_PLACEHOLDER, ELASTICSEARCH_URL_PLACEHOLDER } from './constants';
import type { WizardDocumentationEntry, WizardHomeCard } from './types';

export const GUIDED_API_HOME_CARD: WizardHomeCard = {
  key: 'guidedApi',
  path: HOME_PATHS.guidedApi,
  title: i18n.translate('xpack.elasticsearchHome.wizards.guidedApi.title', {
    defaultMessage: 'Guided API setup',
  }),
  getDescription: () =>
    i18n.translate('xpack.elasticsearchHome.integratedHome.wizardCards.guidedApi', {
      defaultMessage: 'Step-by-step guides for using the API to set up your application.',
    }),
};

export const SEMANTIC_INDEX_NAME = 'my_semantic_vectors';
export const DENSE_INDEX_NAME = 'my_dense_vectors';

export type CodeLanguage = 'python' | 'javascript' | 'java';

export type InstallLanguage = CodeLanguage | 'go' | 'dotnet' | 'php' | 'ruby' | 'rust';

const YELLOWSTONE =
  'Yellowstone National Park spans Wyoming, Montana, and Idaho, covering over 2.2 million acres. It is famous for the geyser Old Faithful and sits atop the Yellowstone Caldera, a supervolcano.';
const YOSEMITE =
  'Yosemite National Park covers over 750,000 acres in California. A UNESCO World Heritage Site, it is best known for its granite cliffs, waterfalls, and giant sequoia trees.';
const ROCKY =
  'Rocky Mountain National Park is known for its mountainous terrain, including Longs Peak, the highest in the park. It is a popular destination for hiking, camping, and wildlife viewing.';

const quoted = (value: string): string => JSON.stringify(value);

const clientHeader = `client = Elasticsearch(
    "${ELASTICSEARCH_URL_PLACEHOLDER}",
    api_key="${API_KEY_PLACEHOLDER}",
)`;

const jsClientHeader = `const client = new Client({
  node: "${ELASTICSEARCH_URL_PLACEHOLDER}",
  auth: { apiKey: "${API_KEY_PLACEHOLDER}" },
});`;

export const GENERATE_EMBEDDINGS_CODE: Record<CodeLanguage, string> = {
  python: `from elasticsearch import Elasticsearch

${clientHeader}

client.indices.create(
    index="${SEMANTIC_INDEX_NAME}",
    mappings={
        "properties": {
            "content": {"type": "text", "copy_to": "semantic_content"},
            "semantic_content": {"type": "semantic_text"},
        }
    },
)

client.bulk(
    operations=[
        {"index": {"_index": "${SEMANTIC_INDEX_NAME}"}},
        {"content": ${quoted(YELLOWSTONE)}},
        {"index": {"_index": "${SEMANTIC_INDEX_NAME}"}},
        {"content": ${quoted(YOSEMITE)}},
        {"index": {"_index": "${SEMANTIC_INDEX_NAME}"}},
        {"content": ${quoted(ROCKY)}},
    ],
)
`,
  javascript: `import { Client } from "@elastic/elasticsearch";

${jsClientHeader}

await client.indices.create({
  index: "${SEMANTIC_INDEX_NAME}",
  mappings: {
    properties: {
      content: { type: "text", copy_to: "semantic_content" },
      semantic_content: { type: "semantic_text" },
    },
  },
});

await client.bulk({
  operations: [
    { index: { _index: "${SEMANTIC_INDEX_NAME}" } },
    { content: ${quoted(YELLOWSTONE)} },
    { index: { _index: "${SEMANTIC_INDEX_NAME}" } },
    { content: ${quoted(YOSEMITE)} },
    { index: { _index: "${SEMANTIC_INDEX_NAME}" } },
    { content: ${quoted(ROCKY)} },
  ],
});
`,
  java: `import co.elastic.clients.elasticsearch.ElasticsearchClient;
import co.elastic.clients.elasticsearch._helpers.bulk.BulkIngester;

import java.io.IOException;
import java.util.List;
import java.util.Map;

public class GenerateEmbeddings {

    private static final List<String> TEXTS = List.of(
        ${quoted(YELLOWSTONE)},
        ${quoted(YOSEMITE)},
        ${quoted(ROCKY)}
    );

    public static void main(String[] args) throws IOException {
        try (ElasticsearchClient client = ElasticsearchClient.of(builder -> builder
                .host("${ELASTICSEARCH_URL_PLACEHOLDER}")
                .apiKey("${API_KEY_PLACEHOLDER}"));
             BulkIngester<Void> ingester = BulkIngester.of(bulk -> bulk.client(client))) {

            client.indices().create(create -> create
                .index("${SEMANTIC_INDEX_NAME}")
                .mappings(mappings -> mappings
                    .properties("content", property -> property.text(text -> text.copyTo("semantic_content")))
                    .properties("semantic_content", property -> property.semanticText(semantic -> semantic))));

            TEXTS.forEach(text -> ingester.add(operation -> operation
                .index(index -> index
                    .index("${SEMANTIC_INDEX_NAME}")
                    .document(Map.of("content", text)))));
        }
    }
}
`,
};

export const STORE_EMBEDDINGS_CODE: Record<CodeLanguage, string> = {
  python: `from elasticsearch import Elasticsearch

${clientHeader}

client.indices.create(
    index="${DENSE_INDEX_NAME}",
    mappings={
        "properties": {
            "vector": {"type": "dense_vector"},
            "text": {"type": "text"},
        }
    },
)

client.bulk(
    operations=[
        {"index": {"_index": "${DENSE_INDEX_NAME}"}},
        {"text": ${quoted(YELLOWSTONE)}, "vector": [0.12, -0.04, 0.88, 0.21, 0.55]},
        {"index": {"_index": "${DENSE_INDEX_NAME}"}},
        {"text": ${quoted(YOSEMITE)}, "vector": [0.4, 0.5, 0.82, -0.3, -0.1]},
        {"index": {"_index": "${DENSE_INDEX_NAME}"}},
        {"text": ${quoted(ROCKY)}, "vector": [0.2, 0.18, 0.32, -0.5, -0.01]},
    ],
)
`,
  javascript: `import { Client } from "@elastic/elasticsearch";

${jsClientHeader}

await client.indices.create({
  index: "${DENSE_INDEX_NAME}",
  mappings: {
    properties: {
      text: { type: "text" },
      vector: { type: "dense_vector" },
    },
  },
});

await client.bulk({
  operations: [
    { index: { _index: "${DENSE_INDEX_NAME}" } },
    { text: ${quoted(YELLOWSTONE)}, vector: [0.12, -0.04, 0.88, 0.21, 0.55] },
    { index: { _index: "${DENSE_INDEX_NAME}" } },
    { text: ${quoted(YOSEMITE)}, vector: [0.4, 0.5, 0.82, -0.3, -0.1] },
    { index: { _index: "${DENSE_INDEX_NAME}" } },
    { text: ${quoted(ROCKY)}, vector: [0.2, 0.18, 0.32, -0.5, -0.01] },
  ],
});
`,
  java: `import co.elastic.clients.elasticsearch.ElasticsearchClient;
import co.elastic.clients.elasticsearch._helpers.bulk.BulkIngester;

import java.io.IOException;
import java.util.List;

public class StoreEmbeddings {

    public record JsonVector(String text, float[] vector) {
    }

    private static final List<JsonVector> DOCS = List.of(
        new JsonVector(${quoted(YELLOWSTONE)}, new float[]{0.12f, -0.04f, 0.88f, 0.21f, 0.55f}),
        new JsonVector(${quoted(YOSEMITE)}, new float[]{0.4f, 0.5f, 0.82f, -0.3f, -0.1f}),
        new JsonVector(${quoted(ROCKY)}, new float[]{0.2f, 0.18f, 0.32f, -0.5f, -0.01f})
    );

    public static void main(String[] args) throws IOException {
        try (ElasticsearchClient client = ElasticsearchClient.of(builder -> builder
                .host("${ELASTICSEARCH_URL_PLACEHOLDER}")
                .apiKey("${API_KEY_PLACEHOLDER}"));
             BulkIngester<Void> ingester = BulkIngester.of(bulk -> bulk.client(client))) {

            client.indices().create(create -> create
                .index("${DENSE_INDEX_NAME}")
                .mappings(mappings -> mappings
                    .properties("text", property -> property.text(text -> text))
                    .properties("vector", property -> property.denseVector(vector -> vector))));

            DOCS.forEach(doc -> ingester.add(operation -> operation
                .index(index -> index
                    .index("${DENSE_INDEX_NAME}")
                    .document(doc))));
        }
    }
}
`,
};

const consoleBulk = (documents: ReadonlyArray<Record<string, unknown>>): string =>
  documents.map((document) => `{ "index": {} }\n${JSON.stringify(document)}`).join('\n');

export const GENERATE_EMBEDDINGS_API = `# Create an index that generates vectors automatically
PUT ${SEMANTIC_INDEX_NAME}
{
  "mappings": {
    "properties": {
      "content": { "type": "text", "copy_to": "semantic_content" },
      "semantic_content": { "type": "semantic_text" }
    }
  }
}

# Index documents. Elasticsearch generates the embeddings.
POST ${SEMANTIC_INDEX_NAME}/_bulk
${consoleBulk([{ content: YELLOWSTONE }, { content: YOSEMITE }, { content: ROCKY }])}`;

export const STORE_EMBEDDINGS_API = `# Create an index with a dense_vector field
PUT ${DENSE_INDEX_NAME}
{
  "mappings": {
    "properties": {
      "vector": { "type": "dense_vector" },
      "text": { "type": "text" }
    }
  }
}

# Index documents with embeddings you have already computed
POST ${DENSE_INDEX_NAME}/_bulk
${consoleBulk([
  { text: YELLOWSTONE, vector: [0.12, -0.04, 0.88, 0.21, 0.55] },
  { text: YOSEMITE, vector: [0.4, 0.5, 0.82, -0.3, -0.1] },
  { text: ROCKY, vector: [0.2, 0.18, 0.32, -0.5, -0.01] },
])}`;

/** Substitutes the deployment endpoint into a snippet. The API key stays a placeholder. */
export const fillSnippet = (snippet: string, elasticsearchUrl: string): string =>
  snippet.replaceAll(ELASTICSEARCH_URL_PLACEHOLDER, elasticsearchUrl);

export const GUIDED_API_DOCUMENTATION: readonly WizardDocumentationEntry[] = [
  {
    id: 'elasticsearchHomeGuidedApiDocsSemanticText',
    title: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.docs.semanticTextTitle', {
      defaultMessage: 'Set up and configure semantic_text fields',
    }),
    description: i18n.translate(
      'xpack.elasticsearchHome.guidedApiWizard.docs.semanticTextDescription',
      {
        defaultMessage:
          'The semantic_text field type automatically generates embeddings using built-in Jina models. No additional configuration or external inference services required.',
      }
    ),
    href: (links) => links.enterpriseSearch.semanticTextFieldSetupConfiguration,
  },
  {
    id: 'elasticsearchHomeGuidedApiDocsIngest',
    title: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.docs.ingestTitle', {
      defaultMessage: 'Ingest for search use cases',
    }),
    description: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.docs.ingestDescription', {
      defaultMessage:
        'Your choice of ingestion method depends on where your content lives and how you need to access it. Explore the methods for ingesting data into Elasticsearch.',
    }),
    href: (links) => links.serverlessSearch.gettingStartedIngest,
  },
];
