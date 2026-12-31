import { ApiProperty } from '@nestjs/swagger';

export class VideoUrlResponseDto {
  @ApiProperty({
    type: String,
    format: 'uri',
    description:
      'Signed URL of the original file. Whoever has it can use it, without logging in, until it expires',
  })
  url: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: '6 hours after the response',
  })
  expires_at: string;
}
