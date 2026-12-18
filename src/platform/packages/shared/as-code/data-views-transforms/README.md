# @kbn/as-code-data-views-transforms

## Saved object references

Use `extractDataViewReference` when storing a data view in its as-code shape.
It replaces `ref_id` with `ref_name` and returns the corresponding `index-pattern` reference.
Inline data views keep their full specification and produce no references.

```ts
import { extractDataViewReference, injectDataViewReference } from '@kbn/as-code-data-views-transforms';

const { dataView, references } = extractDataViewReference(
  { type: 'data_view_reference', ref_id: 'logs' },
  { refNamePrefix: 'tabs[0]' }
);
// dataView.ref_name is 'tabs[0].data_source.ref_id' for this saved data view.
const dataSource = injectDataViewReference(dataView, references);
```

On read, pass the saved object's current references so that imports use the remapped ID.
`injectDataViewReference` throws if the named data view reference is missing.
