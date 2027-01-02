# @core/domain

Internal pure domain kernel, consumed from source by the web app, the API
and the published packages. Not published to npm.

Rules: no imports from `app/`, `server/`, React or any UI package; no I/O.
Status axes live in `src/status/`; new shared pure logic belongs here rather
than in `server/lib` or a UI package's shared folder.
