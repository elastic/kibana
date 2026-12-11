/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RESULTS_SIZE } from '../components/upload_file/search/search_utils';
import type { SearchOption } from '../components/upload_file/search/search_utils';
import type { Language } from './languages';

export interface SearchSnippetParams {
  elasticsearchUrl: string;
  index: string;
  option: SearchOption;
  field: string;
  queryText: string;
}

interface QuerySnippetParams {
  elasticsearchUrl: string;
  index: string;
  field: string;
  queryText: string;
  size: number;
}

interface HybridSnippetParams {
  elasticsearchUrl: string;
  index: string;
  textField: string;
  semanticField: string;
  queryText: string;
  size: number;
}

interface LanguageSnippets {
  match: (params: QuerySnippetParams) => string;
  term: (params: QuerySnippetParams) => string;
  hybrid: (params: HybridSnippetParams) => string;
}

export const URL_PLACEHOLDER = 'https://your-elasticsearch-url';
export const API_KEY_PLACEHOLDER = 'YOUR_API_KEY';

/** Escapes user input as a double-quoted string literal, valid in Python, JavaScript, Java, Go, Rust and C#. */
const quote = (value: string): string => JSON.stringify(value);

/** A double-quoted Ruby string, with `#` escaped so `#{...}` is not interpolated. */
const rubyQuote = (value: string): string => quote(value).replaceAll('#', '\\#');

/** A JSON string inside the single-quoted cURL request body. */
const curlQuote = (value: string): string => quote(value).replaceAll("'", `'\\''`);

const PYTHON_SNIPPETS: LanguageSnippets = {
  match: ({
    elasticsearchUrl,
    index,
    field,
    queryText,
    size,
  }) => `from elasticsearch import Elasticsearch

client = Elasticsearch(
    "${elasticsearchUrl}",
    api_key="${API_KEY_PLACEHOLDER}",
)

result = client.search(
    index="${index}",
    query={"match": {${quote(field)}: ${quote(queryText)}}},
    size=${size},
)
print(result["hits"]["hits"])
`,
  term: ({
    elasticsearchUrl,
    index,
    field,
    queryText,
    size,
  }) => `from elasticsearch import Elasticsearch

client = Elasticsearch(
    "${elasticsearchUrl}",
    api_key="${API_KEY_PLACEHOLDER}",
)

result = client.search(
    index="${index}",
    query={"term": {${quote(field)}: ${quote(queryText)}}},
    size=${size},
)
print(result["hits"]["hits"])
`,
  hybrid: ({
    elasticsearchUrl,
    index,
    textField,
    semanticField,
    queryText,
    size,
  }) => `from elasticsearch import Elasticsearch

client = Elasticsearch(
    "${elasticsearchUrl}",
    api_key="${API_KEY_PLACEHOLDER}",
)

result = client.search(
    index="${index}",
    retriever={
        "linear": {
            "query": ${quote(queryText)},
            "fields": [${quote(textField)}, ${quote(semanticField)}],
            "normalizer": "minmax",
        }
    },
    size=${size},
)
print(result["hits"]["hits"])
`,
};

const JAVASCRIPT_SNIPPETS: LanguageSnippets = {
  match: ({
    elasticsearchUrl,
    index,
    field,
    queryText,
    size,
  }) => `import { Client } from "@elastic/elasticsearch";

const client = new Client({
  node: "${elasticsearchUrl}",
  auth: { apiKey: "${API_KEY_PLACEHOLDER}" },
});

const result = await client.search({
  index: "${index}",
  query: { match: { ${quote(field)}: ${quote(queryText)} } },
  size: ${size},
});
console.log(result.hits.hits);
`,
  term: ({
    elasticsearchUrl,
    index,
    field,
    queryText,
    size,
  }) => `import { Client } from "@elastic/elasticsearch";

const client = new Client({
  node: "${elasticsearchUrl}",
  auth: { apiKey: "${API_KEY_PLACEHOLDER}" },
});

const result = await client.search({
  index: "${index}",
  query: { term: { ${quote(field)}: ${quote(queryText)} } },
  size: ${size},
});
console.log(result.hits.hits);
`,
  hybrid: ({
    elasticsearchUrl,
    index,
    textField,
    semanticField,
    queryText,
    size,
  }) => `import { Client } from "@elastic/elasticsearch";

const client = new Client({
  node: "${elasticsearchUrl}",
  auth: { apiKey: "${API_KEY_PLACEHOLDER}" },
});

const result = await client.search({
  index: "${index}",
  retriever: {
    linear: {
      query: ${quote(queryText)},
      fields: [${quote(textField)}, ${quote(semanticField)}],
      normalizer: "minmax",
    },
  },
  size: ${size},
});
console.log(result.hits.hits);
`,
};

const JAVA_SNIPPETS: LanguageSnippets = {
  match: ({
    elasticsearchUrl,
    index,
    field,
    queryText,
    size,
  }) => `import co.elastic.clients.elasticsearch.ElasticsearchClient;
import co.elastic.clients.elasticsearch.core.SearchResponse;
import co.elastic.clients.json.JsonData;

import java.io.IOException;

public class Search {

    public static void main(String[] args) throws IOException {

        try (ElasticsearchClient client = ElasticsearchClient.of(e -> e.host("${elasticsearchUrl}").apiKey("${API_KEY_PLACEHOLDER}"))) {

            SearchResponse<JsonData> result = client.search(s -> s
                .index("${index}")
                .query(q -> q
                    .match(m -> m.field(${quote(field)}).query(${quote(queryText)}))
                )
                .size(${size}),
                JsonData.class);
            result.hits().hits().forEach(h -> System.out.println(h.score() + " | " + h.source()));
        }
    }
}
`,
  term: ({
    elasticsearchUrl,
    index,
    field,
    queryText,
    size,
  }) => `import co.elastic.clients.elasticsearch.ElasticsearchClient;
import co.elastic.clients.elasticsearch.core.SearchResponse;
import co.elastic.clients.json.JsonData;

import java.io.IOException;

public class Search {

    public static void main(String[] args) throws IOException {

        try (ElasticsearchClient client = ElasticsearchClient.of(e -> e.host("${elasticsearchUrl}").apiKey("${API_KEY_PLACEHOLDER}"))) {

            SearchResponse<JsonData> result = client.search(s -> s
                .index("${index}")
                .query(q -> q
                    .term(t -> t.field(${quote(field)}).value(${quote(queryText)}))
                )
                .size(${size}),
                JsonData.class);
            result.hits().hits().forEach(h -> System.out.println(h.score() + " | " + h.source()));
        }
    }
}
`,
  hybrid: ({
    elasticsearchUrl,
    index,
    textField,
    semanticField,
    queryText,
    size,
  }) => `import co.elastic.clients.elasticsearch.ElasticsearchClient;
import co.elastic.clients.elasticsearch._types.ScoreNormalizer;
import co.elastic.clients.elasticsearch.core.SearchResponse;
import co.elastic.clients.json.JsonData;

import java.io.IOException;

public class Search {

    public static void main(String[] args) throws IOException {

        try (ElasticsearchClient client = ElasticsearchClient.of(e -> e.host("${elasticsearchUrl}").apiKey("${API_KEY_PLACEHOLDER}"))) {

            SearchResponse<JsonData> result = client.search(s -> s
                .index("${index}")
                .retriever(r -> r
                    .linear(l -> l
                        .query(${quote(queryText)})
                        .fields(${quote(textField)}, ${quote(semanticField)})
                        .normalizer(ScoreNormalizer.Minmax)
                    )
                )
                .size(${size}),
                JsonData.class);
            result.hits().hits().forEach(h -> System.out.println(h.score() + " | " + h.source()));
        }
    }
}
`,
};

const GO_SNIPPETS: LanguageSnippets = {
  match: ({ elasticsearchUrl, index, field, queryText, size }) => `package main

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
		elasticsearch.WithAddresses("${elasticsearchUrl}"),
		elasticsearch.WithAPIKey("${API_KEY_PLACEHOLDER}"),
	)
	if err != nil {
		log.Fatalf("failed to create the client: %s", err)
	}

	response, err := es.Search().
		Index("${index}").
		Query(esdsl.NewMatchQuery(${quote(field)}, ${quote(queryText)})).
		Size(${size}).
		Do(ctx)
	if err != nil {
		log.Fatalf("search failed: %s", err)
	}

	for _, hit := range response.Hits.Hits {
		fmt.Println(*hit.Score_, string(hit.Source_))
	}
}
`,
  term: ({ elasticsearchUrl, index, field, queryText, size }) => `package main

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
		elasticsearch.WithAddresses("${elasticsearchUrl}"),
		elasticsearch.WithAPIKey("${API_KEY_PLACEHOLDER}"),
	)
	if err != nil {
		log.Fatalf("failed to create the client: %s", err)
	}

	response, err := es.Search().
		Index("${index}").
		Query(esdsl.NewTermQuery(${quote(field)}, esdsl.NewFieldValue().String(${quote(queryText)}))).
		Size(${size}).
		Do(ctx)
	if err != nil {
		log.Fatalf("search failed: %s", err)
	}

	for _, hit := range response.Hits.Hits {
		fmt.Println(*hit.Score_, string(hit.Source_))
	}
}
`,
  hybrid: ({ elasticsearchUrl, index, textField, semanticField, queryText, size }) => `package main

import (
	"context"
	"fmt"
	"log"

	"github.com/elastic/go-elasticsearch/v9"
	"github.com/elastic/go-elasticsearch/v9/typedapi/esdsl"
	"github.com/elastic/go-elasticsearch/v9/typedapi/types/enums/scorenormalizer"
)

func main() {
	ctx := context.Background()

	es, err := elasticsearch.NewTyped(
		elasticsearch.WithAddresses("${elasticsearchUrl}"),
		elasticsearch.WithAPIKey("${API_KEY_PLACEHOLDER}"),
	)
	if err != nil {
		log.Fatalf("failed to create the client: %s", err)
	}

	response, err := es.Search().
		Index("${index}").
		Retriever(esdsl.NewLinearRetriever().
			Query(${quote(queryText)}).
			Fields(${quote(textField)}, ${quote(semanticField)}).
			Normalizer(scorenormalizer.Minmax)).
		Size(${size}).
		Do(ctx)
	if err != nil {
		log.Fatalf("search failed: %s", err)
	}

	for _, hit := range response.Hits.Hits {
		fmt.Println(*hit.Score_, string(hit.Source_))
	}
}
`,
};

const RUST_SNIPPETS: LanguageSnippets = {
  match: ({
    elasticsearchUrl,
    index,
    field,
    queryText,
    size,
  }) => `use elasticsearch::{Elasticsearch, SearchParts, auth::Credentials, http::transport::Transport};
use serde_json::json;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let creds = Credentials::EncodedApiKey("${API_KEY_PLACEHOLDER}".into());
    let transport = Transport::single_node("${elasticsearchUrl}")?
        .clone_with_auth(Some(creds));
    let client = Elasticsearch::new(transport);

    let response = client.search(SearchParts::Index(&["${index}"]))
        .body(json!({
            "query": { "match": { ${quote(field)}: ${quote(queryText)} } },
            "size": ${size}
        }))
        .send().await?
        .error_for_status_code()?;

    let body = response.json::<serde_json::Value>().await?;
    println!("{:#?}", body["hits"]["hits"]);
    Ok(())
}
`,
  term: ({
    elasticsearchUrl,
    index,
    field,
    queryText,
    size,
  }) => `use elasticsearch::{Elasticsearch, SearchParts, auth::Credentials, http::transport::Transport};
use serde_json::json;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let creds = Credentials::EncodedApiKey("${API_KEY_PLACEHOLDER}".into());
    let transport = Transport::single_node("${elasticsearchUrl}")?
        .clone_with_auth(Some(creds));
    let client = Elasticsearch::new(transport);

    let response = client.search(SearchParts::Index(&["${index}"]))
        .body(json!({
            "query": { "term": { ${quote(field)}: ${quote(queryText)} } },
            "size": ${size}
        }))
        .send().await?
        .error_for_status_code()?;

    let body = response.json::<serde_json::Value>().await?;
    println!("{:#?}", body["hits"]["hits"]);
    Ok(())
}
`,
  hybrid: ({
    elasticsearchUrl,
    index,
    textField,
    semanticField,
    queryText,
    size,
  }) => `use elasticsearch::{Elasticsearch, SearchParts, auth::Credentials, http::transport::Transport};
use serde_json::json;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let creds = Credentials::EncodedApiKey("${API_KEY_PLACEHOLDER}".into());
    let transport = Transport::single_node("${elasticsearchUrl}")?
        .clone_with_auth(Some(creds));
    let client = Elasticsearch::new(transport);

    let response = client.search(SearchParts::Index(&["${index}"]))
        .body(json!({
            "retriever": {
                "linear": {
                    "query": ${quote(queryText)},
                    "fields": [${quote(textField)}, ${quote(semanticField)}],
                    "normalizer": "minmax"
                }
            },
            "size": ${size}
        }))
        .send().await?
        .error_for_status_code()?;

    let body = response.json::<serde_json::Value>().await?;
    println!("{:#?}", body["hits"]["hits"]);
    Ok(())
}
`,
};

const CSHARP_SNIPPETS: LanguageSnippets = {
  match: ({
    elasticsearchUrl,
    index,
    field,
    queryText,
    size,
  }) => `using Elastic.Clients.Elasticsearch;
using Elastic.Transport;

var settings = new ElasticsearchClientSettings(new Uri("${elasticsearchUrl}"))
    .Authentication(new ApiKey("${API_KEY_PLACEHOLDER}"));
var client = new ElasticsearchClient(settings);

var response = await client.SearchAsync<object>(s => s
    .Indices("${index}")
    .Query(q => q.Match(m => m
        .Field(${quote(field)})
        .Query(${quote(queryText)})
    ))
    .Size(${size})
);

if (!response.IsValidResponse)
{
    Console.Error.WriteLine(response.DebugInformation);
    return 1;
}

foreach (var hit in response.Hits)
    Console.WriteLine($"{hit.Score}  {hit.Source}");

return 0;
`,
  term: ({
    elasticsearchUrl,
    index,
    field,
    queryText,
    size,
  }) => `using Elastic.Clients.Elasticsearch;
using Elastic.Transport;

var settings = new ElasticsearchClientSettings(new Uri("${elasticsearchUrl}"))
    .Authentication(new ApiKey("${API_KEY_PLACEHOLDER}"));
var client = new ElasticsearchClient(settings);

var response = await client.SearchAsync<object>(s => s
    .Indices("${index}")
    .Query(q => q.Term(t => t
        .Field(${quote(field)})
        .Value(${quote(queryText)})
    ))
    .Size(${size})
);

if (!response.IsValidResponse)
{
    Console.Error.WriteLine(response.DebugInformation);
    return 1;
}

foreach (var hit in response.Hits)
    Console.WriteLine($"{hit.Score}  {hit.Source}");

return 0;
`,
  hybrid: ({
    elasticsearchUrl,
    index,
    textField,
    semanticField,
    queryText,
    size,
  }) => `using Elastic.Clients.Elasticsearch;
using Elastic.Transport;

var settings = new ElasticsearchClientSettings(new Uri("${elasticsearchUrl}"))
    .Authentication(new ApiKey("${API_KEY_PLACEHOLDER}"));
var client = new ElasticsearchClient(settings);

var response = await client.SearchAsync<object>(s => s
    .Indices("${index}")
    .Retriever(r => r
        .Linear(l => l
            .Query(${quote(queryText)})
            .Fields(${quote(textField)}, ${quote(semanticField)})
            .Normalizer(ScoreNormalizer.Minmax)
        )
    )
    .Size(${size})
);

if (!response.IsValidResponse)
{
    Console.Error.WriteLine(response.DebugInformation);
    return 1;
}

foreach (var hit in response.Hits)
    Console.WriteLine($"{hit.Score}  {hit.Source}");

return 0;
`,
};

const RUBY_SNIPPETS: LanguageSnippets = {
  match: ({ elasticsearchUrl, index, field, queryText, size }) => `require 'elasticsearch'

client = Elasticsearch::Client.new(
  url: '${elasticsearchUrl}',
  api_key: '${API_KEY_PLACEHOLDER}'
)

result = client.search(
  index: "${index}",
  body: {
    query: { match: { ${rubyQuote(field)} => ${rubyQuote(queryText)} } },
    size: ${size}
  }
)
puts result['hits']['hits']
`,
  term: ({ elasticsearchUrl, index, field, queryText, size }) => `require 'elasticsearch'

client = Elasticsearch::Client.new(
  url: '${elasticsearchUrl}',
  api_key: '${API_KEY_PLACEHOLDER}'
)

result = client.search(
  index: "${index}",
  body: {
    query: { term: { ${rubyQuote(field)} => ${rubyQuote(queryText)} } },
    size: ${size}
  }
)
puts result['hits']['hits']
`,
  hybrid: ({
    elasticsearchUrl,
    index,
    textField,
    semanticField,
    queryText,
    size,
  }) => `require 'elasticsearch'

client = Elasticsearch::Client.new(
  url: '${elasticsearchUrl}',
  api_key: '${API_KEY_PLACEHOLDER}'
)

result = client.search(
  index: "${index}",
  body: {
    retriever: {
      linear: {
        query: ${rubyQuote(queryText)},
        fields: [${rubyQuote(textField)}, ${rubyQuote(semanticField)}],
        normalizer: 'minmax'
      }
    },
    size: ${size}
  }
)
puts result['hits']['hits']
`,
};

const CURL_SNIPPETS: LanguageSnippets = {
  match: ({
    elasticsearchUrl,
    index,
    field,
    queryText,
    size,
  }) => `curl -X POST "${elasticsearchUrl}/${encodeURIComponent(index)}/_search?pretty" \\
  --header "Authorization: ApiKey ${API_KEY_PLACEHOLDER}" \\
  --header "Content-Type: application/json" \\
  --data-raw '{
  "query": { "match": { ${curlQuote(field)}: ${curlQuote(queryText)} } },
  "size": ${size}
}'
`,
  term: ({
    elasticsearchUrl,
    index,
    field,
    queryText,
    size,
  }) => `curl -X POST "${elasticsearchUrl}/${encodeURIComponent(index)}/_search?pretty" \\
  --header "Authorization: ApiKey ${API_KEY_PLACEHOLDER}" \\
  --header "Content-Type: application/json" \\
  --data-raw '{
  "query": { "term": { ${curlQuote(field)}: ${curlQuote(queryText)} } },
  "size": ${size}
}'
`,
  hybrid: ({
    elasticsearchUrl,
    index,
    textField,
    semanticField,
    queryText,
    size,
  }) => `curl -X POST "${elasticsearchUrl}/${encodeURIComponent(index)}/_search?pretty" \\
  --header "Authorization: ApiKey ${API_KEY_PLACEHOLDER}" \\
  --header "Content-Type: application/json" \\
  --data-raw '{
  "retriever": {
    "linear": {
      "query": ${curlQuote(queryText)},
      "fields": [${curlQuote(textField)}, ${curlQuote(semanticField)}],
      "normalizer": "minmax"
    }
  },
  "size": ${size}
}'
`,
};

const SEARCH_CODE_SNIPPETS: Record<Language, LanguageSnippets> = {
  python: PYTHON_SNIPPETS,
  javascript: JAVASCRIPT_SNIPPETS,
  java: JAVA_SNIPPETS,
  go: GO_SNIPPETS,
  rust: RUST_SNIPPETS,
  csharp: CSHARP_SNIPPETS,
  ruby: RUBY_SNIPPETS,
  curl: CURL_SNIPPETS,
};

/** Returns the client code for the selected language and search type. */
export const getSearchCodeSnippet = (
  language: Language,
  { elasticsearchUrl, index, option, field, queryText }: SearchSnippetParams
): string => {
  const snippets = SEARCH_CODE_SNIPPETS[language];
  const size = RESULTS_SIZE;
  if (option.type === 'hybrid') {
    const textField = option.sourceFields[field];
    return snippets.hybrid({
      elasticsearchUrl,
      index,
      textField,
      semanticField: field,
      queryText,
      size,
    });
  }
  const params = { elasticsearchUrl, index, field, queryText, size };
  return option.type === 'exactMatch' ? snippets.term(params) : snippets.match(params);
};
