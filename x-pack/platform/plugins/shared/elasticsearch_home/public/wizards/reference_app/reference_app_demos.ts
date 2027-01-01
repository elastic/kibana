/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export interface ReferenceAppDemo {
  id: 'semantic' | 'multimodal' | 'rag';
  title: string;
  description: string;
  features: string[];
  directory: string; // path inside the cloned search-reference repository
  readmePath: string;
  setupDescription: string;
  thingsToTry: string[];
}

const SEMANTIC_DEMO: ReferenceAppDemo = {
  id: 'semantic',
  title: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.semantic.title', {
    defaultMessage: 'Semantic search',
  }),
  description: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.semantic.description', {
    defaultMessage: 'Auto-generated vectors, full text, semantic and hybrid search.',
  }),
  features: [
    i18n.translate(
      'xpack.elasticsearchHome.referenceAppWizard.semantic.features.searchModesLabel',
      {
        defaultMessage: 'Text, semantic and hybrid modes',
      }
    ),
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.semantic.features.summaryLabel', {
      defaultMessage: 'AI summary of top results',
    }),
    i18n.translate(
      'xpack.elasticsearchHome.referenceAppWizard.semantic.features.queryInspectorLabel',
      {
        defaultMessage: 'Query inspector',
      }
    ),
  ],
  directory: 'use-cases/semantic/demo',
  readmePath: 'use-cases/semantic/README.md',
  setupDescription: i18n.translate(
    'xpack.elasticsearchHome.referenceAppWizard.semantic.setupDescription',
    {
      defaultMessage:
        "From the repository root, install the demo, load the sample data into Elasticsearch, and start the app. Search works without a chat model. To turn on the AI summary, set one up in the app's Dev mode.",
    }
  ),
  thingsToTry: [
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.semantic.thingsToTry.stormySea', {
      defaultMessage: 'Search "stormy sea" and compare the semantic matches.',
    }),
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.semantic.thingsToTry.missingWords', {
      defaultMessage: 'Try a query whose words do not appear in the catalog.',
    }),
  ],
};

export const MULTIMODAL_DEMO: ReferenceAppDemo = {
  id: 'multimodal',
  title: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.multimodal.title', {
    defaultMessage: 'Multimodal search',
  }),
  description: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.multimodal.description', {
    defaultMessage: 'Search across text and images, including reverse-image search.',
  }),
  features: [
    i18n.translate(
      'xpack.elasticsearchHome.referenceAppWizard.multimodal.features.textAndImageLabel',
      {
        defaultMessage: 'Text and image search',
      }
    ),
    i18n.translate(
      'xpack.elasticsearchHome.referenceAppWizard.multimodal.features.reverseImageLabel',
      {
        defaultMessage: 'Reverse image search',
      }
    ),
  ],
  directory: 'use-cases/multimodal/demo',
  readmePath: 'use-cases/multimodal/README.md',
  setupDescription: i18n.translate(
    'xpack.elasticsearchHome.referenceAppWizard.multimodal.setupDescription',
    {
      defaultMessage:
        'From the repository root, install the demo, load the sample data into Elasticsearch, and start the app.',
    }
  ),
  thingsToTry: [
    i18n.translate(
      'xpack.elasticsearchHome.referenceAppWizard.multimodal.thingsToTry.bronzeHelmet',
      {
        defaultMessage: 'Search "bronze helmet" and read the image matches.',
      }
    ),
    i18n.translate(
      'xpack.elasticsearchHome.referenceAppWizard.multimodal.thingsToTry.uploadImage',
      {
        defaultMessage: 'Upload an image and find similar objects.',
      }
    ),
  ],
};

export const RAG_DEMO: ReferenceAppDemo = {
  id: 'rag',
  title: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.rag.title', {
    defaultMessage: 'Retrieval-augmented generation',
  }),
  description: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.rag.description', {
    defaultMessage:
      'Answers from the semantic index, with citations, reranked retrieval, and generations from your model provider.',
  }),
  features: [
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.rag.features.citedAnswersLabel', {
      defaultMessage: 'Cited answers',
    }),
    i18n.translate(
      'xpack.elasticsearchHome.referenceAppWizard.rag.features.rerankedRetrievalLabel',
      {
        defaultMessage: 'Reranked retrieval',
      }
    ),
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.rag.features.modelProviderLabel', {
      defaultMessage: 'Your model provider',
    }),
  ],
  directory: 'use-cases/rag/demo',
  readmePath: 'use-cases/rag/README.md',
  setupDescription: i18n.translate(
    'xpack.elasticsearchHome.referenceAppWizard.rag.setupDescription',
    {
      defaultMessage:
        "From the repository root, install the demo, load the sample data into Elasticsearch, and start the app. If an Elastic-managed model isn't available, setup asks for a model provider and API key.",
    }
  ),
  thingsToTry: [
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.rag.thingsToTry.askQuestion', {
      defaultMessage: 'Ask a question about an artwork and read the cited answer.',
    }),
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.rag.thingsToTry.inspectAnswer', {
      defaultMessage: 'Open Dev mode to see the search request and the prompt behind the answer.',
    }),
  ],
};

export const REFERENCE_APP_DEMOS: readonly ReferenceAppDemo[] = [
  SEMANTIC_DEMO,
  MULTIMODAL_DEMO,
  RAG_DEMO,
];
