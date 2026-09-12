import { createServer } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultConfig } from '../../shared/defaultConfig';
import type { AppConfig, RoughCutScriptItem } from '../../shared/types';
import { LmStudioSummarizer } from './lmStudioSummarizer';

const servers: Array<ReturnType<typeof createServer>> = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
});

describe('LmStudioSummarizer rough-cut assembly', () => {
  it('uses one global pass that may remove and reorder semantic duplicates', async () => {
    let requestBody: Record<string, unknown> | undefined;
    const server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      request.on('end', () => {
        requestBody = JSON.parse(Buffer.concat(chunks).toString('utf-8')) as Record<string, unknown>;
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify({ choices: [{ message: { content: '{"script":[3,1]}' } }] }));
      });
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing fixture address');

    const config: AppConfig = {
      ...structuredClone(defaultConfig),
      summaries: {
        lmStudioBaseUrl: `http://127.0.0.1:${address.port}`,
        model: 'local-editor',
      },
    };
    const items: RoughCutScriptItem[] = [1, 2, 3].map((id) => ({
      id,
      startMs: id * 1_000,
      endMs: id * 1_000 + 900,
      text: `Complete candidate soundbite number ${id}`,
      selected: true,
      score: 80,
      reason: 'fixture',
    }));

    await expect(new LmStudioSummarizer().orderRoughCutScript(items, config, 22)).resolves.toEqual([3, 1]);
    expect(requestBody?.response_format).toMatchObject({
      json_schema: {
        schema: {
          properties: {
            script: { items: { type: 'integer' } },
          },
        },
      },
    });
    expect(requestBody?.max_tokens).toBe(256);
    expect(JSON.stringify(requestBody)).toContain('maximum duration budget');
    expect(JSON.stringify(requestBody)).toContain('running jokes');
  });
});
