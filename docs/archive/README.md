# Archived documents

Decision records and design notes whose verdict has been implemented or
superseded. Their still-true content lives in the current documentation and
code named below, so the source pages were deleted on 2026-12-15; this index
is the record of what was removed. The original text remains in git history
(`git log --all -- <path>`, then `git show <commit>:<path>`). Current
behaviour is described by the live documentation linked from
[`../README.md`](../README.md) and by the code. Do not implement from an
archived page, and do not update one to match the present — write the
current fact in the live page instead.

| Deleted doc | Distilled into / superseded by |
|---|---|
| `pagedjs-cf-spike.md` | Superseded by the pdf-lib approach now in `server/lib/toc-pages.ts` and `server/lib/pdf.ts`: report TOC page numbers are produced without Paged.js |
| `toc-pdflib-spike.md` | Verdict implemented in `server/lib/toc-pages.ts` and `server/lib/pdf.ts` (two-pass TOC page numbers) |
| `word-export-spike.md` | Verdict implemented: `docx` is a dependency and Word export in `server/lib/report-docx.ts` runs through `WORD_EXPORT_QUEUE` |
| `mcp-migration-decisions.md` | Current design in [`../develop/conventions/mcp-oauth-notes.md`](../develop/conventions/mcp-oauth-notes.md) and [`../develop/native-clients.md`](../develop/native-clients.md) |
