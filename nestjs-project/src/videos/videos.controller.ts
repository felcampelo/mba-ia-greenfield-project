import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { CreateVideoDto } from './dto/create-video.dto';
import { SignUploadPartsDto } from './dto/sign-upload-parts.dto';
import {
  VideoUploadService,
  type CompletedUpload,
  type SignedParts,
  type StartedUpload,
  type UploadProgress,
} from './video-upload.service';

// The global limit protects the auth endpoints; resuming an upload and following
// its processing legitimately exceed it.
@SkipThrottle()
@ApiTags('videos')
@ApiBearerAuth('access-token')
@Controller('videos')
export class VideosController {
  constructor(private readonly videoUploadService: VideoUploadService) {}

  @Post()
  @ApiOperation({
    summary: 'Start a video upload',
    description:
      'Registers the video as a draft in the channel of the authenticated user and opens a multipart upload. The file itself is sent in parts directly to the storage.',
  })
  @ApiResponse({
    status: 201,
    description: 'Draft created and upload opened',
    schema: {
      properties: {
        public_id: { type: 'string', example: 'dQw4w9WgXcQ' },
        title: { type: 'string', example: 'Minha viagem' },
        status: { type: 'string', enum: ['draft'] },
        upload: {
          type: 'object',
          properties: {
            part_size_bytes: { type: 'integer', example: 67108864 },
            part_count: { type: 'integer', example: 3 },
          },
        },
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid field, format not accepted or file above 10 GiB',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  start(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateVideoDto,
  ): Promise<StartedUpload> {
    return this.videoUploadService.start(user.sub, dto);
  }

  @Get(':publicId/upload')
  @ApiOperation({
    summary: 'Get the upload progress',
    description:
      'Tells which parts the storage has already received, so an interrupted upload can be resumed by sending only the missing ones.',
  })
  @ApiResponse({
    status: 200,
    description: 'Upload progress',
    schema: {
      properties: {
        part_size_bytes: { type: 'integer', example: 67108864 },
        part_count: { type: 'integer', example: 3 },
        uploaded_parts: {
          type: 'array',
          items: { type: 'integer' },
          example: [1, 3],
        },
        missing_parts: {
          type: 'array',
          items: { type: 'integer' },
          example: [2],
        },
      },
    },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found in the channel of the authenticated user',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'The video is no longer being uploaded',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 410,
    description: 'The storage has already discarded the upload',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  getProgress(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<UploadProgress> {
    return this.videoUploadService.getProgress(publicId, user.sub);
  }

  @Post(':publicId/upload/parts')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Sign URLs to upload parts',
    description:
      'Returns one temporary URL per part. The client sends the bytes with `PUT` directly to the storage, without the Authorization header. Can be called again to renew expired URLs.',
  })
  @ApiResponse({
    status: 200,
    description: 'Signed URLs, valid for 1 hour',
    schema: {
      properties: {
        parts: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              part_number: { type: 'integer', example: 1 },
              url: { type: 'string', format: 'uri' },
            },
          },
        },
        expires_at: { type: 'string', format: 'date-time' },
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid list or part number beyond the last part',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found in the channel of the authenticated user',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'The video is no longer being uploaded',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 410,
    description: 'The storage has already discarded the upload',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  signParts(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Body() dto: SignUploadPartsDto,
  ): Promise<SignedParts> {
    return this.videoUploadService.signParts(
      publicId,
      user.sub,
      dto.part_numbers,
    );
  }

  @Post(':publicId/upload/complete')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Complete the upload',
    description:
      'Joins the parts, checks the real size of the file and queues the video for processing. Needs no body and can be repeated safely.',
  })
  @ApiResponse({
    status: 202,
    description: 'Upload completed and processing queued',
    schema: {
      properties: {
        public_id: { type: 'string', example: 'dQw4w9WgXcQ' },
        status: { type: 'string', enum: ['processing', 'ready'] },
      },
    },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found in the channel of the authenticated user',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'There are parts missing, or the video ended in error',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 410,
    description: 'The storage has already discarded the upload',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 422,
    description:
      'The real size differs from the declared one; the file is discarded and the video ends in error',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 503,
    description: 'The processing queue is unavailable; repeat the call later',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  complete(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<CompletedUpload> {
    return this.videoUploadService.complete(publicId, user.sub);
  }
}
