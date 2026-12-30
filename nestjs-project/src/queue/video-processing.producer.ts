import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import type { JobsOptions, Queue } from 'bullmq';
import { ProcessingQueueUnavailableException } from '../common/exceptions/domain.exception';
import {
  PROCESS_VIDEO_JOB,
  VIDEO_PROCESSING_QUEUE,
  type ProcessVideoPayload,
} from './video-processing.contract';

const ENQUEUE_TIMEOUT_MS = 3_000;

const JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 30_000 },
  // Failed jobs are kept for diagnosis; completed ones would only pile up.
  removeOnComplete: true,
} satisfies JobsOptions;

@Injectable()
export class VideoProcessingProducer {
  private readonly logger = new Logger(VideoProcessingProducer.name);

  constructor(
    @InjectQueue(VIDEO_PROCESSING_QUEUE)
    private readonly queue: Queue<ProcessVideoPayload>,
  ) {}

  /** Safe to repeat: the video id is the job id, so an existing job is kept. */
  async enqueue(videoId: string): Promise<void> {
    try {
      await rejectAfter(
        ENQUEUE_TIMEOUT_MS,
        this.queue.add(
          PROCESS_VIDEO_JOB,
          { video_id: videoId },
          { ...JOB_OPTIONS, jobId: videoId },
        ),
      );
    } catch (error) {
      this.logger.error(`Could not enqueue video ${videoId}`, error);
      throw new ProcessingQueueUnavailableException();
    }
  }
}

/**
 * While Redis is unreachable, BullMQ keeps `add` pending until it reconnects,
 * which would hold the HTTP request open. If the job is still added after the
 * timeout, nothing breaks: the retry finds the same job id.
 */
async function rejectAfter<T>(
  timeoutMs: number,
  operation: Promise<T>,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Queue did not answer in ${timeoutMs} ms`)),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([operation, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
