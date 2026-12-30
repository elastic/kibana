# Standalone Console services

These factories supply runtime dependencies outside Kibana, not test mocks. See [Core context](core_context.ts), [injected metadata](injected_metadata.ts) and [UI metrics](track_ui_metric.ts) for options and defaults.

## Starting Doc Links outside Kibana

Standalone Console initializes Core services itself. In a Kibana plugin, use `coreStart.docLinks` instead.

```ts
import { DocLinksService } from '@kbn/core-doc-links-browser/internal';
import { createCoreContext, createInjectedMetadata } from './services';

const coreContext = createCoreContext({ mode: 'production' });
const injectedMetadata = createInjectedMetadata({ kibanaBranch: 'main' });
const docLinksService = new DocLinksService(coreContext);
docLinksService.setup();
const docLinks = docLinksService.start({ injectedMetadata });
```

See [the service instances](./index.ts) and [Console initialization](../index.tsx) for the full setup.
