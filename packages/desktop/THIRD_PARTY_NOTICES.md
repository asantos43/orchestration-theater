# Third-party notices (the desktop app)

The desktop app of OTheater (Phase 13; `packages/desktop`, decision N453) is **Electron 45.6.1**
(https://www.electronjs.org/) with the code of OTheater on top of it. The app is a separate file of the
release, `otheater-desktop-<version>-<platform>.tar.gz`, that the installers and the updater unpack
into the `desktop/` folder beside `ot`. Electron is a build input and is not an npm dependency of the
daemon, so it is not in the list of packages of the executable; this section is how its license reaches
the user.

Electron, as distributed (verified locally on 2026-12-07 against the `electron` 45.6.1 npm package, whose
`LICENSE` is copied below):

- Electron is licensed under the MIT license below.
- Electron carries Chromium, Node.js and the libraries they use. Their licenses are in
  `LICENSES.chromium.html`, a file that Electron ships and that the app folder keeps at its root
  (`desktop/LICENSES.chromium.html`; on macOS it is beside `OTheater.app`). The same folder keeps the
  `LICENSE` of Electron. The archive of the release carries both, plus a copy of this text as
  `THIRD_PARTY_NOTICES-desktop.md`. The release build refuses to make the archive when one of them is missing.
- The packager (`@electron/packager`), esbuild and the tools that make the folder are build tools and
  are not distributed.

```text
Copyright (c) Electron contributors
Copyright (c) 2013-2020 GitHub Inc.

Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```
