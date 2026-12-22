# ELASTICSEARCH CONFIDENTIAL
# __________________
#
#  Copyright Elasticsearch B.V. All rights reserved.
#
# NOTICE:  All information contained herein is, and remains
# the property of Elasticsearch B.V. and its suppliers, if any.
# The intellectual and technical concepts contained herein
# are proprietary to Elasticsearch B.V. and its suppliers and
# may be covered by U.S. and Foreign Patents, patents in
# process, and are protected by trade secret or copyright
# law.  Dissemination of this information or reproduction of
# this material is strictly forbidden unless prior written
# permission is obtained from Elasticsearch B.V.

export PATH := $(abspath $(CURDIR)/../node_modules/.bin):$(PATH)

.PHONY: api-docs
api-docs: ## Generate Serverless and ESS Kibana OpenAPI bundles
	$(MAKE) merge-api-docs
	$(MAKE) api-docs-overlay
	$(MAKE) space-aware-api-docs

.PHONY: space-aware-api-docs
space-aware-api-docs: ## Add special space aware description entries
	@node scripts/promote_space_awareness.js oas_docs/output/kibana.yaml
	@node scripts/promote_space_awareness.js oas_docs/output/kibana.serverless.yaml

.PHONY: merge-api-docs
merge-api-docs: ## Merge Serverless and ESS Kibana OpenAPI bundles with kbn-openapi-bundler
	@node scripts/merge_serverless_oas.js
	@node scripts/merge_ess_oas.js

.PHONY: merge-api-docs-stateful
merge-api-docs-stateful: ## Merge only kibana.yaml
	@node scripts/merge_ess_oas.js

.PHONY: merge-api-docs-serverless
merge-api-docs-serverless: ## Merge only kibana.serverless.yaml
	@node scripts/merge_serverless_oas.js

.PHONY: api-docs-lint
api-docs-lint: ## Run redocly API docs linter
	@redocly lint "output/*.yaml" --config "linters/redocly.yaml" --format stylish --max-problems 500

.PHONY: api-docs-lint-stateful
api-docs-lint-stateful: ## Run redocly API docs linter on kibana.yaml
	@redocly lint "output/kibana.yaml" --config "linters/redocly.yaml" --format stylish --max-problems 500

.PHONY: api-docs-lint-serverless
api-docs-lint-serverless: ## Run redocly API docs linter on kibana.serverless.yaml
	@redocly lint "output/kibana.serverless.yaml" --config "linters/redocly.yaml" --format stylish --max-problems 500

# The overlay tool. `make api-docs-overlay CLIO=clio` uses one you installed yourself.
CLIO ?= .tools/clio

.tools/clio: overlay-tool.env scripts/install_overlay_tool.sh
	@scripts/install_overlay_tool.sh

.PHONY: api-docs-overlay
api-docs-overlay: $(if $(filter .tools/clio,$(CLIO)),.tools/clio) ## Apply all overlays
	@$(CLIO) apply output/kibana.serverless.yaml --overlay overlays/kibana.overlays.serverless.yaml --overlay overlays/alerting.overlays.yaml --overlay overlays/connectors.overlays.yaml --overlay overlays/kibana.overlays.shared.yaml --overlay overlays/streams.overlays.yaml --overlay overlays/dashboards.overlays.yaml --overlay overlays/visualizations.overlays.yaml --overlay overlays/discover_sessions.overlays.yaml --output output/kibana.serverless.tmp.yaml --force --strict
	@$(CLIO) apply output/kibana.yaml --overlay overlays/kibana.overlays.yaml --overlay overlays/alerting.overlays.yaml --overlay overlays/connectors.overlays.yaml --overlay overlays/kibana.overlays.shared.yaml --overlay overlays/streams.overlays.yaml --overlay overlays/dashboards.overlays.yaml --overlay overlays/visualizations.overlays.yaml --overlay overlays/discover_sessions.overlays.yaml --output output/kibana.tmp.yaml --force --strict
	@redocly bundle output/kibana.serverless.tmp.yaml --ext yaml -o output/kibana.serverless.yaml
	@redocly bundle output/kibana.tmp.yaml --ext yaml -o output/kibana.yaml
	rm -f output/kibana.tmp.yaml output/kibana.serverless.tmp.yaml

help:  ## Display help
	@awk 'BEGIN {FS = ":.*##"; printf "Usage:\n  make \033[36m<target>\033[0m\n"} /^[a-zA-Z_-]+:.*?##/ { printf "  \033[36m%-15s\033[0m %s\n", $$1, $$2 } /^##@/ { printf "\n\033[1m%s\033[0m\n", substr($$0, 5) } ' $(MAKEFILE_LIST)
#------------- <https://suva.sh/posts/well-documented-makefiles> --------------

.DEFAULT_GOAL := help