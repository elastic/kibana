/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DENSE_INDEX_NAME,
  GUIDED_API_SAMPLE_DATA,
  ROCKY,
  ROCKY_VECTOR,
  YELLOWSTONE,
  YELLOWSTONE_VECTOR,
  YOSEMITE,
  YOSEMITE_VECTOR,
} from '../../../common/guided_api_sample_data';
import type { Language } from '../languages';
import {
  API_KEY_PLACEHOLDER,
  curlIngest,
  curlRequest,
  formatFloatVector,
  formatVector,
  quote,
  toConsoleApi,
  URL_PLACEHOLDER,
} from '../../utils/code_snippets';

export const STORE_EMBEDDINGS_API = toConsoleApi({
  sampleData: GUIDED_API_SAMPLE_DATA.store,
  createComment: 'Create an index with a dense_vector field',
  bulkComment: 'Index documents with embeddings you have already computed',
});

export const STORE_EMBEDDINGS_INGEST_CODE: Record<Language, string> = {
  python: `from elasticsearch import Elasticsearch

client = Elasticsearch(
    "${URL_PLACEHOLDER}",
    api_key="${API_KEY_PLACEHOLDER}",
)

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
        {"text": ${quote(YELLOWSTONE)}, "vector": [${formatVector(YELLOWSTONE_VECTOR)}]},
        {"index": {"_index": "${DENSE_INDEX_NAME}"}},
        {"text": ${quote(YOSEMITE)}, "vector": [${formatVector(YOSEMITE_VECTOR)}]},
        {"index": {"_index": "${DENSE_INDEX_NAME}"}},
        {"text": ${quote(ROCKY)}, "vector": [${formatVector(ROCKY_VECTOR)}]},
    ],
)
`,
  javascript: `import { Client } from "@elastic/elasticsearch";

const client = new Client({
  node: "${URL_PLACEHOLDER}",
  auth: { apiKey: "${API_KEY_PLACEHOLDER}" },
});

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
    { text: ${quote(YELLOWSTONE)}, vector: [${formatVector(YELLOWSTONE_VECTOR)}] },
    { index: { _index: "${DENSE_INDEX_NAME}" } },
    { text: ${quote(YOSEMITE)}, vector: [${formatVector(YOSEMITE_VECTOR)}] },
    { index: { _index: "${DENSE_INDEX_NAME}" } },
    { text: ${quote(ROCKY)}, vector: [${formatVector(ROCKY_VECTOR)}] },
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
        new JsonVector(${quote(YELLOWSTONE)}, new float[]{${formatFloatVector(YELLOWSTONE_VECTOR)}}),
        new JsonVector(${quote(YOSEMITE)}, new float[]{${formatFloatVector(YOSEMITE_VECTOR)}}),
        new JsonVector(${quote(ROCKY)}, new float[]{${formatFloatVector(ROCKY_VECTOR)}})
    );

    public static void main(String[] args) throws IOException {
        try (ElasticsearchClient client = ElasticsearchClient.of(builder -> builder
                .host("${URL_PLACEHOLDER}")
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
  go: `package main

import (
	"context"
	"log"

	"github.com/elastic/go-elasticsearch/v9"
	"github.com/elastic/go-elasticsearch/v9/typedapi/esdsl"
	"github.com/elastic/go-elasticsearch/v9/typedapi/types"
)

type document struct {
	Text   string    \`json:"text"\`
	Vector []float32 \`json:"vector"\`
}

func main() {
	ctx := context.Background()

	es, err := elasticsearch.NewTyped(
		elasticsearch.WithAddresses("${URL_PLACEHOLDER}"),
		elasticsearch.WithAPIKey("${API_KEY_PLACEHOLDER}"),
	)
	if err != nil {
		log.Fatalf("failed to create the client: %s", err)
	}

	if _, err := es.Indices.Create("${DENSE_INDEX_NAME}").
		Mappings(esdsl.NewTypeMapping().
			AddProperty("vector", esdsl.NewDenseVectorProperty()).
			AddProperty("text", esdsl.NewTextProperty())).
		Do(ctx); err != nil {
		log.Fatalf("failed to create the index: %s", err)
	}

	bulk := es.Bulk().Index("${DENSE_INDEX_NAME}")

	for _, doc := range []document{
		{Text: ${quote(YELLOWSTONE)}, Vector: []float32{${formatVector(YELLOWSTONE_VECTOR)}}},
		{Text: ${quote(YOSEMITE)}, Vector: []float32{${formatVector(YOSEMITE_VECTOR)}}},
		{Text: ${quote(ROCKY)}, Vector: []float32{${formatVector(ROCKY_VECTOR)}}},
	} {
		if err := bulk.IndexOp(types.IndexOperation{}, doc); err != nil {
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
  rust: `#![recursion_limit = "1024"]

use elasticsearch::{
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
        .create(IndicesCreateParts::Index("${DENSE_INDEX_NAME}"))
        .body(json!({
            "mappings": {
                "properties": {
                    "vector": { "type": "dense_vector" },
                    "text": { "type": "text" }
                }
            }
        }))
        .send().await?
        .error_for_status_code()?;

    let body: Vec<JsonBody<Value>> = vec![
        json!({ "index": {} }).into(),
        json!({ "text": ${quote(YELLOWSTONE)}, "vector": [${formatVector(YELLOWSTONE_VECTOR)}] }).into(),
        json!({ "index": {} }).into(),
        json!({ "text": ${quote(YOSEMITE)}, "vector": [${formatVector(YOSEMITE_VECTOR)}] }).into(),
        json!({ "index": {} }).into(),
        json!({ "text": ${quote(ROCKY)}, "vector": [${formatVector(ROCKY_VECTOR)}] }).into(),
    ];

    let response = client.bulk(BulkParts::Index("${DENSE_INDEX_NAME}"))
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

await client.Indices.CreateAsync("${DENSE_INDEX_NAME}", c => c
    .Mappings(m => m.Properties(p => p
        .DenseVector("vector")
        .Text("text")
    ))
);

await client.BulkAsync("${DENSE_INDEX_NAME}", b => b
    .IndexMany(new[]
    {
        new { text = ${quote(YELLOWSTONE)}, vector = new[] { ${formatFloatVector(YELLOWSTONE_VECTOR)} } },
        new { text = ${quote(YOSEMITE)}, vector = new[] { ${formatFloatVector(YOSEMITE_VECTOR)} } },
        new { text = ${quote(ROCKY)}, vector = new[] { ${formatFloatVector(ROCKY_VECTOR)} } },
    })
);
`,
  ruby: `require 'elasticsearch'

client = Elasticsearch::Client.new(
  url: '${URL_PLACEHOLDER}',
  api_key: '${API_KEY_PLACEHOLDER}'
)

client.indices.create(
  index: '${DENSE_INDEX_NAME}',
  body: {
    mappings: {
      properties: { vector: { type: 'dense_vector' }, text: { type: 'text' } }
    }
  }
)

client.bulk(
  index: '${DENSE_INDEX_NAME}',
  body: [
    { index: { data: { text: ${quote(YELLOWSTONE)}, vector: [${formatVector(YELLOWSTONE_VECTOR)}] } } },
    { index: { data: { text: ${quote(YOSEMITE)}, vector: [${formatVector(YOSEMITE_VECTOR)}] } } },
    { index: { data: { text: ${quote(ROCKY)}, vector: [${formatVector(ROCKY_VECTOR)}] } } }
  ]
)
`,
  curl: curlIngest(GUIDED_API_SAMPLE_DATA.store),
};

const QUERY_VECTOR = [0.1, 0.3, 0.9, 0.2, 0.4];
const QUERY_VECTOR_COMMENT = 'Embed your query with the same model you used for the documents.';

export const STORE_EMBEDDINGS_SEARCH_API = `# Find the documents closest to a query vector
# ${QUERY_VECTOR_COMMENT}
GET ${DENSE_INDEX_NAME}/_search
{
  "knn": {
    "field": "vector",
    "query_vector": [${formatVector(QUERY_VECTOR)}],
    "k": 3
  }
}`;

export const STORE_EMBEDDINGS_SEARCH_CODE: Record<Language, string> = {
  python: `from elasticsearch import Elasticsearch

client = Elasticsearch(
    "${URL_PLACEHOLDER}",
    api_key="${API_KEY_PLACEHOLDER}",
)

response = client.search(
    index="${DENSE_INDEX_NAME}",
    knn={
        "field": "vector",
        # ${QUERY_VECTOR_COMMENT}
        "query_vector": [${formatVector(QUERY_VECTOR)}],
        "k": 3,
    },
)
print(response["hits"]["hits"])
`,
  javascript: `import { Client } from "@elastic/elasticsearch";

const client = new Client({
  node: "${URL_PLACEHOLDER}",
  auth: { apiKey: "${API_KEY_PLACEHOLDER}" },
});

const response = await client.search({
  index: "${DENSE_INDEX_NAME}",
  knn: {
    field: "vector",
    // ${QUERY_VECTOR_COMMENT}
    query_vector: [${formatVector(QUERY_VECTOR)}],
    k: 3,
  },
});
console.log(response.hits.hits);
`,
  java: `import co.elastic.clients.elasticsearch.ElasticsearchClient;
import co.elastic.clients.elasticsearch.core.SearchResponse;

import java.io.IOException;
import java.util.List;

public class SearchEmbeddings {

    public record JsonVector(String text, float[] vector) {
    }

    public static void main(String[] args) throws IOException {
        try (ElasticsearchClient client = ElasticsearchClient.of(builder -> builder
                .host("${URL_PLACEHOLDER}")
                .apiKey("${API_KEY_PLACEHOLDER}"))) {

            // ${QUERY_VECTOR_COMMENT}
            List<Float> queryVector = List.of(${formatFloatVector(QUERY_VECTOR)});

            SearchResponse<JsonVector> response = client.search(search -> search
                .index("${DENSE_INDEX_NAME}")
                .knn(knn -> knn
                    .field("vector")
                    .queryVector(queryVector)
                    .k(3)), JsonVector.class);

            response.hits().hits().forEach(hit -> System.out.println(hit.source().text()));
        }
    }
}
`,
  go: `package main

import (
	"context"
	"fmt"
	"log"

	"github.com/elastic/go-elasticsearch/v9"
	"github.com/elastic/go-elasticsearch/v9/typedapi/esdsl"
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

	response, err := es.Search().
		Index("${DENSE_INDEX_NAME}").
		Knn(esdsl.NewKnnSearch().
			Field("vector").
			// ${QUERY_VECTOR_COMMENT}
			QueryVector(${formatVector(QUERY_VECTOR)}).
			K(3)).
		Do(ctx)
	if err != nil {
		log.Fatalf("search failed: %s", err)
	}

	for _, hit := range response.Hits.Hits {
		fmt.Println(*hit.Score_, string(hit.Source_))
	}
}
`,
  rust: `#![recursion_limit = "1024"]

use elasticsearch::{Elasticsearch, SearchParts, auth::Credentials, http::transport::Transport};
use serde_json::json;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let creds = Credentials::EncodedApiKey("${API_KEY_PLACEHOLDER}".into());
    let transport = Transport::single_node("${URL_PLACEHOLDER}")?
        .clone_with_auth(Some(creds));
    let client = Elasticsearch::new(transport);

    // ${QUERY_VECTOR_COMMENT}
    let response = client.search(SearchParts::Index(&["${DENSE_INDEX_NAME}"]))
        .body(json!({
            "knn": {
                "field": "vector",
                "query_vector": [${formatVector(QUERY_VECTOR)}],
                "k": 3
            }
        }))
        .send().await?
        .error_for_status_code()?;

    let body = response.json::<serde_json::Value>().await?;
    println!("{:#?}", body["hits"]["hits"]);
    Ok(())
}
`,
  csharp: `using Elastic.Clients.Elasticsearch;
using Elastic.Transport;

var settings = new ElasticsearchClientSettings(new Uri("${URL_PLACEHOLDER}"))
    .Authentication(new ApiKey("${API_KEY_PLACEHOLDER}"));
var client = new ElasticsearchClient(settings);

var response = await client.SearchAsync<object>(s => s
    .Indices("${DENSE_INDEX_NAME}")
    .Knn(k => k
        .Field("vector")
        // ${QUERY_VECTOR_COMMENT}
        .QueryVector(new[] { ${formatFloatVector(QUERY_VECTOR)} })
        .K(3)
    )
);

foreach (var hit in response.Hits)
    Console.WriteLine($"{hit.Score}  {hit.Source}");
`,
  ruby: `require 'elasticsearch'

client = Elasticsearch::Client.new(
  url: '${URL_PLACEHOLDER}',
  api_key: '${API_KEY_PLACEHOLDER}'
)

# ${QUERY_VECTOR_COMMENT}
result = client.search(
  index: '${DENSE_INDEX_NAME}',
  body: { knn: { field: 'vector', query_vector: [${formatVector(QUERY_VECTOR)}], k: 3 } }
)
puts result['hits']['hits']
`,
  curl: `# ${QUERY_VECTOR_COMMENT}
${curlRequest({
  url: URL_PLACEHOLDER,
  method: 'POST',
  path: `${DENSE_INDEX_NAME}/_search?pretty`,
  contentType: 'application/json',
  body: `{
  "knn": {
    "field": "vector",
    "query_vector": [${formatVector(QUERY_VECTOR)}],
    "k": 3
  }
}`,
})}
`,
};
