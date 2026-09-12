import { createServer } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { lmStudioFetch } from './lmStudioClient';

const servers: Array<ReturnType<typeof createServer>> = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
});

describe('lmStudioFetch', () => {
  it('returns a local response', async () => {
    const server = createServer((_request, response) => response.end('ok'));
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing fixture address');
    await expect(
      lmStudioFetch(`http://127.0.0.1:${address.port}`, {}, 1000).then((response) => response.text())
    ).resolves.toBe('ok');
  });

  it('aborts a stalled request at its deadline', async () => {
    const server = createServer(() => undefined);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing fixture address');
    await expect(lmStudioFetch(`http://127.0.0.1:${address.port}`, {}, 25)).rejects.toThrow(
      'timed out after 1 seconds'
    );
  });
});
