import { createServer, type AddressInfo, type Socket } from 'node:net';
import { expect, it } from 'vitest';
import { createDatabase } from './client';

it('ping gives up on a database that accepts the connection and never answers', async () => {
  const sockets: Socket[] = [];
  const mute = createServer((socket) => {
    socket.on('error', () => {});
    sockets.push(socket);
  });
  await new Promise<void>((resolve) => mute.listen(0, '127.0.0.1', resolve));
  const database = createDatabase(`postgres://u:p@127.0.0.1:${(mute.address() as AddressInfo).port}/x`);
  try {
    const started = Date.now();
    expect(await database.ping(150)).toBe(false);
    // Well before the 10 s the driver would wait for the connection.
    expect(Date.now() - started).toBeLessThan(3000);
    expect(sockets).not.toHaveLength(0);
  } finally {
    for (const socket of sockets) socket.destroy();
    mute.close();
    await database.sql.end({ timeout: 0 });
  }
});
