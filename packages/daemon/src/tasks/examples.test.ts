// SPDX-License-Identifier: MPL-2.0
// The two example tasks of `examples/tasks/` (Fase 9b, P13): the definitions pass the schema and the
// rehearsal of `task.define`, and a run goes to the end with the fake agent, the fake e-mail plugin
// and the fake code host. The scripts are real processes over a server on the loopback address.
// No scheduler: the scheduled firing is another step. The clock of the service is a FakeClock.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { validateTaskDefinition } from '@otheater/workflows';
import { afterEach, describe, expect, it } from 'vitest';
import { describeWithLauncher } from '../launcher-fixture.js';
import {
  CODE_HOST_REPO,
  EXAMPLE_NAMES,
  EXAMPLE_VALIDATE,
  TEST_SMTP_SECRET,
  entriesOfZip,
  exampleDefinition,
  exampleFolders,
  exampleHarness,
  exampleText,
  fixtureServer,
  rssOf,
  zipOf,
  type ExampleHarness,
  type FixtureServer,
} from './examples.test-support.js';

const GOOD_ONE = 'date,item,amount\n2026-11-02,Coffee,3.10\n2026-11-01,"Tea, green",0.20\n';
const GOOD_TWO =
  '\uFEFFdate,item,amount\r\n2026-11-03,Refund,-1.30\r\n2026-11-01,=SUM(A1),0.10\r\n';

const harnesses: ExampleHarness[] = [];
const servers: FixtureServer[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
  await Promise.all(harnesses.splice(0).map((harness) => harness.close()));
});

async function harnessOf(): Promise<ExampleHarness> {
  const harness = await exampleHarness();
  harnesses.push(harness);
  return harness;
}

async function serverOf(routes: Parameters<typeof fixtureServer>[0]): Promise<FixtureServer> {
  const server = await fixtureServer(routes);
  servers.push(server);
  return server;
}

/** Everything a run left that an agent or a person could read, as one text to look into. */
async function everythingOf(harness: ExampleHarness): Promise<string> {
  const events = await harness.world.store.events.readFrom(0, 20_000);
  return JSON.stringify({
    events,
    requests: harness.port.requests,
    calls: harness.tools.callArgs,
  });
}

describe('the definitions of the examples', () => {
  for (const name of EXAMPLE_NAMES) {
    it(`${name} passes the schema and the validator of the engine`, async () => {
      const result = validateTaskDefinition(await exampleDefinition(name), {
        ...EXAMPLE_VALIDATE,
        expectedId: `task-${name}`,
      });
      expect(result.ok).toBe(true);
    });

    it(`${name} has no secret and no address of a real person`, async () => {
      const text = JSON.stringify(await exampleDefinition(name));
      expect(text).not.toContain(TEST_SMTP_SECRET);
      expect(text).not.toMatch(/[\w.+-]+@(?!example\.invalid)[\w-]+\.[a-z]+/i);
    });

    it(`${name} passes the rehearsal of task.define (required) and is saved`, async () => {
      const harness = await harnessOf();
      const { taskId, rehearsal } = await harness.makeTask(name);
      expect(taskId).toBe(`task-${name}`);
      expect(rehearsal).toMatchObject({ status: 'done' });
      expect((await harness.files.latest(taskId))?.version).toBe('1.0.0');
      // the rehearsal runs no script and sends nothing
      expect(harness.tools.calls).toEqual([]);
      expect(harness.tools.mail.outbox).toEqual([]);
    });
  }
});

describeWithLauncher('the recipient is fixed in the definition and checked by the plugin', () => {
  it('a recipient the plugin does not allow ends the delivery in failed and nothing is sent', async () => {
    const harness = await harnessOf();
    const server = await serverOf({
      '/daily.zip': { type: 'application/zip', body: zipOf([{ name: 'one.csv', data: GOOD_ONE }]) },
    });
    const { taskId, rehearsal } = await harness.makeTask('daily-consolidation', (definition) => {
      const workflow = definition.workflow as {
        nodes: { send: { params: { recipient: string } } };
      };
      workflow.nodes.send.params.recipient = 'someone@example.invalid';
    });
    // the rehearsal does not call the plugin, so it cannot know
    expect(rehearsal).toMatchObject({ status: 'done' });
    const { record } = await harness.runToEnd(taskId, { url: `${server.origin}/daily.zip` });
    expect(record).toMatchObject({ status: 'failed' });
    expect(harness.tools.calls).toEqual(['mail__send']);
    expect(harness.tools.mail.outbox).toEqual([]);
    expect(harness.tools.mail.logins).toBe(0);
    const delivered = await harness.events('workflow.delivery.finished');
    expect(delivered.map((event) => event.payload)).toMatchObject([
      { recipient: 'someone@example.invalid', outcome: 'failed' },
    ]);
  });
});

const NOVEMBER_2 = (hour: string): string => `Mon, 02 Nov 2026 ${hour}:00:00 GMT`;

function feedsOf(): Record<string, { type: string; body: string }> {
  return {
    '/one.xml': {
      type: 'application/rss+xml',
      body: rssOf('Portal One', [
        {
          title: 'Alpha story',
          link: 'https://one.example.invalid/alpha',
          published: NOVEMBER_2('08'),
        },
        {
          title: 'Bravo story',
          link: 'https://one.example.invalid/bravo',
          published: NOVEMBER_2('09'),
        },
        {
          title: 'Charlie story',
          link: 'https://one.example.invalid/charlie',
          published: NOVEMBER_2('10'),
        },
      ]),
    },
    '/two.xml': {
      type: 'application/rss+xml',
      body: rssOf('Portal Two', [
        {
          title: 'Delta story',
          link: 'https://two.example.invalid/delta',
          published: NOVEMBER_2('11'),
        },
        // the same story as in the first feed: it is kept once
        {
          title: 'Charlie story',
          link: 'https://one.example.invalid/charlie',
          published: NOVEMBER_2('10'),
        },
      ]),
    },
  };
}

describeWithLauncher('daily-headlines: a run', () => {
  async function runHeadlines(summary: Record<string, unknown>, edition = '2026-11-29') {
    const harness = await harnessOf();
    const server = await serverOf(feedsOf());
    const { taskId } = await harness.makeTask('daily-headlines');
    harness.port.answer('summarize', { result: summary });
    const run = await harness.runToEnd(taskId, {
      sources: [`${server.origin}/one.xml`, `${server.origin}/two.xml`],
      max_items: 3,
      edition,
    });
    return { harness, server, taskId, ...run };
  }

  const SUMMARY = {
    title: 'The day in two lines',
    sections: [
      {
        heading: 'Afternoon',
        summary: 'Delta and Charlie, with a <script>alert(1)</script> inside.',
        links: [
          'https://two.example.invalid/delta',
          'javascript:alert(1)',
          'https://evil.example.invalid/invented',
        ],
      },
      {
        heading: 'Morning',
        summary: 'Bravo.',
        links: ['https://one.example.invalid/bravo'],
      },
    ],
  };

  it('goes to the end: the page, the pull request and the e-mail', async () => {
    const { harness, record, folder, n } = await runHeadlines(SUMMARY);
    expect(record).toMatchObject({ status: 'done', artifact: { path: 'report.html' } });
    expect(n).toBe(1);
    const page = await readFile(join(folder, 'report.html'), 'utf8');
    expect(page).toContain('The day in two lines');
    expect(page).toContain('https://two.example.invalid/delta');
    // what the model wrote is text, never markup, and a link it invented is dropped
    expect(page).not.toContain('<script');
    expect(page).toContain('&lt;script&gt;');
    expect(page).not.toContain('javascript:');
    expect(page).not.toContain('evil.example.invalid');

    // the pull request is on the code host, with the page
    const host = harness.tools.codeHost;
    expect(host.host.pullRequests()).toMatchObject([
      { headBranch: 'headlines/2026-11-29', baseBranch: 'main', title: 'Headlines of 2026-11-29' },
    ]);
    expect(host.files.get(`${CODE_HOST_REPO}:headlines/2026-11-29:reports/2026-11-29.html`)).toBe(
      page,
    );

    // the e-mail went to the fixed reader, with the same page
    expect(harness.tools.mail.outbox).toHaveLength(1);
    const [mail] = harness.tools.mail.outbox;
    expect(mail).toMatchObject({
      to: 'reader@example.invalid',
      subject: 'Daily headlines',
      name: 'report.html',
    });
    expect(mail?.body.toString('utf8')).toBe(page);
    expect(harness.tools.calls).toEqual(['codehost__open_pr', 'mail__send']);
    const delivered = await harness.events('workflow.delivery.finished');
    expect(delivered.map((event) => event.payload)).toMatchObject([
      { tool: 'mail__send', recipient: 'reader@example.invalid', outcome: 'delivered' },
    ]);
  });

  it('asks the model once, with the newest headlines and no duplicate', async () => {
    const { harness, server } = await runHeadlines(SUMMARY);
    expect(server.hits.sort()).toEqual(['/one.xml', '/two.xml']);
    expect(harness.port.requests).toHaveLength(1);
    const [request] = harness.port.requests;
    expect(request).toMatchObject({ node: 'summarize', role: 'consultant', mode: 'model' });
    const prompt = request?.prompt ?? '';
    // max_items 3: Delta, Charlie and Bravo; Alpha is the oldest and stays out
    expect(prompt).toContain('Delta story');
    expect(prompt).toContain('Bravo story');
    expect(prompt).not.toContain('Alpha story');
    expect(prompt.split('Charlie story')).toHaveLength(2);
  });

  it('keeps the credential of the e-mail account away from the agent, the events and the arguments', async () => {
    const { harness } = await runHeadlines(SUMMARY);
    expect(harness.tools.mail.logins).toBe(1);
    expect(await everythingOf(harness)).not.toContain(TEST_SMTP_SECRET);
  });

  it('does not send anything when the model gives an answer that breaks the schema twice', async () => {
    const harness = await harnessOf();
    const server = await serverOf(feedsOf());
    const { taskId } = await harness.makeTask('daily-headlines');
    harness.port.answer('summarize', { result: { title: '', sections: [] } });
    harness.port.answer('summarize', { result: { title: 'x' } });
    const { record } = await harness.runToEnd(taskId, {
      sources: [`${server.origin}/one.xml`],
    });
    expect(record).toMatchObject({ status: 'failed', artifact: null });
    expect(harness.tools.calls).toEqual([]);
    expect(harness.tools.mail.outbox).toEqual([]);
    expect(harness.tools.codeHost.host.pullRequests()).toEqual([]);
  });

  it('fails without a pull request or an e-mail when a source cannot be read', async () => {
    const harness = await harnessOf();
    const server = await serverOf({});
    const { taskId } = await harness.makeTask('daily-headlines');
    const { record } = await harness.runToEnd(taskId, {
      sources: [`${server.origin}/missing.xml`],
    });
    expect(record?.status).toBe('failed');
    expect(harness.tools.calls).toEqual([]);
    expect(harness.port.requests).toEqual([]);
  });

  it('a source that does not answer is a hole in the report, not the end of the run', async () => {
    const harness = await harnessOf();
    const server = await serverOf(feedsOf());
    const { taskId } = await harness.makeTask('daily-headlines');
    harness.port.answer('summarize', { result: SUMMARY });
    const { record } = await harness.runToEnd(taskId, {
      sources: [`${server.origin}/one.xml`, `${server.origin}/missing.xml`],
    });
    expect(record?.status).toBe('done');
    expect(harness.tools.mail.outbox).toHaveLength(1);
  });

  it('two editions are two pull requests and two e-mails', async () => {
    const harness = await harnessOf();
    const server = await serverOf(feedsOf());
    const { taskId } = await harness.makeTask('daily-headlines');
    for (const edition of ['2026-11-28', '2026-11-29']) {
      harness.port.answer('summarize', { result: SUMMARY });
      const { record } = await harness.runToEnd(taskId, {
        sources: [`${server.origin}/one.xml`, `${server.origin}/two.xml`],
        edition,
      });
      expect(record?.status).toBe('done');
    }
    expect(harness.tools.codeHost.host.pullRequests().map((pull) => pull.headBranch)).toEqual([
      'headlines/2026-11-28',
      'headlines/2026-11-29',
    ]);
    expect(harness.tools.mail.outbox).toHaveLength(2);
  });
});

describeWithLauncher('daily-consolidation: a run', () => {
  async function runConsolidation(archive: Buffer | undefined, path = '/daily.zip') {
    const harness = await harnessOf();
    const server = await serverOf(
      archive === undefined ? {} : { [path]: { type: 'application/zip', body: archive } },
    );
    const { taskId } = await harness.makeTask('daily-consolidation');
    const run = await harness.runToEnd(taskId, { url: `${server.origin}${path}` });
    return { harness, server, taskId, ...run };
  }

  it('goes to the end: one package, e-mailed to the fixed recipient', async () => {
    const { harness, record, folder, server } = await runConsolidation(
      zipOf([
        { name: 'one.csv', data: GOOD_ONE },
        { name: 'more/two.csv', data: GOOD_TWO },
        { name: 'readme.txt', data: 'not a table' },
      ]),
    );
    expect(record).toMatchObject({ status: 'done', artifact: { path: 'consolidated.zip' } });
    expect(server.hits).toEqual(['/daily.zip']);
    expect(harness.tools.calls).toEqual(['mail__send']);
    expect(harness.tools.mail.outbox).toHaveLength(1);
    const [mail] = harness.tools.mail.outbox;
    expect(mail).toMatchObject({
      to: 'owner@example.invalid',
      subject: 'Daily consolidation',
      name: 'consolidated.zip',
    });
    // what was sent is the artifact of the run, byte by byte
    expect(mail?.body.equals(await readFile(join(folder, 'consolidated.zip')))).toBe(true);

    const entries = entriesOfZip(mail?.body ?? Buffer.alloc(0));
    expect([...entries.keys()].sort()).toEqual(['consolidated.csv', 'summary.txt']);
    const sheet = entries.get('consolidated.csv')?.toString('utf8') ?? '';
    expect(sheet.startsWith('\uFEFFsource,date,item,amount\r\n')).toBe(true);
    // dates in order, a formula is only text, a comma is inside quotes, the total is in cents
    expect(sheet.indexOf('2026-11-01')).toBeLessThan(sheet.indexOf('2026-11-02'));
    expect(sheet.indexOf('2026-11-02')).toBeLessThan(sheet.indexOf('2026-11-03'));
    expect(sheet).toContain("'=SUM(A1)");
    expect(sheet).toContain('"Tea, green"');
    expect(sheet).toContain('-1.30');
    expect(sheet.trimEnd().endsWith(',,TOTAL,2.10')).toBe(true);
    expect(entries.get('summary.txt')?.toString('utf8')).toBe('rows: 4\r\ntotal: 2.1\r\n');
  });

  it('keeps the credential of the e-mail account out of everything the run left', async () => {
    const { harness } = await runConsolidation(zipOf([{ name: 'one.csv', data: GOOD_ONE }]));
    expect(harness.tools.mail.logins).toBe(1);
    expect(await everythingOf(harness)).not.toContain(TEST_SMTP_SECRET);
    // no model is used: the agent was never asked
    expect(harness.port.requests).toEqual([]);
  });

  it('a file that does not fit the format ends the run in failed, and sends nothing', async () => {
    const { harness, record } = await runConsolidation(
      zipOf([
        { name: 'one.csv', data: GOOD_ONE },
        { name: 'other.csv', data: 'day,thing,price\n2026-11-01,x,1\n' },
      ]),
    );
    expect(record).toMatchObject({ status: 'failed', artifact: null });
    expect(harness.tools.calls).toEqual([]);
    expect(harness.tools.mail.outbox).toEqual([]);
  });

  it('a row that does not fit the format ends the run in failed, and sends nothing', async () => {
    const { harness, record } = await runConsolidation(
      zipOf([{ name: 'one.csv', data: `${GOOD_ONE}2026-11-04,Bad,12,50\n2026-13-01,x,1\n` }]),
    );
    expect(record?.status).toBe('failed');
    expect(harness.tools.mail.outbox).toEqual([]);
  });

  it('an entry that leaves the folder is refused and nothing is written outside it', async () => {
    const { harness, record, folder } = await runConsolidation(
      zipOf([
        { name: '../escaped.csv', data: GOOD_ONE },
        { name: 'one.csv', data: GOOD_ONE },
      ]),
    );
    expect(record?.status).toBe('failed');
    expect(harness.tools.mail.outbox).toEqual([]);
    await expect(readFile(join(folder, '..', 'escaped.csv'), 'utf8')).rejects.toThrow();
    await expect(readFile(join(folder, 'escaped.csv'), 'utf8')).rejects.toThrow();
  });

  it('a download that is not found, or is not a zip, ends the run in failed', async () => {
    const missing = await runConsolidation(undefined);
    expect(missing.record?.status).toBe('failed');
    expect(missing.harness.tools.mail.outbox).toEqual([]);
    const notZip = await runConsolidation(Buffer.from('this is not an archive'));
    expect(notZip.record?.status).toBe('failed');
    expect(notZip.harness.tools.mail.outbox).toEqual([]);
  });
});

describe('the examples are all covered here', () => {
  it('every folder of examples/tasks is one of the examples tested above', async () => {
    expect(await exampleFolders()).toEqual([...EXAMPLE_NAMES].sort());
  });

  it('each example has a README that names its steps and its scripts', async () => {
    for (const name of EXAMPLE_NAMES) {
      const readme = await exampleText(name, 'README.md');
      const definition = (await exampleDefinition(name)) as {
        workflow: { nodes: Record<string, { step: string; params: { script?: string } }> };
      };
      for (const [node, spec] of Object.entries(definition.workflow.nodes)) {
        expect(readme, `${name}: ${node}`).toContain(`\`${node}\``);
        if (spec.step === 'code' && spec.params.script !== undefined) {
          expect((await exampleText(name, spec.params.script)).length).toBeGreaterThan(0);
        }
      }
    }
  });
});
