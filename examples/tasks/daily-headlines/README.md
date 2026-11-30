# daily-headlines

A task for OTheater (Fase 9b, P13): read a few news sources, group the headlines in a short HTML report, open a pull request with it and e-mail it to a fixed reader.

`definition.json` is the task definition (`task.define` takes it as is). `scripts/` holds the code steps.

| Step         | Kind      | What it does                                                                         |
| ------------ | --------- | ------------------------------------------------------------------------------------ |
| `fetch`      | code      | reads every source at the same time (http/https only, no redirects, size limit)      |
| `normalize`  | code      | RSS, Atom or HTML headings to `{title, link, published, portal}`; no duplicates      |
| `summarize`  | model     | the only model call: groups the headlines and writes the summaries (schema checked)  |
| `build_html` | code      | the page; everything the model wrote is escaped, a link stays only if `normalize` found it |
| `validate`   | code      | refuses a script, an event attribute, a non-http(s) link or anything loaded from outside |
| `open_pr`    | call_tool | `codehost__open_pr`, a tool of the code host plugin                                  |
| `send_email` | delivery  | `mail__send`, a tool of the e-mail plugin                                            |

## What you must provide

- A code host plugin with a tool `codehost__open_pr` and an e-mail plugin with a tool `mail__send`. This repository only has fakes of both (`packages/daemon/src/tasks/examples.test-support.ts`); the names are an example, so change the `tool` fields to the plugins you have. `mail__send` gets the recipient in `to` and the page as `attachment`, a descriptor `{path, name, type}` (an object, so the rehearsal, where `path` is empty, still has something to deliver).
- The recipient (`reader@example.invalid`) and the repository (`example/daily-reports`) are placeholders: edit them in `definition.json`. The recipient is fixed in the definition, so a run input or the model cannot redirect the e-mail. The credential of the e-mail account belongs to the plugin and is never given to an agent.
- The inputs all have defaults (the rehearsal runs with none): `sources`, `max_items`, `language` and `edition`.

## Notes

- Needs Node 18 or newer for `fetch`; no package is installed.
- The scripts write their files under the run folder (`OT_RUN_DIR`) and print one JSON object on stdout.
