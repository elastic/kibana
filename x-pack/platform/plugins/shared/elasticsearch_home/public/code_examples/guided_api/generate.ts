/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  GUIDED_API_SAMPLE_DATA,
  ROCKY,
  SEMANTIC_INDEX_NAME,
  YELLOWSTONE,
  YOSEMITE,
} from '../../../common/guided_api_sample_data';
import type { Language } from '../languages';
import {
  API_KEY_PLACEHOLDER,
  curlIngest,
  quote,
  toConsoleApi,
  URL_PLACEHOLDER,
} from '../../utils/code_snippets';

export const GENERATE_EMBEDDINGS_API = toConsoleApi({
  sampleData: GUIDED_API_SAMPLE_DATA.generate,
  createComment: 'Create an index that generates vectors automatically',
  bulkComment: 'Index documents. Elasticsearch generates the embeddings.',
});

export const GENERATE_EMBEDDINGS_INGEST_CODE: Record<Language, string> = {
  python: `from elasticsearch import Elasticsearch

client = Elasticsearch(
    "${URL_PLACEHOLDER}",
    api_key="${API_KEY_PLACEHOLDER}",
)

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
        {"content": ${quote(YELLOWSTONE)}},
        {"index": {"_index": "${SEMANTIC_INDEX_NAME}"}},
        {"content": ${quote(YOSEMITE)}},
        {"index": {"_index": "${SEMANTIC_INDEX_NAME}"}},
        {"content": ${quote(ROCKY)}},
    ],
)
`,
  javascript: `import { Client } from "@elastic/elasticsearch";

const client = new Client({
  node: "${URL_PLACEHOLDER}",
  auth: { apiKey: "${API_KEY_PLACEHOLDER}" },
});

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
    { content: ${quote(YELLOWSTONE)} },
    { index: { _index: "${SEMANTIC_INDEX_NAME}" } },
    { content: ${quote(YOSEMITE)} },
    { index: { _index: "${SEMANTIC_INDEX_NAME}" } },
    { content: ${quote(ROCKY)} },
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
        ${quote(YELLOWSTONE)},
        ${quote(YOSEMITE)},
        ${quote(ROCKY)}
    );

    public static void main(String[] args) throws IOException {
        try (ElasticsearchClient client = ElasticsearchClient.of(builder -> builder
                .host("${URL_PLACEHOLDER}")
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
  go: `package main

import (
	"context"
	"log"

	"github.com/elastic/go-elasticsearch/v9"
	"github.com/elastic/go-elasticsearch/v9/typedapi/esdsl"
	"github.com/elastic/go-elasticsearch/v9/typedapi/types"
)

func main() {
	ctx := context.Background()

	es, err := elasticsearch.NewTyped(
		elasticsearch.WithAddresses("${URL_PLACEHOLDER}"),
		elasticsearch.WithAPIKey("${API_KEY_PLACEHOLDER}"),
	)
	if err != nil {
		log.Fatalf("failed to create the client: %s", err)
	}

	if _, err := es.Indices.Create("${SEMANTIC_INDEX_NAME}").
		Mappings(esdsl.NewTypeMapping().
			AddProperty("content", esdsl.NewTextProperty().CopyTo("semantic_content")).
			AddProperty("semantic_content", esdsl.NewSemanticTextProperty())).
		Do(ctx); err != nil {
		log.Fatalf("failed to create the index: %s", err)
	}

	bulk := es.Bulk().Index("${SEMANTIC_INDEX_NAME}")

	for _, text := range []string{
		${quote(YELLOWSTONE)},
		${quote(YOSEMITE)},
		${quote(ROCKY)},
	} {
		if err := bulk.IndexOp(
			types.IndexOperation{},
			map[string]string{"content": text},
		); err != nil {
			log.Fatalf("failed to add document to the bulk request: %s", err)
		}
	}

	response, err := bulk.Do(ctx)
	if err != nil {
		log.Fatalf("bulk request failed: %s", err)
	}
	if response.Errors {
		for _, item := range response.Items {
			for _, op := range item {
				if op.Error != nil {
					log.Printf("failed to index document (status %d): %s", op.Status, op.Error.Type)
				}
			}
		}
	}
}
`,
  rust: `use elasticsearch::{
    Elasticsearch, BulkParts, indices::IndicesCreateParts,
    auth::Credentials, http::request::JsonBody, http::transport::Transport,
};
use serde_json::{json, Value};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let creds = Credentials::EncodedApiKey("${API_KEY_PLACEHOLDER}".into());
    let transport = Transport::single_node("${URL_PLACEHOLDER}")?
        .clone_with_auth(Some(creds));
    let client = Elasticsearch::new(transport);

    client.indices()
        .create(IndicesCreateParts::Index("${SEMANTIC_INDEX_NAME}"))
        .body(json!({
            "mappings": {
                "properties": {
                    "content": { "type": "text", "copy_to": "semantic_content" },
                    "semantic_content": { "type": "semantic_text" }
                }
            }
        }))
        .send().await?
        .error_for_status_code()?;

    let body: Vec<JsonBody<Value>> = vec![
        json!({ "index": {} }).into(),
        json!({ "content": ${quote(YELLOWSTONE)} }).into(),
        json!({ "index": {} }).into(),
        json!({ "content": ${quote(YOSEMITE)} }).into(),
        json!({ "index": {} }).into(),
        json!({ "content": ${quote(ROCKY)} }).into(),
    ];

    let response = client.bulk(BulkParts::Index("${SEMANTIC_INDEX_NAME}"))
        .body(body)
        .send().await?
        .error_for_status_code()?;

    let response_body = response.json::<Value>().await?;
    if response_body["errors"] == true {
        for item in response_body["items"].as_array().into_iter().flatten() {
            if !item["index"]["error"].is_null() {
                eprintln!(
                    "failed to index document (status {}): {}",
                    item["index"]["status"], item["index"]["error"]
                );
            }
        }
    }

    Ok(())
}
`,
  csharp: `using Elastic.Clients.Elasticsearch;
using Elastic.Transport;

var settings = new ElasticsearchClientSettings(new Uri("${URL_PLACEHOLDER}"))
    .Authentication(new ApiKey("${API_KEY_PLACEHOLDER}"));
var client = new ElasticsearchClient(settings);

await client.Indices.CreateAsync("${SEMANTIC_INDEX_NAME}", c => c
    .Mappings(m => m.Properties(p => p
        .Text("content", t => t.CopyTo("semantic_content"))
        .SemanticText("semantic_content")
    ))
);

await client.BulkAsync("${SEMANTIC_INDEX_NAME}", b => b
    .IndexMany(new[]
    {
        new { content = ${quote(YELLOWSTONE)} },
        new { content = ${quote(YOSEMITE)} },
        new { content = ${quote(ROCKY)} },
    })
);
`,
  ruby: `require 'elasticsearch'

client = Elasticsearch::Client.new(
  url: '${URL_PLACEHOLDER}',
  api_key: '${API_KEY_PLACEHOLDER}'
)

client.indices.create(
  index: '${SEMANTIC_INDEX_NAME}',
  body: {
    mappings: {
      properties: {
        content: { type: 'text', copy_to: 'semantic_content' },
        semantic_content: { type: 'semantic_text' }
      }
    }
  }
)

client.bulk(
  index: '${SEMANTIC_INDEX_NAME}',
  body: [
    { index: { data: { content: ${quote(YELLOWSTONE)} } } },
    { index: { data: { content: ${quote(YOSEMITE)} } } },
    { index: { data: { content: ${quote(ROCKY)} } } }
  ]
)
`,
  curl: curlIngest(GUIDED_API_SAMPLE_DATA.generate),
};
