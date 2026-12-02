# Origem do `@otheater/file-viewers`

Os visualizadores deste pacote foram copiados do **Folder Browser** (repositório `folder-browser`, do mesmo dono),
no commit `6e239f43492ea5c8ab3e2a161f3e8407e056fb18`, sob a **MPL-2.0**. Cada arquivo copiado ou adaptado traz no
cabeçalho o `SPDX-License-Identifier: MPL-2.0`, o `Copied-From: folder-browser <caminho> <commit>` e, quando mudou, um
`Modified:` que diz o quê. A lista está em `tools/verify/copied-code.json`, e a licença do próprio repositório (MPL-2.0)
vale para todos eles.

| Arquivo deste pacote | Origem no Folder Browser | O que mudou |
| --- | --- | --- |
| `src/kind.ts` | `core/filekind.ts` | só texto/código, imagem e PDF; o resto vira `unsupported` com o motivo; limites viram `Limits` |
| `src/zoom.ts` | `src/views/zoom.ts` | `Limits` virou `ZoomLimits`; acrescentado `formatBytes` |
| `src/markdown.ts` | `src/views/markdown.ts` | segundo renderizador (`links: 'none'`) para o quadro isolado |
| `src/highlight.ts` | `src/views/codeTheme.ts` | cores por classes `tok-*`; sem SCSS/Sass/Less; `highlightToHtml` novo |
| `src/pdfPasswords.ts` | `src/views/pdfPasswords.ts` | só formatação |
| `src/useSize.ts` | `src/views/useViewport.ts` | só o hook de tamanho |
| `src/Toolbar.tsx` | `src/views/Toolbar.tsx` | sem fonte de ícones, sem Tailwind, sem i18n por contexto |
| `src/CodeViewer.tsx`, `src/TextViewer.tsx` | `src/views/CodeView.tsx`, `TextView.tsx` | só leitura; sem editor, histórico, busca e Formatar |
| `src/ImageViewer.tsx` | `src/views/ImageView.tsx` | sem estado por aba nem zoom do workbench |
| `src/PdfViewer.tsx` | `src/views/PdfView.tsx` | o worker e os dados do pdf.js vêm do host (`PdfConfig`) |
| `src/MarkdownViewer.tsx` | `src/views/MarkdownView.tsx` | o link vai para `onOpenLink`, não para `window.fb` |
| `src/FileViewer.tsx` | `src/views/FileView.tsx` | a escolha do visualizador parte de um `FileSource` |
| `src/styles.css` | `src/views/pdf.css` | a camada de texto do PDF é a mesma (regras do próprio pdf.js, Apache-2.0); o resto é novo |

O que é original deste repositório (sem origem no Folder Browser): `src/source.ts` (`FileSource`), `src/frame.ts` e
`src/SandboxFrame.tsx` (quadro isolado), `src/config.ts` (chaves `app.files.*`), `src/labels.ts` (textos) e os testes.

O que **não** foi copiado, e por quê (licenças das dependências), está no bloco "Feito no P12a" de
`docs/32-PLANO-DA-FASE-12.md`.
