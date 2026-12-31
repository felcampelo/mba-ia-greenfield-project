import { ApiProperty } from '@nestjs/swagger';
import { VideoErrorReason, VideoStatus } from '../entities/video.entity';

/**
 * What the API shows about a video. The internal id, the upload id and the
 * storage keys are left out on purpose.
 */
export class VideoResponseDto {
  @ApiProperty({ example: 'dQw4w9WgXcQ' })
  public_id: string;

  @ApiProperty({ example: 'Minha viagem' })
  title: string;

  @ApiProperty({ enum: VideoStatus, enumName: 'VideoStatus' })
  status: VideoStatus;

  @ApiProperty({
    type: String,
    enum: VideoErrorReason,
    nullable: true,
    description: 'Filled only when the status is `error`',
  })
  error_reason: VideoErrorReason | null;

  @ApiProperty({ example: 'Minha viagem.mp4' })
  original_filename: string;

  @ApiProperty({ example: 'video/mp4' })
  content_type: string;

  @ApiProperty({ type: 'integer', example: 157286400 })
  size_bytes: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 93.4,
    description: 'Like the other metadata, null until the video is processed',
  })
  duration_seconds: number | null;

  @ApiProperty({ type: 'integer', nullable: true, example: 1920 })
  width: number | null;

  @ApiProperty({ type: 'integer', nullable: true, example: 1080 })
  height: number | null;

  @ApiProperty({ type: String, nullable: true, example: 'h264' })
  video_codec: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'aac',
    description: 'Also null when the video has no audio',
  })
  audio_codec: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'mp4' })
  container: string | null;

  @ApiProperty({
    type: String,
    format: 'uri',
    nullable: true,
    description: 'Signed URL, valid for 6 hours',
  })
  thumbnail_url: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  created_at: string;
}
