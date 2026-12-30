/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PublicStepRegistry } from '../step_registry';

export const registerInternalStepDefinitions = (stepRegistry: PublicStepRegistry) => {
  stepRegistry.register(() => import('./data/data_map_step').then((m) => m.dataMapStepDefinition));
  stepRegistry.register(() =>
    import('./data/data_dedupe_step').then((m) => m.dataDedupeStepDefinition)
  );
  stepRegistry.register(() =>
    import('./data/data_filter_step').then((m) => m.dataFilterStepDefinition)
  );
  stepRegistry.register(() =>
    import('./data/data_find_step').then((m) => m.dataFindStepDefinition)
  );
  stepRegistry.register(() =>
    import('./data/data_regex_extract_step').then((m) => m.dataRegexExtractStepDefinition)
  );
  stepRegistry.register(() =>
    import('./data/data_regex_replace_step').then((m) => m.dataRegexReplaceStepDefinition)
  );
  stepRegistry.register(() =>
    import('./data/data_aggregate_step').then((m) => m.dataAggregateStepDefinition)
  );
  stepRegistry.register(() =>
    import('./data/data_stringify_json_step').then((m) => m.dataStringifyJsonStepDefinition)
  );
  stepRegistry.register(() =>
    import('./data/data_parse_json_step').then((m) => m.dataParseJsonStepDefinition)
  );
  stepRegistry.register(() =>
    import('./data/data_parse_yaml_step').then((m) => m.dataParseYamlStepDefinition)
  );
  stepRegistry.register(() =>
    import('./data/data_parse_xml_step').then((m) => m.dataParseXmlStepDefinition)
  );
  stepRegistry.register(() =>
    import('./data/data_parse_eml_step').then((m) => m.dataParseEmlStepDefinition)
  );
  stepRegistry.register(() =>
    import('./data/data_concat_step').then((m) => m.dataConcatStepDefinition)
  );
  stepRegistry.register(() =>
    import('./workflow/get_last_run_step').then((m) => m.getLastRunStepDefinition)
  );
};
