import type { Queue } from 'bullmq';

/** Removes every job, refusing a queue outside the test prefix. */
export async function cleanTestQueue(queue: Queue): Promise<void> {
  if (!queue.opts.prefix?.endsWith('_test')) {
    throw new Error(`Not a test queue: ${queue.opts.prefix}:${queue.name}`);
  }
  await queue.obliterate({ force: true });
}
