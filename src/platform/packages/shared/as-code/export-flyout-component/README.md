# @kbn/as-code-export-flyout-component

Shared UI component for exporting as-code state as JSON.

Pass `getFileList` to build several files from the prepared state. With more than one file, the flyout lists them
beside a preview of the selected file, each with its own download and Open in Console request, and the footer
downloads the `document` the caller provides. `renderBanner` adds a dismissible banner at the top of the body. With one
file, or without `getFileList`, the flyout shows a single preview as before.
