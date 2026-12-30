import { once } from 'node:events';
import { createServer, type Server, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';
import { MediaCommandError, MediaCommandRunner } from './media-command.runner';

const SECRET = 'X-Amz-Signature=secret';

describe('MediaCommandRunner (integration)', () => {
  const runner = new MediaCommandRunner();
  let server: Server;
  let onConnection: (socket: Socket) => void;

  beforeAll(async () => {
    server = createServer((socket) => {
      // A socket only closes after everything it received is consumed.
      socket.on('error', () => {}).resume();
      onConnection(socket);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
  });

  afterAll(async () => {
    server.close();
    await once(server, 'close');
  });

  const serverUrl = () =>
    `http://127.0.0.1:${(server.address() as AddressInfo).port}/v.mp4?${SECRET}`;

  async function failure(url: string, timeoutMs = 10_000) {
    const error: unknown = await runner
      .run('ffprobe', { url, timeoutMs })
      .catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(MediaCommandError);
    return error as MediaCommandError;
  }

  it('should kill the process when it exceeds the time limit', async () => {
    let closed: Promise<unknown> | undefined;
    onConnection = (socket) => {
      closed = once(socket, 'close');
    };

    const error = await failure(serverUrl(), 1_000);

    expect(error.timedOut).toBe(true);
    expect(error.message).toContain('ffprobe exceeded 1000 ms');
    // The connection only ends with the process, since the server never answers.
    expect(closed).toBeDefined();
    await closed;
  });

  it('should reject with the exit code when the command fails', async () => {
    onConnection = (socket) => {
      socket.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n');
    };

    const error = await failure(serverUrl());

    expect(error.timedOut).toBe(false);
    expect(error.message).toContain('ffprobe failed with 1');
    expect(error.message).toContain('404 Not Found');
  });

  it('should not repeat the signed URL in the error', async () => {
    onConnection = (socket) => socket.destroy();

    const error = await failure(serverUrl());

    expect(error.message).not.toContain(SECRET);
    expect(error.stderr).not.toContain(SECRET);
  });

  it('should refuse to open local files', async () => {
    const error = await failure('/etc/passwd');

    expect(error.stderr).toContain("Protocol 'file' not on whitelist");
  });
});
