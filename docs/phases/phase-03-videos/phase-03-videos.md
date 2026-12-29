---
kind: phase
name: phase-03-videos
test_specs_aware: true
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-29T18:32:55.367744800-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-29T18:32:37.627827800-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-29T18:31:40.453559600-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-29T17:00:20.023275100-03:00"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Entregar o upload de vídeos de até 10GB direto ao storage, com pré-cadastro automático como rascunho e retomada após falha, o processamento automático em segundo plano (duração, metadados e thumbnail), uma URL única por vídeo e a reprodução via streaming e o download pelo dono.

---

## Step Implementations

### SI-03.1 — Preparar Serviços de Storage, Fila e FFmpeg no Docker

**Description:** Adicionar ao ambiente os serviços que a fase usa (storage compatível com S3 e Redis) e o FFmpeg, antes de qualquer código que dependa deles.

**Technical actions:**

1. Adicionar o serviço `minio` em `nestjs-project/compose.yaml` — imagem `pgsty/silo:RELEASE.2026-12-26T00-00-00Z`, portas 9000 (API) e 9001 (console), volume nomeado, healthcheck e `MINIO_API_STALE_UPLOADS_EXPIRY=24h` explícito; conferir o comando de inicialização na documentação da imagem, cujo executável se chama `silo` (per `phase-03-videos/TD-05`, `phase-03-videos/TD-02`)
2. Adicionar o serviço `redis` — imagem `redis:8-alpine`, com `--maxmemory-policy noeviction` e `--appendonly yes`, volume nomeado e healthcheck (per `phase-03-videos/TD-01`)
3. Fazer `nestjs-api` depender de `minio` e `redis` com `condition: service_healthy`
4. Instalar `ffmpeg` em `nestjs-project/Dockerfile.dev` — a imagem de desenvolvimento é a mesma para a API e o worker, porque os testes rodam em `nestjs-api`; o processo da API nunca executa o FFmpeg (per `phase-03-videos/TD-07`, `phase-03-videos/TD-08`)
5. Atualizar `nestjs-project/CLAUDE.md` (lista de serviços e verificação de prontidão) e `docs/diagrams/software-arch.mermaid` (fila de `TBD` para BullMQ/Redis)

**Tests:** _(empty — Infra)_

**Dependencies:** none

**Acceptance criteria:**

- `docker compose up -d` em uma máquina sem as imagens em cache deixa `db`, `mailpit`, `minio`, `redis` e `nestjs-api` em execução, sem licença nem login em registro
- `GET http://localhost:9000/minio/health/live` a partir do host retorna `200`
- `CONFIG GET maxmemory-policy` no Redis retorna `noeviction`
- `ffmpeg -version` e `ffprobe -version` respondem dentro do container `nestjs-api`
- Reiniciar os containers preserva os objetos gravados no storage

---

### SI-03.2 — Instalar Dependências e Configurar Storage e Fila

**Description:** Instalar as bibliotecas decididas e criar os namespaces de configuração `storage` e `queue`, com validação na inicialização e isolamento para os testes.

**Technical actions:**

1. Instalar `bullmq@^6.x`, `@nestjs/bullmq@^11.x`, `ioredis@^5.x` (per `phase-03-videos/TD-01`), `@aws-sdk/client-s3@^3.x` e `@aws-sdk/s3-request-presigner@^3.x` (per `phase-03-videos/TD-04`) — manter `@nestjs/bullmq` na linha 11, porque a 12 é só ESM
2. Criar `src/config/storage.config.ts` — `registerAs('storage', ...)` com `S3_ENDPOINT` (default `http://minio:9000`), `S3_PUBLIC_ENDPOINT` (default `http://localhost:9000`), `S3_REGION` (default `us-east-1`), `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET_VIDEOS` (default `streamtube-videos`) e `S3_BUCKET_THUMBNAILS` (default `streamtube-thumbnails`) (per `phase-03-videos/TD-03`, `phase-03-videos/TD-06`, `phase-01-configuracao-base/TD-03`)
3. Criar `src/config/queue.config.ts` — `registerAs('queue', ...)` com `REDIS_HOST` (default `redis`), `REDIS_PORT` (default `6379`) e `QUEUE_PREFIX` (default `streamtube`)
4. Incluir as variáveis em `src/config/env.validation.ts` (`S3_ACCESS_KEY_ID` e `S3_SECRET_ACCESS_KEY` obrigatórias), em `.env.example` e no `load` do `AppModule` (per `phase-01-configuracao-base/TD-02`)
5. Ajustar `src/test/global-setup.ts` para que toda execução do Jest use buckets com sufixo `-test`, `QUEUE_PREFIX=streamtube_test` e `S3_PUBLIC_ENDPOINT` igual a `S3_ENDPOINT`, já que os testes rodam dentro do container (per `phase-03-videos/TD-05`, `phase-03-videos/TD-03`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `envValidationSchema` | Integration: novas variáveis obrigatórias, defaults e valores inválidos | `src/config/env.validation.integration-spec.ts` |

**Dependencies:** SI-03.1 — os defaults apontam para os serviços do Compose

**Acceptance criteria:**

- A aplicação inicia com os valores de `.env.example`
- Iniciar sem `S3_ACCESS_KEY_ID` ou `S3_SECRET_ACCESS_KEY` encerra a aplicação com erro de validação que cita a variável
- Iniciar com `S3_ENDPOINT` que não é uma URL encerra a aplicação com erro de validação
- Rodar os testes não cria nem altera objetos nos buckets de desenvolvimento, nem jobs no prefixo de desenvolvimento

---

### SI-03.3 — Criar Entidade Video e Migration

**Description:** Criar a tabela `videos`, base de todos os fluxos da fase, e ligá-la ao canal do usuário.

**Technical actions:**

1. Criar `src/videos/entities/video.entity.ts` conforme `### Data Model` → `Video`, com o enum `video_status` e transformer de `bigint` para `number` em `size_bytes` (per `phase-03-videos/TD-08`, `phase-03-videos/TD-12`, `phase-03-videos/TD-13`)
2. Adicionar a relação `videos` (`@OneToMany`) em `src/channels/entities/channel.entity.ts`
3. Gerar a migration `CreateVideos` pela CLI do TypeORM e revisar colunas, enum, FK e índices
4. Criar `src/videos/videos.module.ts` com `TypeOrmModule.forFeature([Video])` e import de `ChannelsModule`; registrar `VideosModule` no `AppModule`
5. Incluir `Video` nas listas explícitas de entidades dos testes que já usam `Channel`, e a tabela `videos` em `cleanAllTables`, antes de `channels`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `Video` | Integration: unicidade de `public_id`, enum e default de `status`, FK do canal, `size_bytes` como número | `src/videos/entities/video.entity.integration-spec.ts` |
| `VideosModule` | Unit: compilação do módulo | `src/videos/videos.module.spec.ts` |
| Migration `CreateVideos` | Integration: aplicar e reverter | `src/database/migrations.integration-spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- `npm run migration:run` cria `videos` com as colunas, os índices e a FK do Data Model; `npm run migration:revert` remove a tabela e o enum
- Inserir dois vídeos com o mesmo `public_id` falha por violação de unicidade
- Um vídeo inserido sem `status` fica com `draft`; um valor fora do enum é rejeitado
- Um vídeo de 10737418240 bytes é lido do banco com esse mesmo valor, como número

---

### SI-03.4 — Implementar Serviço de Storage

**Description:** Isolar o acesso ao S3 em um único módulo, usado pela API e pelo worker, com as operações de multipart, URLs assinadas e objetos.

**Technical actions:**

1. Criar `src/storage/storage.module.ts` com dois `S3Client`, um para `S3_ENDPOINT` e outro para `S3_PUBLIC_ENDPOINT`, ambos com `forcePathStyle: true` e `requestChecksumCalculation: 'WHEN_REQUIRED'`; o público serve só para assinar (per `phase-03-videos/TD-03`, `phase-03-videos/TD-04`)
2. Criar `src/storage/storage.service.ts` com as operações de upload: iniciar multipart, listar partes (paginado), concluir com as partes listadas e cancelar (per `phase-03-videos/TD-02`)
3. Adicionar as operações de objeto (consultar tamanho, gravar, apagar) e de assinatura: URL de parte, URL de leitura pública com `Content-Disposition` opcional e nome de arquivo codificado, e URL de leitura interna para o worker (per `phase-03-videos/TD-10`, `phase-03-videos/TD-08`)
4. Garantir na inicialização do módulo que os dois buckets existam, sem falhar se já existirem e sem política de acesso público (per `phase-03-videos/TD-06`)
5. Atualizar o guia de testes em `.claude/skills/testing-guide-nestjs-project/` (`references/external-systems.md` e a linha de storage do `SKILL.md`), trocando o sistema de arquivos local pelo container S3 real (per `phase-03-videos/TD-05`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `StorageService` | Integration: multipart completo e retomado, URLs assinadas, `Range`, tamanho, apagar, criação idempotente dos buckets | `src/storage/storage.service.integration-spec.ts` |
| `StorageModule` | Unit: compilação do módulo | `src/storage/storage.module.spec.ts` |

**Dependencies:** SI-03.1 — serviço de storage no ar; SI-03.2 — configuração `storage`

**Acceptance criteria:**

- Enviar uma parte com `PUT` para a URL assinada, sem credenciais, retorna `200`, e a parte aparece na listagem do upload
- `GET` com `Range: bytes=0-99` em uma URL de leitura assinada retorna `206` com 100 bytes e `Content-Range`
- `GET` direto a um objeto, sem assinatura, retorna `403` nos dois buckets
- A URL de download retorna `Content-Disposition: attachment` com o nome do arquivo, inclusive com acentos e aspas
- As URLs entregues ao cliente usam o host de `S3_PUBLIC_ENDPOINT`
- Iniciar a aplicação duas vezes seguidas mantém os dois buckets e seu conteúdo

---

### SI-03.5 — Implementar Fila de Processamento

**Description:** Conectar a aplicação ao Redis pelo BullMQ e criar o produtor do job de processamento, usado na conclusão do upload.

**Technical actions:**

1. Criar `src/queue/queue.module.ts` com `BullModule.forRootAsync` a partir de `queueConfig` (conexão e `prefix`) e o registro da fila `video-processing` (per `phase-03-videos/TD-01`)
2. Criar `src/queue/video-processing.contract.ts` com o nome da fila, o nome do job e o tipo do payload, compartilhados por produtor e consumidor, conforme `### Events/Messages`
3. Criar `src/queue/video-processing.producer.ts` — `VideoProcessingProducer.enqueue(videoId)` com `jobId`, `attempts`, `backoff` e `removeOnComplete` conforme `### Events/Messages` (per `phase-03-videos/TD-14`)
4. Fazer a conexão do produtor falhar rápido quando o Redis está fora, em vez de esperar a reconexão, e converter a falha em `ProcessingQueueUnavailableException` (`PROCESSING_QUEUE_UNAVAILABLE`, 503)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessingProducer` | Integration: job criado com payload e opções, `jobId` repetido não duplica, Redis inacessível gera a exceção | `src/queue/video-processing.producer.integration-spec.ts` |
| `QueueModule` | Unit: compilação do módulo | `src/queue/queue.module.spec.ts` |

**Dependencies:** SI-03.1 — Redis no ar; SI-03.2 — configuração `queue`

**Acceptance criteria:**

- Enfileirar um vídeo cria um job `process-video` na fila `video-processing` com `{ "video_id": "<uuid>" }`, 3 tentativas e espera exponencial de 30 segundos
- Enfileirar o mesmo vídeo duas vezes mantém um único job
- Com o Redis fora do ar, a tentativa falha em poucos segundos com `PROCESSING_QUEUE_UNAVAILABLE`, sem ficar pendente

---

### SI-03.6 — Iniciar Upload com Rascunho Automático

**Description:** Criar o vídeo como rascunho no momento em que o upload começa, já com a URL única e o multipart aberto no storage.

**Route:** POST /videos
**Test Specs:** see `nestjs-project/specs/videos-create.plan.md`
**Authorization:** Authenticated

**Technical actions:**

1. Criar `src/videos/public-id.util.ts` — gera 11 caracteres seguros para URL a partir de 64 bits do `crypto` nativo (per `phase-03-videos/TD-12`)
2. Criar `src/videos/dto/create-video.dto.ts` conforme `#### Validation Rules — upload` (per `phase-02-auth/TD-06`, `phase-03-videos/TD-09`, `phase-03-videos/TD-02`)
3. Adicionar `ChannelsService.findByUserId(userId)` em `src/channels/channels.service.ts`, para localizar o canal do usuário autenticado
4. Criar `src/videos/video-upload.service.ts` — `VideoUploadService.start`: abre o multipart com a chave `{id}/original.{ext}`, grava o vídeo em `draft` com o título derivado do nome do arquivo e gera outro `public_id` em caso de colisão (per `phase-03-videos/TD-06`, `phase-03-videos/TD-13`)
5. Criar `src/videos/videos.controller.ts` com `POST /videos`, resposta conforme `### API Contracts` e decorators do Swagger com `ApiErrorEnvelope` (per `openapi-docs-nestjs/TD-01`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `public-id.util` | Unit: tamanho e alfabeto | `src/videos/public-id.util.spec.ts` |
| `VideoUploadService` | Unit: título, número de partes, nova tentativa em colisão (dependências simuladas) | `src/videos/video-upload.service.spec.ts` |
| `VideoUploadService` | Integration: rascunho no banco e multipart aberto no storage | `src/videos/video-upload.service.integration-spec.ts` |
| `ChannelsService` | Integration: canal localizado pelo usuário | `src/channels/channels.service.integration-spec.ts` |

**Dependencies:** SI-03.3 — entidade `Video`; SI-03.4 — operações de multipart

**Acceptance criteria:**

- `POST /videos` com `{ filename: "Minha viagem.mp4", content_type: "video/mp4", size_bytes: 157286400 }` retorna `201` com `public_id` de 11 caracteres, `title: "Minha viagem"`, `status: "draft"` e `upload: { part_size_bytes: 67108864, part_count: 3 }`
- `POST /videos` com `size_bytes: 10737418240` retorna `201` com `part_count: 160`; com `10737418241` retorna `400` com `error: "VALIDATION_ERROR"`
- `POST /videos` com `content_type: "video/quicktime"` retorna `400` com `error: "VALIDATION_ERROR"`
- `POST /videos` com um campo `title` no corpo retorna `400` com `error: "VALIDATION_ERROR"`
- `POST /videos` sem token retorna `401`, e nenhum vídeo é criado
- Dois uploads com o mesmo nome de arquivo geram vídeos com `public_id` diferentes

---

### SI-03.7 — Consultar Andamento do Upload

**Description:** Informar quais partes já chegaram ao storage, para que o cliente retome o upload após uma falha de conexão.

**Route:** GET /videos/{public_id}/upload
**Test Specs:** see `nestjs-project/specs/videos-upload-progress.plan.md`
**Authorization:** Owner

**Technical actions:**

1. Criar `src/videos/videos.service.ts` — `VideosService.findOwned(publicId, userId)`, que devolve o vídeo do canal do usuário ou lança `VideoNotFoundException` (`VIDEO_NOT_FOUND`, 404), sem distinguir vídeo inexistente de vídeo alheio (per `phase-03-videos/TD-11`)
2. Implementar `VideoUploadService.getProgress` — compara as partes listadas pelo storage com o total esperado; se o upload já foi montado no storage, todas contam como recebidas (per `phase-03-videos/TD-02`, `phase-03-videos/TD-14`)
3. Lançar `UploadNotInProgressException` (`UPLOAD_NOT_IN_PROGRESS`, 409) fora de `draft` e `UploadExpiredException` (`UPLOAD_EXPIRED`, 410) quando não há upload nem objeto no storage
4. Adicionar `GET /videos/:publicId/upload` ao `VideosController`, com resposta conforme `### API Contracts` e decorators do Swagger (per `openapi-docs-nestjs/TD-01`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService` | Integration: vídeo do dono, de outro canal e inexistente | `src/videos/videos.service.integration-spec.ts` |
| `VideoUploadService` | Unit: cálculo das partes faltantes, status inválido, upload expirado | `src/videos/video-upload.service.spec.ts` |
| `VideoUploadService` | Integration: progresso com partes reais no storage | `src/videos/video-upload.service.integration-spec.ts` |

**Dependencies:** SI-03.6 — rascunho e multipart criados

**Acceptance criteria:**

- `GET /videos/{public_id}/upload` depois de enviar as partes 1 e 3 de 3 retorna `200` com `uploaded_parts: [1, 3]` e `missing_parts: [2]`
- `GET /videos/{public_id}/upload` logo após o início retorna `uploaded_parts: []` e todas as partes em `missing_parts`
- `GET /videos/{public_id}/upload` de um vídeo de outro canal retorna `404` com `error: "VIDEO_NOT_FOUND"`, igual à resposta de um `public_id` inexistente
- `GET /videos/{public_id}/upload` de um vídeo em `processing`, `ready` ou `error` retorna `409` com `error: "UPLOAD_NOT_IN_PROGRESS"`
- `GET /videos/{public_id}/upload` de um upload que o storage já descartou retorna `410` com `error: "UPLOAD_EXPIRED"`

---

### SI-03.8 — Assinar URLs das Partes do Upload

**Description:** Entregar URLs temporárias para o cliente enviar as partes direto ao storage, sem que os bytes passem pela API.

**Route:** POST /videos/{public_id}/upload/parts
**Test Specs:** see `nestjs-project/specs/videos-upload-parts.plan.md`
**Authorization:** Owner

**Technical actions:**

1. Criar `src/videos/dto/sign-upload-parts.dto.ts` com `part_numbers` conforme `#### Validation Rules — upload` (per `phase-02-auth/TD-06`)
2. Implementar `VideoUploadService.signParts` — confirma que o upload ainda existe no storage e assina uma URL por parte, com validade de 1 hora e o endereço público (per `phase-03-videos/TD-02`, `phase-03-videos/TD-03`)
3. Lançar `InvalidPartNumberException` (`INVALID_PART_NUMBER`, 400) quando algum número passa de `part_count`
4. Adicionar `POST /videos/:publicId/upload/parts` ao `VideosController`, com `200`, resposta conforme `### API Contracts` e decorators do Swagger (per `openapi-docs-nestjs/TD-01`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoUploadService` | Unit: limite de `part_count`, status inválido, validade informada | `src/videos/video-upload.service.spec.ts` |
| `VideoUploadService` | Integration: envio de uma parte pela URL assinada | `src/videos/video-upload.service.integration-spec.ts` |

**Dependencies:** SI-03.7 — `VideosService.findOwned` e exceções de upload

**Acceptance criteria:**

- `POST /videos/{public_id}/upload/parts` com `{ part_numbers: [1, 2] }` retorna `200` com duas URLs e `expires_at` 1 hora à frente
- Um `PUT` com os bytes da parte em uma dessas URLs, sem `Authorization`, retorna `200`, e a parte passa a constar em `uploaded_parts`
- Pedir de novo a URL de uma parte que falhou retorna uma URL utilizável, sem perder as partes já enviadas
- `POST /videos/{public_id}/upload/parts` com um número maior que `part_count` retorna `400` com `error: "INVALID_PART_NUMBER"`
- `POST /videos/{public_id}/upload/parts` com lista vazia ou números repetidos retorna `400` com `error: "VALIDATION_ERROR"`

---

### SI-03.9 — Concluir Upload e Enfileirar Processamento

**Description:** Montar o arquivo no storage, conferir o tamanho real e disparar o processamento, de forma que a chamada possa ser repetida sem efeito duplicado.

**Route:** POST /videos/{public_id}/upload/complete
**Test Specs:** see `nestjs-project/specs/videos-upload-complete.plan.md`
**Authorization:** Owner

**Technical actions:**

1. Criar `src/videos/video-status.service.ts` — `VideoStatusService` com as transições da tabela **Transições de status** do Data Model, cada uma como `UPDATE` condicionado ao status atual (per `phase-03-videos/TD-13`)
2. Implementar em `VideoUploadService.complete` a montagem do arquivo a partir das partes listadas pelo storage; com partes faltando, lançar `UploadIncompleteException` (`UPLOAD_INCOMPLETE`, 409); se o objeto já foi montado em uma chamada anterior, seguir adiante (per `phase-03-videos/TD-02`, `phase-03-videos/TD-14`)
3. Comparar o tamanho real com `size_bytes`; em qualquer diferença, inclusive partes abaixo do mínimo aceito pelo S3, apagar o objeto ou cancelar o multipart, levar o vídeo a `error` com `UPLOAD_SIZE_MISMATCH` e lançar `UploadSizeMismatchException` (422) (per `phase-03-videos/TD-02`)
4. Enfileirar com `VideoProcessingProducer` e só depois passar o vídeo a `processing`; se a fila falhar, o vídeo permanece em `draft` e a exceção se propaga (per `phase-03-videos/TD-14`)
5. Adicionar `POST /videos/:publicId/upload/complete` ao `VideosController`, com `202`, resposta conforme `### API Contracts` e decorators do Swagger (per `openapi-docs-nestjs/TD-01`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoStatusService` | Integration: transições permitidas e recusadas | `src/videos/video-status.service.integration-spec.ts` |
| `VideoUploadService` | Unit: ordem entre fila e status, falha da fila, repetição por status | `src/videos/video-upload.service.spec.ts` |
| `VideoUploadService` | Integration: conclusão, partes faltando, tamanho divergente, repetição após falha da fila | `src/videos/video-upload.service.integration-spec.ts` |

**Dependencies:** SI-03.5 — produtor da fila; SI-03.8 — partes enviadas

**Acceptance criteria:**

- `POST /videos/{public_id}/upload/complete` com todas as partes enviadas retorna `202` com `status: "processing"`, e um job é criado para o vídeo
- `POST /videos/{public_id}/upload/complete` com uma parte faltando retorna `409` com `error: "UPLOAD_INCOMPLETE"`; depois de enviar a parte, a mesma chamada retorna `202`
- Com o tamanho real diferente do declarado, retorna `422` com `error: "UPLOAD_SIZE_MISMATCH"`, o vídeo fica em `error` com `error_reason: "UPLOAD_SIZE_MISMATCH"` e o arquivo deixa de existir no storage
- Com a fila fora do ar, retorna `503` com `error: "PROCESSING_QUEUE_UNAVAILABLE"` e o vídeo continua em `draft`; ao repetir a chamada com a fila de volta, retorna `202` sem novo envio de partes
- Repetir a chamada em um vídeo já em `processing` retorna `202` e não cria outro job
- `POST /videos/{public_id}/upload/complete` de um vídeo em `error` retorna `409` com `error: "UPLOAD_NOT_IN_PROGRESS"`

---

### SI-03.10 — Extrair Metadados e Thumbnail com FFmpeg

**Description:** Encapsular o `ffprobe` e o `ffmpeg` em um serviço que lê o vídeo pela URL do storage, valida o formato e gera a thumbnail, sem copiar o arquivo.

**Technical actions:**

1. Criar `src/media/media-command.runner.ts` — executa `ffprobe` e `ffmpeg` como processos filhos com argumentos em lista, protocolos restritos a HTTP(S)/TCP/TLS, limite de tempo por comando e encerramento do processo ao estourar o limite (per `phase-03-videos/TD-08`)
2. Criar `src/media/media.service.ts` — `probe(url)` devolve duração, largura, altura, codecs, container e tamanho a partir da saída JSON do `ffprobe`; arquivo não reconhecido, sem faixa de vídeo ou sem duração gera a falha permanente `INVALID_VIDEO_FILE` (per `phase-03-videos/TD-08`)
3. Criar `src/media/media-format.policy.ts` com a tabela **Codecs aceitos**; container ou codec fora dela, MOV com extensão MP4 ou container diferente do `content_type` geram a falha permanente `UNSUPPORTED_FORMAT` (per `phase-03-videos/TD-09`)
4. Implementar `MediaService.captureThumbnail(url, duration)` — um quadro JPEG em 10% da duração, com busca antes da leitura e saída em memória (per `phase-03-videos/TD-08`)
5. Criar `src/media/media.module.ts`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `media-format.policy` | Unit: cada combinação aceita e recusada | `src/media/media-format.policy.spec.ts` |
| `MediaService` | Integration: vídeos curtos gerados pelo próprio FFmpeg durante o teste, lidos do storage por URL assinada | `src/media/media.service.integration-spec.ts` |
| `MediaCommandRunner` | Integration: limite de tempo e código de saída | `src/media/media-command.runner.integration-spec.ts` |
| `MediaModule` | Unit: compilação do módulo | `src/media/media.module.spec.ts` |

**Dependencies:** SI-03.1 — FFmpeg na imagem; SI-03.4 — URL de leitura interna

**Acceptance criteria:**

- Um MP4 H.264/AAC de 10 segundos em 1280x720 resulta em duração próxima de 10, `width: 1280`, `height: 720`, `video_codec: "h264"`, `audio_codec: "aac"` e `container: "mp4"`
- Um WebM VP9/Opus é aceito, e um MP4 H.264 sem áudio é aceito com `audio_codec` nulo
- Um MP4 com HEVC resulta em `UNSUPPORTED_FORMAT`; um arquivo de texto com nome `.mp4` resulta em `INVALID_VIDEO_FILE`
- A thumbnail é um JPEG válido com o quadro de 10% da duração
- Extrair metadados e thumbnail não grava o vídeo no disco do container

---

### SI-03.11 — Processar Vídeo em Segundo Plano

**Description:** Consumir o job da fila, gravar metadados e thumbnail e levar o vídeo a `ready` ou `error`, com novas tentativas só para falhas temporárias.

**Technical actions:**

1. Criar `src/video-processing/video-processing.service.ts` — orquestra o processamento: ignora vídeo inexistente ou já finalizado, passa a `processing` o que ainda estiver em `draft`, extrai metadados, grava a thumbnail em `{id}/default.jpg` e conclui em `ready` (per `phase-03-videos/TD-14`, `phase-03-videos/TD-08`, `phase-03-videos/TD-06`)
2. Criar `src/video-processing/video.processor.ts` — `VideoProcessor` da fila `video-processing`, com concorrência 1, que delega ao serviço (per `phase-03-videos/TD-01`, `phase-03-videos/TD-07`)
3. Tratar falhas no processor: a permanente grava `error` com o motivo e lança `UnrecoverableError`; a temporária é relançada para nova tentativa e, na última, grava `error` com `PROCESSING_FAILED` antes de relançar (per `phase-03-videos/TD-14`)
4. Tratar o evento `failed` do worker como rede de segurança: grava `PROCESSING_FAILED` quando a fila encerra o job sem executar o processor de novo, como em mortes repetidas do worker
5. Criar `src/video-processing/video-processing.module.ts`, importado só pelo worker, nunca pelo `AppModule` (per `phase-03-videos/TD-07`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessingService` | Unit: vídeo ausente ou finalizado, classificação das falhas | `src/video-processing/video-processing.service.spec.ts` |
| `VideoProcessingService` | Integration: banco, storage e FFmpeg reais | `src/video-processing/video-processing.service.integration-spec.ts` |
| `VideoProcessor` | Unit: última tentativa, falha permanente, evento `failed` | `src/video-processing/video.processor.spec.ts` |
| `VideoProcessor` | Integration: job consumido da fila real | `src/video-processing/video.processor.integration-spec.ts` |

**Dependencies:** SI-03.5 — contrato da fila; SI-03.9 — transições de status; SI-03.10 — extração de mídia

**Acceptance criteria:**

- Um job de um vídeo válido leva o vídeo a `ready`, com os metadados preenchidos e a thumbnail gravada no bucket de thumbnails
- Um job que começa com o vídeo ainda em `draft` é processado normalmente e termina em `ready`
- Um arquivo inválido leva o vídeo a `error` com o motivo na primeira tentativa, sem novas tentativas
- Com o storage fora do ar durante uma tentativa, o vídeo continua em `processing` e chega a `ready` quando o storage volta antes da última tentativa
- Depois de 3 falhas temporárias, o vídeo fica em `error` com `error_reason: "PROCESSING_FAILED"`, e o arquivo original continua no storage
- Entregar o mesmo job de novo para um vídeo em `ready` não altera seus dados

---

### SI-03.12 — Executar Worker em Container Próprio

**Description:** Rodar o consumidor da fila em um processo e um container separados da API, com o mesmo código.

**Technical actions:**

1. Criar `src/worker.module.ts` — configuração, banco, storage, fila, mídia e `VideoProcessingModule`, com as entidades relacionadas a `Video` registradas e sem servidor HTTP (per `phase-03-videos/TD-07`)
2. Criar `src/worker.ts` — `NestFactory.createApplicationContext(WorkerModule)` com `enableShutdownHooks()`, para o worker terminar o job em andamento ao ser encerrado (per `phase-03-videos/TD-07`)
3. Adicionar os scripts `start:worker:dev` (via `ts-node`, como os demais scripts avulsos, para não disputar o `dist/` com o `start:dev` da API) e `start:worker:prod` (`node dist/worker`)
4. Adicionar o serviço `video-worker` em `nestjs-project/compose.yaml` — mesma imagem e volume da API, comando `npm run start:worker:dev`, reinício em caso de falha, dependente de `db`, `redis` e `minio` saudáveis
5. Documentar o worker em `nestjs-project/CLAUDE.md`: como iniciar, ver logs e reiniciar após mudança de código

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `WorkerModule` | Integration: contexto sobe com banco, Redis e storage reais e registra o consumidor | `src/worker.module.integration-spec.ts` |

**Dependencies:** SI-03.11 — consumidor da fila

**Acceptance criteria:**

- `docker compose up -d` inicia o `video-worker`, e seus logs mostram a conexão com a fila `video-processing`
- Um job enfileirado pela API é processado no container `video-worker`, com o container `nestjs-api` sem consumidor
- Parar o `video-worker` não afeta as respostas da API; os jobs enfileirados nesse intervalo são processados quando ele volta
- Encerrar o worker no meio de um job não perde o vídeo: ele termina em `ready` depois que o worker reinicia

---

### SI-03.13 — Consultar Vídeo pela URL Única

**Description:** Expor os dados do vídeo na sua URL única, para o dono acompanhar o status, ver os metadados e a thumbnail.

**Route:** GET /videos/{public_id}
**Test Specs:** see `nestjs-project/specs/videos-details.plan.md`
**Authorization:** Owner

**Technical actions:**

1. Criar `src/videos/dto/video-response.dto.ts` conforme `### API Contracts` → `GET /videos/{public_id}`, sem expor `id`, `upload_id` nem as chaves do storage (per `phase-03-videos/TD-11`)
2. Implementar `VideosService.getDetails` — reaproveita `findOwned` e assina a URL da thumbnail por 6 horas, ou devolve `null` enquanto não houver thumbnail (per `phase-03-videos/TD-11`, `phase-03-videos/TD-06`)
3. Adicionar `GET /videos/:publicId` ao `VideosController`, com decorators do Swagger (per `openapi-docs-nestjs/TD-01`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService` | Unit: thumbnail presente e ausente, campos internos omitidos | `src/videos/videos.service.spec.ts` |
| `VideosService` | Integration: dados de um vídeo em cada status | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.7 — `VideosService.findOwned`; SI-03.4 — assinatura de URLs

**Acceptance criteria:**

- `GET /videos/{public_id}` de um vídeo em `ready` retorna `200` com duração, dimensões, codecs, `container` e uma `thumbnail_url` que abre um JPEG
- `GET /videos/{public_id}` de um vídeo em `draft` ou `processing` retorna `200` com metadados e `thumbnail_url` nulos
- `GET /videos/{public_id}` de um vídeo em `error` retorna `200` com `error_reason` preenchido
- `GET /videos/{public_id}` com o token de outro usuário retorna `404` com `error: "VIDEO_NOT_FOUND"`; sem token, retorna `401`
- A resposta não contém o `id` interno, o `upload_id` nem as chaves do storage

---

### SI-03.14 — Reproduzir Vídeo via Streaming

**Description:** Entregar ao dono uma URL temporária de reprodução, servida pelo storage com suporte a `Range`.

**Route:** GET /videos/{public_id}/stream
**Test Specs:** see `nestjs-project/specs/videos-stream.plan.md`
**Authorization:** Owner

**Technical actions:**

1. Criar `src/videos/dto/video-url-response.dto.ts` com `url` e `expires_at`, usado também no download
2. Implementar `VideosService.getStreamUrl` — exige `ready`, ou lança `VideoNotReadyException` (`VIDEO_NOT_READY`, 409), e assina a leitura do original por 6 horas com o endereço público (per `phase-03-videos/TD-10`, `phase-03-videos/TD-03`)
3. Adicionar `GET /videos/:publicId/stream` ao `VideosController`, com decorators do Swagger (per `openapi-docs-nestjs/TD-01`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService` | Unit: recusa fora de `ready`, validade informada | `src/videos/videos.service.spec.ts` |
| `VideosService` | Integration: leitura parcial pela URL assinada | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.13 — controller e serviço de consulta

**Acceptance criteria:**

- `GET /videos/{public_id}/stream` de um vídeo em `ready` retorna `200` com `url` e `expires_at` 6 horas à frente
- Pedir a `url` com `Range: bytes=0-1023` retorna `206` com 1024 bytes e `Content-Range` com o tamanho total do vídeo
- Pedir um trecho do meio do arquivo retorna `206` sem baixar o início
- A `url` responde com o `Content-Type` do vídeo, `video/mp4` ou `video/webm`
- `GET /videos/{public_id}/stream` de um vídeo fora de `ready` retorna `409` com `error: "VIDEO_NOT_READY"`

---

### SI-03.15 — Baixar Vídeo

**Description:** Entregar ao dono uma URL temporária que baixa o arquivo original com o nome que ele tinha no envio.

**Route:** GET /videos/{public_id}/download
**Test Specs:** see `nestjs-project/specs/videos-download.plan.md`
**Authorization:** Owner

**Technical actions:**

1. Implementar `VideosService.getDownloadUrl` — mesma exigência de `ready`, com URL de 6 horas e `Content-Disposition: attachment` com `original_filename` (per `phase-03-videos/TD-10`)
2. Adicionar `GET /videos/:publicId/download` ao `VideosController`, com decorators do Swagger (per `openapi-docs-nestjs/TD-01`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService` | Unit: recusa fora de `ready`, nome do arquivo repassado | `src/videos/videos.service.spec.ts` |
| `VideosService` | Integration: conteúdo baixado igual ao enviado | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.14 — DTO da URL e exceção `VIDEO_NOT_READY`

**Acceptance criteria:**

- `GET /videos/{public_id}/download` de um vídeo em `ready` retorna `200` com `url` e `expires_at`
- Abrir a `url` baixa um arquivo idêntico ao enviado, com `Content-Disposition: attachment` e o nome original
- `GET /videos/{public_id}/download` de um vídeo fora de `ready` retorna `409` com `error: "VIDEO_NOT_READY"`
- `GET /videos/{public_id}/download` com o token de outro usuário retorna `404` com `error: "VIDEO_NOT_FOUND"`

---

### SI-03.16 — Verificar Fluxo Completo e Publicar Contrato

**Description:** Provar que as peças funcionam juntas, do upload à reprodução, e atualizar a documentação da API que outras partes do projeto consomem.

**Technical actions:**

1. Criar um teste do fluxo completo com a API e o worker no mesmo processo de teste: iniciar, enviar partes, concluir, aguardar `ready`, reproduzir com `Range` e baixar
2. Incluir no mesmo teste a retomada: interromper após parte do envio, consultar o andamento, enviar só o que falta e concluir
3. Verificar com um arquivo de vários gigabytes, fora da suíte automática, o que a research deixou sem medir: memória da API durante o upload e volume lido pelo FFmpeg via HTTP; registrar o resultado em `docs/phases/phase-03-videos/` (per `phase-03-videos/TD-02`, `phase-03-videos/TD-08`)
4. Rodar `npm run openapi:export` e versionar `nestjs-project/openapi.json` com os endpoints de vídeo (per `openapi-docs-nestjs/TD-02`)
5. Adicionar exemplos dos endpoints em `nestjs-project/api.http` e o roteiro de upload em `nestjs-project/README.md`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Fluxo de vídeo | E2E: upload, processamento, streaming, download e retomada | `test/video-pipeline.e2e-spec.ts` |
| `openapi.json` | Integration: endpoints de vídeo presentes no documento exportado | `src/openapi-export.integration-spec.ts` |

**Dependencies:** SI-03.12 — worker; SI-03.15 — último endpoint

**Acceptance criteria:**

- Um vídeo enviado em partes chega a `ready` e é reproduzido e baixado sem intervenção manual
- Um upload interrompido no meio e retomado termina em `ready` enviando só as partes que faltavam
- Durante o upload de um arquivo de vários gigabytes, as outras rotas da API continuam respondendo e a memória do container `nestjs-api` não cresce com o tamanho do arquivo
- `nestjs-project/openapi.json` descreve os 7 endpoints de vídeo com respostas de sucesso e de erro

---

## Technical Specifications

### Data Model

#### Video

Tabela `videos`, no módulo `VideosModule`.

| Field | Type | Constraints | Notes |
|-------|------|-------------|-------|
| id | uuid | PK, generated | Interno: usado nas chaves do storage e como `jobId`; nunca exposto pela API (per `phase-03-videos/TD-06`, `phase-03-videos/TD-14`) |
| public_id | varchar(11) | unique, not null | Identificador da URL única: 64 bits aleatórios em 11 caracteres seguros para URL; criado com o rascunho e imutável (per `phase-03-videos/TD-12`) |
| channel_id | uuid | FK → channels.id, not null | Dono do vídeo |
| title | varchar(255) | not null | Nome do arquivo original sem a extensão; não vem do cliente (per `phase-03-videos/TD-13`) |
| status | enum `video_status` | not null, default `'draft'` | Valores: `'draft'`, `'processing'`, `'ready'`, `'error'` (per `phase-03-videos/TD-13`) |
| error_reason | varchar(50) | nullable | Preenchido só com `status = 'error'`; valores em **Motivos de erro do vídeo**, no Error Catalog |
| original_filename | varchar(255) | not null | Nome enviado pelo cliente; usado no download, nunca na chave do storage |
| content_type | varchar(50) | not null | `video/mp4` ou `video/webm` |
| size_bytes | bigint | not null | Tamanho declarado no início; igual ao real após a conclusão. O driver `pg` devolve `bigint` como string: usar transformer para `number` |
| upload_id | varchar | nullable | `UploadId` do multipart; volta a `null` quando o vídeo sai de `draft` |
| storage_key | varchar(255) | not null | `{id}/original.mp4` ou `{id}/original.webm`, no bucket de vídeos |
| thumbnail_key | varchar(255) | nullable | `{id}/default.jpg`, no bucket de thumbnails; preenchido no fim do processamento |
| duration_seconds | double precision | nullable | Extraído no processamento (per `phase-03-videos/TD-08`) |
| width | integer | nullable | Idem |
| height | integer | nullable | Idem |
| video_codec | varchar(50) | nullable | Idem |
| audio_codec | varchar(50) | nullable | Idem; permanece `null` em vídeo sem áudio (per `phase-03-videos/TD-09`) |
| container | varchar(50) | nullable | `mp4` ou `webm`, confirmado pelo `ffprobe` |
| created_at | timestamp | not null, auto-generated | `@CreateDateColumn` |
| updated_at | timestamp | not null, auto-generated | `@UpdateDateColumn` |

**Relations:** `Video` → `Channel` (many-to-one, lado dono via `channel_id`); `Channel` → `Video` (one-to-many, `videos`)
**Indexes:** `(public_id)` — unique; `(channel_id)` — FK

**Transições de status** (per `phase-03-videos/TD-13`, `phase-03-videos/TD-14`) — cada uma é um `UPDATE` condicionado ao status atual; se nenhuma linha for afetada, a transição não se aplica:

| De | Para | Quando |
|----|------|--------|
| `draft` | `processing` | A fila aceitou o job (API) ou o worker começou o job (worker), o que ocorrer primeiro |
| `draft` | `error` | O tamanho real difere do declarado na conclusão do upload |
| `draft` ou `processing` | `error` | Falha permanente ou tentativas esgotadas |
| `processing` | `ready` | Metadados e thumbnail gravados |

**Buckets** (per `phase-03-videos/TD-06`) — ambos privados:

| Bucket | Variável | Conteúdo |
|--------|----------|----------|
| `streamtube-videos` | `S3_BUCKET_VIDEOS` | Arquivos originais |
| `streamtube-thumbnails` | `S3_BUCKET_THUMBNAILS` | Thumbnails JPEG |

### API Contracts

Todos os endpoints exigem `Authorization: Bearer <access_token>`. O `{public_id}` das rotas é o identificador da URL única. Erros seguem o formato herdado `{ statusCode, error, message }` (per `phase-02-auth/TD-07`), e cada endpoint é documentado com decorators explícitos do `@nestjs/swagger` (per `openapi-docs-nestjs/TD-01`). `401` por token ausente ou inválido vale para todos e não é repetido abaixo.

#### POST /videos (SI-03.6)

Cria o rascunho e inicia o upload multipart.

**Request headers:**
- Content-Type: application/json

**Request body:**
- filename: string, required — 1 a 255 caracteres
- content_type: string, required — `video/mp4` ou `video/webm`
- size_bytes: integer, required — de 1 a 10737418240 (10 GiB)

**Response 201:**
- public_id: string
- title: string
- status: `"draft"`
- upload: object
  - part_size_bytes: integer — 67108864 (64 MiB)
  - part_count: integer — `ceil(size_bytes / part_size_bytes)`

**Error responses:**
- 400 VALIDATION_ERROR: quando um campo é inválido, o formato não é aceito ou o tamanho passa de 10 GiB

---

#### GET /videos/{public_id}/upload (SI-03.7)

Informa o andamento do upload, para retomada.

**Response 200:**
- part_size_bytes: integer
- part_count: integer
- uploaded_parts: integer[] — números das partes já recebidas pelo storage
- missing_parts: integer[] — números das partes que faltam; vazio quando só falta concluir

**Error responses:**
- 404 VIDEO_NOT_FOUND: quando o vídeo não existe ou pertence a outro canal
- 409 UPLOAD_NOT_IN_PROGRESS: quando o vídeo não está em `draft`
- 410 UPLOAD_EXPIRED: quando o storage já descartou o upload

---

#### POST /videos/{public_id}/upload/parts (SI-03.8)

Assina URLs para enviar partes direto ao storage. Pode ser chamado de novo para renovar URLs vencidas.

**Request headers:**
- Content-Type: application/json

**Request body:**
- part_numbers: integer[], required — de 1 a 160 itens, sem repetição, cada um a partir de 1

**Response 200:**
- parts: array de `{ part_number: integer, url: string }`
- expires_at: string (ISO 8601) — 1 hora após a emissão

**Error responses:**
- 400 VALIDATION_ERROR: quando `part_numbers` é inválido
- 400 INVALID_PART_NUMBER: quando algum número passa de `part_count`
- 404 VIDEO_NOT_FOUND: quando o vídeo não existe ou pertence a outro canal
- 409 UPLOAD_NOT_IN_PROGRESS: quando o vídeo não está em `draft`
- 410 UPLOAD_EXPIRED: quando o storage já descartou o upload

**Envio da parte pelo cliente:** `PUT {url}` com os bytes da parte, direto ao storage, sem cabeçalho `Authorization`. Toda parte tem `part_size_bytes`, exceto a última.

---

#### POST /videos/{public_id}/upload/complete (SI-03.9)

Conclui o upload e enfileira o processamento. Pode ser repetido com segurança.

**Request body:** nenhum — a lista de partes vem do storage.

**Response 202:**
- public_id: string
- status: `"processing"`, ou `"ready"` se o processamento já terminou

**Error responses:**
- 404 VIDEO_NOT_FOUND: quando o vídeo não existe ou pertence a outro canal
- 409 UPLOAD_INCOMPLETE: quando ainda faltam partes; o vídeo segue em `draft`
- 409 UPLOAD_NOT_IN_PROGRESS: quando o vídeo está em `error`
- 410 UPLOAD_EXPIRED: quando o storage já descartou o upload
- 422 UPLOAD_SIZE_MISMATCH: quando o tamanho real difere do declarado; o objeto é apagado e o vídeo vai para `error`
- 503 PROCESSING_QUEUE_UNAVAILABLE: quando a fila não aceita o job; o vídeo segue em `draft` e a chamada pode ser repetida

---

#### GET /videos/{public_id} (SI-03.13)

URL única do vídeo.

**Response 200:**
- public_id: string
- title: string
- status: `"draft"` | `"processing"` | `"ready"` | `"error"`
- error_reason: string | null
- original_filename: string
- content_type: string
- size_bytes: integer
- duration_seconds: number | null
- width: integer | null
- height: integer | null
- video_codec: string | null
- audio_codec: string | null
- container: string | null
- thumbnail_url: string | null — URL assinada, válida por 6 horas; `null` enquanto não houver thumbnail
- created_at: string (ISO 8601)

**Error responses:**
- 404 VIDEO_NOT_FOUND: quando o vídeo não existe ou pertence a outro canal

---

#### GET /videos/{public_id}/stream (SI-03.14)

Devolve a URL de reprodução.

**Response 200:**
- url: string — URL assinada do original; o storage responde a `Range` com `206 Partial Content`
- expires_at: string (ISO 8601) — 6 horas após a emissão

**Error responses:**
- 404 VIDEO_NOT_FOUND: quando o vídeo não existe ou pertence a outro canal
- 409 VIDEO_NOT_READY: quando o vídeo não está em `ready`

---

#### GET /videos/{public_id}/download (SI-03.15)

Devolve a URL de download.

**Response 200:**
- url: string — URL assinada do original, com `Content-Disposition: attachment` e o nome original do arquivo
- expires_at: string (ISO 8601) — 6 horas após a emissão

**Error responses:**
- 404 VIDEO_NOT_FOUND: quando o vídeo não existe ou pertence a outro canal
- 409 VIDEO_NOT_READY: quando o vídeo não está em `ready`

---

#### Validation Rules — upload

- `filename`: obrigatório, string, 1 a 255 caracteres
- `content_type`: obrigatório, `video/mp4` ou `video/webm`
- `size_bytes`: obrigatório, inteiro, mínimo 1, máximo 10737418240
- `part_numbers`: obrigatório, array de inteiros únicos, 1 a 160 itens, mínimo 1 por item
- Propriedades desconhecidas são rejeitadas pelo `ValidationPipe` global

### Authorization Matrix

Nenhum endpoint desta fase usa `@Public()` (per `phase-03-videos/TD-11`). "Dono" é o usuário do canal ao qual o vídeo pertence.

| Endpoint | Anonymous | Authenticated (não dono) | Owner |
|----------|-----------|--------------------------|-------|
| POST /videos | ✗ (401) | ✓ — cria no próprio canal | ✓ |
| GET /videos/{public_id}/upload | ✗ (401) | ✗ (404) | ✓ |
| POST /videos/{public_id}/upload/parts | ✗ (401) | ✗ (404) | ✓ |
| POST /videos/{public_id}/upload/complete | ✗ (401) | ✗ (404) | ✓ |
| GET /videos/{public_id} | ✗ (401) | ✗ (404) | ✓ |
| GET /videos/{public_id}/stream | ✗ (401) | ✗ (404) | ✓ |
| GET /videos/{public_id}/download | ✗ (401) | ✗ (404) | ✓ |

O não dono recebe `404 VIDEO_NOT_FOUND`, igual a um vídeo inexistente, para não revelar que o vídeo existe.

As URLs assinadas não passam por esta matriz: quem tiver a URL consegue usá-la até ela expirar (per `phase-03-videos/TD-10`).

### Error Catalog

Formato herdado de `phase-02-auth/TD-07`: `{ statusCode, error, message }`, com o código no campo `error`.

| errorCode | HTTP | Trigger |
|-----------|------|---------|
| VIDEO_NOT_FOUND | 404 | `public_id` inexistente ou vídeo de outro canal |
| INVALID_PART_NUMBER | 400 | Número de parte maior que `part_count` |
| UPLOAD_NOT_IN_PROGRESS | 409 | Operação de upload em vídeo fora de `draft` |
| UPLOAD_INCOMPLETE | 409 | Conclusão pedida com partes faltando |
| UPLOAD_EXPIRED | 410 | O storage não tem mais o upload nem o objeto montado |
| UPLOAD_SIZE_MISMATCH | 422 | Tamanho real diferente do declarado |
| VIDEO_NOT_READY | 409 | Streaming ou download de vídeo fora de `ready` |
| PROCESSING_QUEUE_UNAVAILABLE | 503 | A fila não aceitou o job de processamento |

Exceção: `POST /videos/{public_id}/upload/complete` em vídeo `processing` ou `ready` não é erro e devolve `202` com o status atual.

**Motivos de erro do vídeo** — valores de `error_reason`, visíveis ao dono em `GET /videos/{public_id}`:

| error_reason | Tipo | Quando |
|--------------|------|--------|
| UPLOAD_SIZE_MISMATCH | Permanente | Tamanho real diferente do declarado (per `phase-03-videos/TD-02`) |
| INVALID_VIDEO_FILE | Permanente | O `ffprobe` não reconhece o arquivo, ou não há faixa de vídeo ou duração |
| UNSUPPORTED_FORMAT | Permanente | Container ou codec fora da lista aceita, ou container diferente do `content_type` declarado (per `phase-03-videos/TD-09`) |
| PROCESSING_FAILED | Temporária esgotada | As 3 tentativas falharam (per `phase-03-videos/TD-14`) |

**Codecs aceitos** (per `phase-03-videos/TD-09`):

| Container | Vídeo | Áudio |
|-----------|-------|-------|
| MP4 | H.264 | AAC, ou sem áudio |
| WebM | VP8, VP9, AV1 | Opus, Vorbis, ou sem áudio |

### Events/Messages

#### video-processing / process-video

Fila BullMQ `video-processing`, job `process-video` (per `phase-03-videos/TD-01`).

**Payload:**

```json
{ "video_id": "uuid" }
```

**Producer:** `VideoProcessingProducer`, na API (per `phase-03-videos/TD-14`)
**Consumer:** `VideoProcessor`, só no container `video-worker`, um job por vez (per `phase-03-videos/TD-07`)
**Trigger:** upload concluído com o tamanho conferido, antes de o vídeo sair de `draft`
**Delivery semantics:** at-least-once — o mesmo job pode ser entregue mais de uma vez, e o consumidor precisa ser idempotente (per `phase-03-videos/TD-14`)

**Opções do job:**

| Opção | Valor | Origem |
|-------|-------|--------|
| `jobId` | `id` interno do vídeo | `phase-03-videos/TD-14` — repetir a conclusão não duplica o job |
| `attempts` | 3 | `phase-03-videos/TD-14` |
| `backoff` | exponencial, a partir de 30 s | `phase-03-videos/TD-14` |
| `removeOnComplete` | `true` | Evita acúmulo no Redis; jobs com falha ficam guardados para diagnóstico |

**Comportamento do consumidor:**

| Situação | Resultado |
|----------|-----------|
| Vídeo em `draft` ou `processing` | Processa; se estava em `draft`, passa a `processing` |
| Vídeo em `ready` ou `error`, ou inexistente | Encerra o job sem alterar nada |
| Falha permanente | `error` com o motivo; sem novas tentativas |
| Falha temporária, com tentativas restantes | Continua em `processing`; a fila tenta de novo |
| Falha temporária na última tentativa | `error` com `PROCESSING_FAILED` |
| Job encerrado pela fila após o worker morrer repetidas vezes | `error` com `PROCESSING_FAILED`, gravado pelo evento `failed` |

O prefixo das chaves no Redis é configurável (`QUEUE_PREFIX`), para que os testes não compartilhem jobs com o worker de desenvolvimento.

---

## Dependency Map

```
SI-03.1 (root)
├── SI-03.2 — depends on SI-03.1 (defaults apontam para os serviços do Compose)
│   ├── SI-03.4 — depends on SI-03.1 + SI-03.2 (storage no ar e configurado)
│   └── SI-03.5 — depends on SI-03.1 + SI-03.2 (Redis no ar e configurado)
└── SI-03.10 — depends on SI-03.1 + SI-03.4 (FFmpeg na imagem e URL interna)

SI-03.3 (root, independent)

SI-03.3 + SI-03.4
└── SI-03.6 — início do upload
    └── SI-03.7 — andamento e retomada
        ├── SI-03.8 — URLs das partes
        │   └── SI-03.9 — depends on SI-03.5 + SI-03.8 (fila e partes enviadas)
        └── SI-03.13 — depends on SI-03.4 + SI-03.7 (consulta pela URL única)
            └── SI-03.14 — streaming
                └── SI-03.15 — download

SI-03.5 + SI-03.9 + SI-03.10
└── SI-03.11 — processamento
    └── SI-03.12 — worker em container próprio

SI-03.12 + SI-03.15
└── SI-03.16 — verificação do fluxo completo
```

Ordem linear sugerida: SI-03.1 → SI-03.2 → SI-03.3 → SI-03.4 → SI-03.5 → SI-03.6 → SI-03.7 → SI-03.8 → SI-03.9 → SI-03.10 → SI-03.11 → SI-03.12 → SI-03.13 → SI-03.14 → SI-03.15 → SI-03.16

---

## Deliverables

- [ ] SI-03.1 — Preparar Serviços de Storage, Fila e FFmpeg no Docker
- [ ] SI-03.2 — Instalar Dependências e Configurar Storage e Fila
- [ ] SI-03.3 — Criar Entidade Video e Migration
- [ ] SI-03.4 — Implementar Serviço de Storage
- [ ] SI-03.5 — Implementar Fila de Processamento
- [ ] SI-03.6 — Iniciar Upload com Rascunho Automático
- [ ] SI-03.7 — Consultar Andamento do Upload
- [ ] SI-03.8 — Assinar URLs das Partes do Upload
- [ ] SI-03.9 — Concluir Upload e Enfileirar Processamento
- [ ] SI-03.10 — Extrair Metadados e Thumbnail com FFmpeg
- [ ] SI-03.11 — Processar Vídeo em Segundo Plano
- [ ] SI-03.12 — Executar Worker em Container Próprio
- [ ] SI-03.13 — Consultar Vídeo pela URL Única
- [ ] SI-03.14 — Reproduzir Vídeo via Streaming
- [ ] SI-03.15 — Baixar Vídeo
- [ ] SI-03.16 — Verificar Fluxo Completo e Publicar Contrato

**Full test suites:**

- [ ] Backend tests pass (`cd nestjs-project && docker compose exec nestjs-api npm test -- --runInBand`)
- [ ] E2E tests pass (`cd nestjs-project && docker compose exec nestjs-api npm run test:e2e`)
- [ ] Type/compilation checks pass (`cd nestjs-project && docker compose exec nestjs-api npx tsc --noEmit`)
- [ ] Lint passes (`cd nestjs-project && docker compose exec nestjs-api npm run lint`)
- [ ] Project builds successfully (`cd nestjs-project && docker compose exec nestjs-api npm run build`)
