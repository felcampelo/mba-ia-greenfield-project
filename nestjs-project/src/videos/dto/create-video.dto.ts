import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  MAX_VIDEO_SIZE_BYTES,
  VIDEO_CONTENT_TYPES,
  type VideoContentType,
} from '../video-upload.constants';

export class CreateVideoDto {
  /** Original name of the file, also used as the initial title. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  // PostgreSQL rejects NUL, and no control character belongs in a filename.
  @Matches(/^\P{Cc}*$/u, {
    message: 'filename must not contain control characters',
  })
  filename: string;

  @IsIn(VIDEO_CONTENT_TYPES)
  content_type: VideoContentType;

  /** Exact size of the file in bytes, up to 10 GiB. */
  @IsInt()
  @Min(1)
  @Max(MAX_VIDEO_SIZE_BYTES)
  size_bytes: number;
}
