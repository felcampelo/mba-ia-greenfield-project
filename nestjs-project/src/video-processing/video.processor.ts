import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, OnModuleDestroy } from '@nestjs/common';
import { type Job, UnrecoverableError } from 'bullmq';
import { MediaRejectedError } from '../media/media-rejected.error';
import {
  VIDEO_PROCESSING_QUEUE,
  type ProcessVideoPayload,
} from '../queue/video-processing.contract';
import { VideoErrorReason } from '../videos/entities/video.entity';
import { VideoStatusService } from '../videos/video-status.service';
import { VideoProcessingService } from './video-processing.service';

type VideoJob = Job<ProcessVideoPayload>;

@Processor(VIDEO_PROCESSING_QUEUE, { concurrency: 1 })
export class VideoProcessor extends WorkerHost implements OnModuleDestroy {
  private readonly logger = new Logger(VideoProcessor.name);

  constructor(
    private readonly videoProcessingService: VideoProcessingService,
    private readonly videoStatusService: VideoStatusService,
  ) {
    super();
  }

  /**
   * Waits for the job in progress. The library only does it in the last
   * shutdown phase, the same in which the database and the storage are closed.
   */
  async onModuleDestroy(): Promise<void> {
    await this.worker.close();
  }

  @OnWorkerEvent('ready')
  onReady(): void {
    this.logger.log(`Consuming queue ${VIDEO_PROCESSING_QUEUE}`);
  }

  async process(job: VideoJob): Promise<void> {
    const videoId = job.data.video_id;
    try {
      await this.videoProcessingService.process(videoId);
    } catch (error) {
      if (error instanceof MediaRejectedError) {
        await this.videoStatusService.markError(videoId, error.reason);
        // Tells the queue not to try again.
        throw new UnrecoverableError(error.message);
      }
      if (isLastAttempt(job)) {
        await this.videoStatusService.markError(
          videoId,
          VideoErrorReason.PROCESSING_FAILED,
        );
      }
      throw error;
    }
  }

  /**
   * Safety net: when the worker dies repeatedly on a job, the queue gives up on
   * it without calling `process`, and the video would stay in processing
   * forever. For the other failures the status is already final and this
   * changes nothing.
   */
  @OnWorkerEvent('failed')
  async onFailed(job: VideoJob | undefined, error: Error): Promise<void> {
    this.logger.warn(`Job ${job?.id} failed: ${error.message}`);
    // Also called for attempts that will be repeated: those have not finished.
    if (!job?.finishedOn) return;

    try {
      await this.videoStatusService.markError(
        job.data.video_id,
        VideoErrorReason.PROCESSING_FAILED,
      );
    } catch (statusError) {
      // Nobody awaits an event listener: a rejection would end the process.
      this.logger.error(`Could not mark video of job ${job.id}`, statusError);
    }
  }
}

/** While the job runs, `attemptsMade` does not count the current attempt. */
function isLastAttempt({ attemptsMade, opts }: VideoJob): boolean {
  return attemptsMade + 1 >= (opts.attempts ?? 1);
}
