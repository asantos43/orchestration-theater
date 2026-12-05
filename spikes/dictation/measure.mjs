// SPDX-License-Identifier: MPL-2.0
// Medição do ditado local (P14): tempo, RSS de pico e WER aproximado do whisper.cpp.
// Uso: node measure.mjs [--threads N] [--models tiny,base]
// Precisa de work/build/bin/whisper-cli e work/models/ggml-*.bin (ver README.md; nada disso vai ao git).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const work = join(here, 'work');
const samples = join(work, 'samples');
const cli = join(work, 'build', 'bin', 'whisper-cli');
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};
const threads = Number(opt('threads', '4'));
const models = opt('models', 'tiny,base').split(',');

/** Frases conhecidas: o texto de origem é a referência do WER. */
const SENTENCES = [
  { id: 'pt-curta', lang: 'pt', voice: 'pt-br', text: 'Crie um teste para a função que soma dois números.' },
  {
    id: 'pt-longa',
    lang: 'pt',
    voice: 'pt-br',
    text: 'Abra o arquivo de configuração, troque a porta do servidor para oito mil e oitenta e rode os testes de novo.',
  },
  { id: 'en-short', lang: 'en', voice: 'en-us', text: 'Write a unit test for the function that adds two numbers.' },
  {
    id: 'en-long',
    lang: 'en',
    voice: 'en-us',
    text: 'Open the configuration file, change the server port to eight thousand and eighty, and run the tests again.',
  },
];

function run(cmd, cmdArgs) {
  const res = spawnSync(cmd, cmdArgs, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (res.status !== 0) throw new Error(`${cmd} falhou: ${res.stderr}`);
  return res;
}

/** Duração do WAV em segundos (PCM 16 kHz mono s16: 44 bytes de cabeçalho). */
function wavSeconds(file) {
  return (statSync(file).size - 44) / (16000 * 2);
}

function words(text) {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/** WER = (substituições + remoções + inserções) / palavras da referência (Levenshtein por palavra). */
function wer(reference, hypothesis) {
  const r = words(reference);
  const h = words(hypothesis);
  const d = Array.from({ length: r.length + 1 }, (_, i) => [i, ...Array(h.length).fill(0)]);
  for (let j = 0; j <= h.length; j += 1) d[0][j] = j;
  for (let i = 1; i <= r.length; i += 1) {
    for (let j = 1; j <= h.length; j += 1) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1));
    }
  }
  return d[r.length][h.length] / Math.max(1, r.length);
}

if (!existsSync(cli)) throw new Error(`falta ${cli}: compile o whisper.cpp (ver README.md)`);
mkdirSync(samples, { recursive: true });

for (const s of SENTENCES) {
  const raw = join(samples, `${s.id}.raw.wav`);
  s.wav = join(samples, `${s.id}.wav`);
  run('espeak-ng', ['-v', s.voice, '-s', '150', '-w', raw, s.text]);
  run('ffmpeg', ['-y', '-loglevel', 'error', '-i', raw, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', s.wav]);
  s.seconds = wavSeconds(s.wav);
}

const rows = [];
for (const model of models) {
  const modelFile = join(work, 'models', `ggml-${model}.bin`);
  if (!existsSync(modelFile)) {
    console.error(`modelo ausente: ${modelFile}`);
    continue;
  }
  for (const s of SENTENCES) {
    // Primeira rodada descartada: aquece o cache de páginas do modelo.
    const cmd = ['-f', '%M %e', '-o', join(work, 'time.txt'), cli, '-m', modelFile, '-f', s.wav, '-l', s.lang, '-nt', '-np', '-t', String(threads)];
    run('/usr/bin/time', cmd);
    const t0 = process.hrtime.bigint();
    const res = run('/usr/bin/time', cmd);
    const wall = Number(process.hrtime.bigint() - t0) / 1e9;
    const [rssKb] = readFileSync(join(work, 'time.txt'), 'utf8').trim().split(/\s+/);
    const text = res.stdout.trim().replace(/\s+/g, ' ');
    rows.push({
      engine: 'whisper.cpp v1.9.5 (CPU)',
      model,
      lang: s.lang,
      sample: s.id,
      audio_s: Number(s.seconds.toFixed(2)),
      wall_s: Number(wall.toFixed(2)),
      rtf: Number((wall / s.seconds).toFixed(2)),
      rss_mb: Math.round(Number(rssKb) / 1024),
      wer: Number(wer(s.text, text).toFixed(3)),
      text,
    });
  }
}

writeFileSync(join(work, 'result.json'), JSON.stringify({ threads, rows }, null, 2));
console.log(`threads=${threads}`);
console.log('| modelo | idioma | amostra | áudio (s) | tempo (s) | tempo/áudio | RSS pico (MB) | WER |');
console.log('|---|---|---|---|---|---|---|---|');
for (const r of rows) {
  console.log(`| ${r.model} | ${r.lang} | ${r.sample} | ${r.audio_s} | ${r.wall_s} | ${r.rtf} | ${r.rss_mb} | ${r.wer} |`);
}
for (const r of rows) console.log(`${r.model}/${r.sample}: ${r.text}`);
