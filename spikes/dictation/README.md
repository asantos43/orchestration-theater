<!-- SPDX-License-Identifier: MPL-2.0 -->
# Spike do ditado (P14)

Medição do motor local do ditado (whisper.cpp) na máquina de desenvolvimento, feita em 2026-12-04 (download autorizado pelo dono na mesma data). Só o script e este resultado vão ao git. O que o script baixa e gera (código-fonte, binário, modelos e amostras) fica em `work/`, que o `.gitignore` do spike deixa de fora. O OTheater não empacota nem baixa whisper nem modelo: o dono dá o binário e o modelo pelas chaves `app.dictation.local.binary` e `app.dictation.local.model`.

Marcas: [V] medido aqui, [S] fonte secundária, [N] não confirmado.

## Ambiente [V]

- CPU: AMD (amostra de engenharia, 12 threads lógicas), 32 GB de RAM, Linux (Fedora), sem GPU usada.
- whisper.cpp v1.9.5, compilado só para CPU com cmake (`whisper-cli`), 4 threads.
- Licença do whisper.cpp: MIT [V] (arquivo `LICENSE` do tarball do release v1.9.5).
- Modelos ggml `tiny` (78 MB) e `base` (148 MB), multilíngues.
- Amostras: 4 frases conhecidas geradas pelo `espeak-ng` 1.52.0 (voz robótica) e convertidas para 16 kHz mono s16 com `ffmpeg`.

Hashes sha256 do que foi baixado (para quem repetir):

| arquivo | sha256 |
| --- | --- |
| `whisper.cpp-v1.9.5.tar.gz` | `ff1a9053feb509ff9d7729703355541ae9690073a6b1c40eb692c962e0dc1720` |
| `ggml-tiny.bin` | `be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21` |
| `ggml-base.bin` | `60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe` |

## Como repetir

1. Baixe o release v1.9.5 do whisper.cpp (repositório `ggml-org/whisper.cpp`) e os modelos `ggml-tiny.bin` e `ggml-base.bin` (repositório de modelos `ggerganov/whisper.cpp` no Hugging Face) para `work/`, conferindo os hashes acima.
2. Compile: `cmake -S work/whisper.cpp-1.9.5 -B work/build -DCMAKE_BUILD_TYPE=Release && cmake --build work/build -j --target whisper-cli`.
3. Rode `node measure.mjs --threads 4 --models tiny,base`. Precisa de `espeak-ng` e `ffmpeg` no PATH. O script gera as amostras, roda o `whisper-cli` com `/usr/bin/time -v` e escreve `work/result.json`.

Para usar o motor no OTheater: `app.dictation.local.binary` = caminho do `whisper-cli` e `app.dictation.local.model` = caminho do `ggml-*.bin`.

## Resultado [V] (ressalva: voz sintética)

`rtf` é o tempo de parede dividido pela duração do áudio (menor é melhor). `RSS` é o pico de memória residente do processo. WER é aproximado: palavras da frase de origem contra o texto reconhecido, sem pontuação e em minúsculas.

| motor | modelo | idioma | amostra | áudio (s) | tempo (s) | rtf | RSS (MB) | WER |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| whisper.cpp v1.9.5 CPU | tiny | pt | curta | 3,67 | 0,51 | 0,14 | 176 | 0,200 |
| whisper.cpp v1.9.5 CPU | tiny | pt | longa | 7,70 | 0,78 | 0,10 | 177 | 0,476 |
| whisper.cpp v1.9.5 CPU | tiny | en | curta | 3,90 | 0,52 | 0,13 | 177 | 0,091 |
| whisper.cpp v1.9.5 CPU | tiny | en | longa | 7,50 | 0,60 | 0,08 | 177 | 0,167 |
| whisper.cpp v1.9.5 CPU | base | pt | curta | 3,67 | 1,07 | 0,29 | 284 | 0,200 |
| whisper.cpp v1.9.5 CPU | base | pt | longa | 7,70 | 1,68 | 0,22 | 285 | 0,381 |
| whisper.cpp v1.9.5 CPU | base | en | curta | 3,90 | 0,96 | 0,25 | 285 | 0,000 |
| whisper.cpp v1.9.5 CPU | base | en | longa | 7,50 | 1,09 | 0,15 | 285 | 0,222 |

Leitura:

- Tempo: de 0,08 a 0,29 da duração do áudio, em 4 threads de CPU [V]. Um ditado de 10 s fica pronto em cerca de 1 a 3 s depois de parar.
- Memória: cerca de 177 MB (tiny) e 285 MB (base) de RSS de pico [V].
- WER: de 0 a 0,22 em inglês e de 0,20 a 0,48 em português [V], mas com voz robótica do `espeak-ng`, o que tende a piorar o resultado [N]. Em voz humana, o erro deve ser menor [N]; só uma gravação real do dono confirma. O `tiny` erra mais em português que o `base`; o `base` é o ponto de partida sugerido, o que é uma [proposta] (o OTheater não escolhe o modelo, o dono o configura).
- A diferença do tempo entre as frases curta e longa não é linear porque o custo fixo de carregar o modelo pesa mais nas curtas [N, sem medir o carregamento isolado].

## Web Speech (motor `browser`) [N]

Não foi medido: depende do navegador, da voz humana e do microfone, e não roda sem interface. O Chrome envia o áudio a um serviço do Google no reconhecimento [S: documentação da Web Speech API na MDN, https://developer.mozilla.org/docs/Web/API/Web_Speech_API, consultada em 2026-12-04]. Por isso o modo `auto` só cai nele quando o whisper.cpp não está configurado, e mostra o aviso de que o áudio sai da máquina.

O que o dono precisa testar à mão:

1. No Chrome, com `app.dictation.engine` = `browser`, ditar uma frase em português e outra em inglês, e anotar a qualidade, a latência até o texto parcial e se o aviso aparece.
2. Com `app.dictation.engine` = `auto` e sem `app.dictation.local.binary`, conferir o aviso "o áudio sai da máquina" e o evento `dictation.fallback`.
3. Com o whisper.cpp configurado (`tiny` e `base`), ditar com a sua voz e comparar o texto com o do Chrome.
4. Negar a permissão do microfone e ver o estado de erro da barra.
5. Em Firefox e Safari a Web Speech API não existe ou é parcial [N]: a barra deve mostrar o erro "não suportado".

O padrão `auto` (local primeiro) só vira definitivo depois que o dono vir esta medição.
