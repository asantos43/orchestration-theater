// SPDX-License-Identifier: MPL-2.0
/**
 * The grids of the art as the mockup of the owner draws them (`tui.html`, option D, 2026-12-01),
 * cell by cell: `t` is the text of the row and `k` has one character per cell, the class of the cell
 * (`.` none, `c` cortina, `p` piso, `b` bold, `d` dim, `0` to `7` the gradient). Generated once from the
 * functions of the mockup; `art.test.ts` compares the port with them.
 */

export const MOCKUP_WIDE: readonly { readonly t: string; readonly k: string }[] = [
  {
    t: '████████████████████████████████████████████████████████████████████████████████',
    k: 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
  },
  {
    t: '▀█▀▀▀▀█▀▀▀▀█▀▀▀▀█▀▀▀▀█▀▀▀▀█▀▀▀▀█▀▀▀▀█▀▀▀▀█▀▀▀▀█▀▀▀▀█▀▀▀▀█▀▀▀▀█▀▀▀▀█▀▀▀▀█▀▀▀▀█▀▀▀',
    k: 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
  },
  {
    t: '██▓█▓██                                                                  ██▓█▓██',
    k: 'ccccccc..................................................................ccccccc',
  },
  {
    t: '██▓█▓█▌  ▄█▀▀█▄  ██████  ██  ██  ██▀▀▀▀  ▄█▀▀█▄  ██████  ██▀▀▀▀  ██▀▀█▄  ▐█▓█▓██',
    k: 'ccccccc..000000..111111..22..22..333333..444444..555555..666666..777777..ccccccc',
  },
  {
    t: '█▓█▓██   ██  ██    ██    ██▄▄██  ██▄▄▄   ██▄▄██    ██    ██▄▄▄   ██▄▄█▀   ██▓█▓█',
    k: 'ccccccc..00..00....11....222222..33333...444444....55....66666...777777..ccccccc',
  },
  {
    t: '██▓█▌    ██  ██    ██    ██▀▀██  ██      ██  ██    ██    ██      ██▀█▄     ▐█▓██',
    k: 'ccccccc..00..00....11....222222..33......44..44....55....66......77777...ccccccc',
  },
  {
    t: '█▓█▌     ▀█▄▄█▀    ██    ██  ██  ██▄▄▄▄  ██  ██    ██    ██▄▄▄▄  ██  ██     ▐█▓█',
    k: 'ccccccc..000000....11....22..22..333333..44..44....55....666666..77..77..ccccccc',
  },
  {
    t: '▓█▌                                                                          ▐█▓',
    k: 'ccccccc..................................................................ccccccc',
  },
  {
    t: '█▓▌                          Orchestration Theater                           ▐▓█',
    k: 'ccccccc......................bbbbbbbbbbbbbbbbbbbbb.......................ccccccc',
  },
  {
    t: '██▓▌                orquestração multi-agente e multi-conta                 ▐▓██',
    k: 'ccccccc.............ddddddddddddddddddddddddddddddddddddddd..............ccccccc',
  },
  {
    t: '███▓▌                                                                      ▐▓███',
    k: 'ccccccc..................................................................ccccccc',
  },
  {
    t: '▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀',
    k: 'pppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppp',
  },
];

export const MOCKUP_COMPACT: readonly { readonly t: string; readonly k: string }[] = [
  {
    t: '████████████████████████████████████████████████████████',
    k: 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
  },
  {
    t: '▀█▀▀▀▀█▀▀▀▀█▀▀▀▀█▀▀▀▀█▀▀▀▀█▀▀▀▀█▀▀▀▀█▀▀▀▀█▀▀▀▀█▀▀▀▀█▀▀▀▀',
    k: 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
  },
  {
    t: '█▓█▌                                                ▐█▓█',
    k: 'cccc................................................cccc',
  },
  {
    t: '█▓▌ ▄▀▀▀▄ ▀▀█▀▀ █   █ █▀▀▀▀ ▄▀▀▀▄ ▀▀█▀▀ █▀▀▀▀ █▀▀▀▄  ▐▓█',
    k: 'cccc00000.11111.2...2.33333.44444.55555.66666.77777.cccc',
  },
  {
    t: '▓▌  █   █   █   █▀▀▀█ █▀▀▀  █▄▄▄█   █   █▀▀▀  █▀█▀    ▐▓',
    k: 'cccc0...0...1...22222.3333..44444...5...6666..7777..cccc',
  },
  {
    t: '█▌  ▀▄▄▄▀   █   █   █ █▄▄▄▄ █   █   █   █▄▄▄▄ █  ▀▄   ▐█',
    k: 'cccc00000...1...2...2.33333.4...4...5...66666.7..77.cccc',
  },
  {
    t: '█▓▌                                                  ▐▓█',
    k: 'cccc................................................cccc',
  },
  {
    t: '▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀',
    k: 'pppppppppppppppppppppppppppppppppppppppppppppppppppppppp',
  },
];
