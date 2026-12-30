export type MediaContainer = 'mp4' | 'webm';

export interface VideoMetadata {
  durationSeconds: number;
  width: number;
  height: number;
  videoCodec: string;
  /** Null when the file has no audio track. */
  audioCodec: string | null;
  container: MediaContainer;
  sizeBytes: number;
}
