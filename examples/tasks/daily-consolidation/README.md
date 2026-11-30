# daily-consolidation

A task for OTheater (Fase 9b, P13): download a daily zip of CSV files, consolidate them into one spreadsheet, pack it and e-mail it to a fixed recipient. No step uses a model.

`definition.json` is the task definition (`task.define` takes it as is). `scripts/` holds the code steps.

| Step                | Kind     | What it does                                                                 |
| ------------------- | -------- | ---------------------------------------------------------------------------- |
| `download`          | code     | fetches the archive (http/https only, no redirects, 20 MB limit)             |
| `unzip`             | code     | unpacks it; unsafe names, encrypted entries and oversized archives are refused |
| `extract`           | code     | reads the rows of every CSV (header `date,item,amount`)                      |
| `build_spreadsheet` | code     | one sorted CSV with a `TOTAL` row, summed in cents                           |
| `package`           | code     | `consolidated.zip`: the spreadsheet and a short summary note                 |
| `send`              | delivery | `mail__send`, a tool of the e-mail plugin                                    |

## What you must provide

- An e-mail plugin with a tool `mail__send` (this repository only has a fake, in `packages/daemon/src/tasks/examples.test-support.ts`). It gets the recipient in `to` and the package as `attachment`, a descriptor `{path, name, type}`. The recipient `owner@example.invalid` is a placeholder: edit it in `definition.json`. It is fixed in the definition, and the plugin keeps the credential.
- The `url` input has a placeholder default.

## Decisions and limits

- [proposta] The spreadsheet is a CSV (UTF-8 with a byte order mark), not an xlsx: an xlsx needs a package and the task installs none. Cells that start with `=`, `+`, `-`, `@` or a control character get a leading quote, so a spreadsheet does not read them as a formula.
- The zip reader and writer (`scripts/zip.mjs`) sit on `node:zlib`; they read stored and deflated entries, no encryption, no zip64.
- If `extract` finds a file or a row that does not fit the format, the edge `extract -> failed` ends the run. Handing that case to an agent is left for a later step (P14).
- Needs Node 24 (`zlib.crc32`).
