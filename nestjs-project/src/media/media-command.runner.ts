import { execFile } from 'node:child_process';
import { Injectable } from '@nestjs/common';

export type MediaCommand = 'ffprobe' | 'ffmpeg';

export interface MediaCommandOptions {
  url: string;
  /** Options placed before the input. */
  inputOptions?: string[];
  /** Options placed after the input. */
  outputOptions?: string[];
  timeoutMs: number;
}

// Uploaded files are untrusted. Without both lists, a playlist disguised as a
// video could make the worker open local files or call other services.
const ALLOWED_PROTOCOLS = 'http,https,tcp,tls';
const ALLOWED_FORMATS = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm';

const MAX_OUTPUT_BYTES = 32 * 1024 ** 2;

export class MediaCommandError extends Error {
  constructor(
    message: string,
    readonly stdout: string,
    readonly stderr: string,
    readonly timedOut: boolean,
  ) {
    super(message);
    this.name = 'MediaCommandError';
  }
}

@Injectable()
export class MediaCommandRunner {
  /** Resolves with what the command wrote to stdout. */
  run(command: MediaCommand, options: MediaCommandOptions): Promise<Buffer> {
    const { url, inputOptions = [], outputOptions = [], timeoutMs } = options;
    const args = [
      ...['-v', 'error'],
      ...['-protocol_whitelist', ALLOWED_PROTOCOLS],
      ...['-format_whitelist', ALLOWED_FORMATS],
      ...inputOptions,
      ...['-i', url],
      ...outputOptions,
    ];

    return new Promise((resolve, reject) => {
      const child = execFile(
        command,
        args,
        {
          encoding: 'buffer',
          timeout: timeoutMs,
          killSignal: 'SIGKILL',
          maxBuffer: MAX_OUTPUT_BYTES,
        },
        (error, stdout, stderr) => {
          if (!error) return resolve(stdout);

          // Neither error.message nor the raw stderr is safe to log: both
          // repeat the URL, whose signature gives access to the file.
          const safeStderr = stderr.toString().replaceAll(url, '<input>');
          const timedOut = error.killed === true && error.code === null;
          const outcome = timedOut
            ? `exceeded ${timeoutMs} ms`
            : `failed with ${error.code ?? error.signal}`;
          reject(
            new MediaCommandError(
              `${command} ${outcome}: ${safeStderr.trim().slice(-500)}`,
              stdout.toString(),
              safeStderr,
              timedOut,
            ),
          );
        },
      );
      child.stdin?.end();
    });
  }
}
