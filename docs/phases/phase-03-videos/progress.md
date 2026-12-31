# phase-03-videos — Progress

**Status:** completed
**SIs:** 16/16 completed

### SI-03.1 — Preparar Serviços de Storage, Fila e FFmpeg no Docker
- **Status:** completed
- **Tests:** no tests
- **Observations:**
  - Critérios verificados à mão com os containers no ar: healthcheck `200`, `noeviction`, FFmpeg 5.1.9 e objeto preservado após reiniciar o storage. As imagens foram baixadas sem login em registro.
  - A imagem `pgsty/silo` respondeu `206` a uma URL assinada com `Range` e `403` a um acesso sem assinatura, o que a research tinha deixado sem verificar. O multipart pré-assinado será verificado no SI-03.4.
  - A imagem de desenvolvimento passou de 265 MB para 871 MB por causa do FFmpeg.
  - O `CLAUDE.md` da raiz ainda descrevia a fila como "TBD"; foi corrigido no fechamento da fase, junto com a seção de vídeos nos dois `CLAUDE.md`.

### SI-03.2 — Instalar Dependências e Configurar Storage e Fila
- **Status:** completed
- **Tests:** 11 passing
- **Observations:**
  - `maxWorkers: 1` incluído em `test/jest-e2e.json`, fora do plano e com autorização: os specs e2e compartilham banco, buckets e fila, e a configuração em série que o `CLAUDE.md` do backend citava não existia.
  - Versões instaladas: `bullmq` 6.9.7, `@nestjs/bullmq` 11.0.5, `ioredis` 5.11.1 e `@aws-sdk/*` 3.1199.0.
  - Rodar unitários e e2e ao mesmo tempo com `TEST_DB_NAME` agora exige também buckets e `QUEUE_PREFIX` diferentes; o `CLAUDE.md` do backend foi atualizado.
  - Fora do escopo: o `nest start --watch` dentro do container não percebe arquivos alterados pelo Windows, então o servidor precisa ser reiniciado para carregar mudanças.

### SI-03.3 — Criar Entidade Video e Migration
- **Status:** completed
- **Tests:** 90 passing (15 suítes: as 3 do passo e as existentes que tiveram a lista de entidades alterada)
- **Observations:**
  - `src/database/migrations.integration-spec.ts` apagava as tabelas em paralelo e passou a dar deadlock com a FK entre `videos` e `channels`; agora usa um único `DROP TABLE`. A ordem de execução que falhava foi repetida de propósito para confirmar a correção.
  - A migration foi aplicada, revertida e reaplicada no banco de desenvolvimento, sem perda dos dados existentes.

### SI-03.4 — Implementar Serviço de Storage
- **Status:** completed
- **Tests:** 14 passing
- **Observations:**
  - `paginateListParts`, do SDK, entra em laço infinito com o storage: a última página traz `NextPartNumberMarker: "0"`. A listagem de partes usa um laço próprio, guiado por `IsTruncated`.
  - O multipart pré-assinado, a retomada, o `Range` e o descarte do upload foram confirmados na imagem `pgsty/silo`, encerrando o que a research deixou sem verificar sobre ela.
  - Criado `src/test/test-buckets.ts`, que esvazia os buckets de teste e recusa qualquer outro. Não estava no plano; os próximos passos também o usam.
  - O guia de testes tinha uma terceira menção ao sistema de arquivos local, em `artifacts/services.md`, também atualizada.

### SI-03.5 — Implementar Fila de Processamento
- **Status:** completed
- **Tests:** 5 passing
- **Observations:**
  - O produtor falha rápido por um limite de 3 segundos, e não por `enableOfflineQueue: false`, como sugere a documentação do BullMQ: essa opção não cobre o Redis fora do ar na partida e seria herdada pelo worker, que precisa esperar a reconexão.
  - Queda real verificada à mão, com o Redis de desenvolvimento parado por alguns segundos: `PROCESSING_QUEUE_UNAVAILABLE` em 3 s e, na volta, a repetição funcionou sem duplicar o job.
  - No BullMQ 6, `queue.disconnect()` nunca termina se a conexão não chegou a abrir; `close()`, usado no encerramento da aplicação, termina.

### SI-03.6 — Iniciar Upload com Rascunho Automático
- **Status:** completed
- **Tests:** 58 passing (51 unitários e de integração em `src/videos` e `src/channels`, 7 e2e)
- **Observations:**
  - O limite de 10 requisições por minuto, registrado como guarda global pelo `AuthModule`, valia também para os vídeos. O `VideosController` usa `@SkipThrottle()`, como o `AppController`, seguindo `phase-02-auth/TD-08`, que restringe o limite à autenticação. Os endpoints de vídeo ficam sem limite de requisições.
  - `filename` recusa caracteres de controle, além das regras do plano: o PostgreSQL rejeita o caractere nulo, e o pedido terminaria em erro 500.
  - `testTimeout: 30000` em `test/jest-e2e.json`: a primeira suíte a subir a aplicação lê tudo do disco do Windows e passava dos 5 s padrão, inclusive a antiga `app.e2e-spec.ts`. Depois disso, a subida medida foi de 2,4 s.
  - Criado `test/helpers/e2e-app.ts`, compartilhado pelos próximos specs e2e, e `isPgUniqueViolationOnColumn` passou de `channels.service.ts` para `src/common/database/`, por agora ter dois usos.

### SI-03.7 — Consultar Andamento do Upload
- **Status:** completed
- **Tests:** 46 passing (34 unitários e de integração em `src/videos`, 12 e2e)
- **Observations:**
  - Um `public_id` fora do formato responde `404` sem consultar o banco, o que também evita erro 500 com o caractere nulo na URL.
  - O andamento considera completo um upload já montado no storage, caso em que só falta pedir de novo o processamento (`phase-03-videos/TD-14`).

### SI-03.8 — Assinar URLs das Partes do Upload
- **Status:** completed
- **Tests:** 57 passing (40 unitários e de integração em `src/videos`, 17 e2e)
- **Observations:**
  - Se o storage já montou o arquivo e só falta pedir o processamento, o endpoint responde `409 UPLOAD_NOT_IN_PROGRESS` em vez de assinar URLs que não funcionariam. O contrato não previa esse caso.

### SI-03.9 — Concluir Upload e Enfileirar Processamento
- **Status:** completed
- **Tests:** 111 passing (88 unitários e de integração em `src/videos`, `src/storage` e `src/queue`, 23 e2e)
- **Observations:**
  - O tamanho é conferido duas vezes: por parte, antes de montar o arquivo, e no objeto montado, como pede `phase-03-videos/TD-02`. A primeira conferência também evita o erro do S3 para partes abaixo do mínimo.
  - `VideoStatusService` fica em um módulo próprio (`video-status.module.ts`), para o worker usar as transições sem carregar os controllers nem a fila registrada pela API.
  - `StorageService.completeMultipartUpload` passou a devolver `false` quando o upload não existe mais, o que acontece quando outra chamada simultânea já o concluiu.
  - Se o worker falhar antes de a API responder, o `202` traz `status: "error"`, valor que o contrato não lista.

### SI-03.10 — Extrair Metadados e Thumbnail com FFmpeg
- **Status:** completed
- **Tests:** 47 passing (24 de integração)
- **Observations:**
  - `probe` recebe também o `content_type`, que a verificação de container da ação 3 exige.
  - Além dos protocolos, os formatos de entrada são restritos (`-format_whitelist`). Só com a lista de protocolos, uma playlist HLS enviada como `.mp4` faria o worker acessar por HTTP os endereços escritos nela.
  - Uma conexão perdida no meio da leitura chega do `ffprobe` com o mesmo código de um arquivo corrompido. `INVALID_VIDEO_FILE` só é dado depois de uma segunda leitura com o mesmo resultado.
  - Largura e altura consideram a rotação gravada no arquivo, para um vídeo vertical de celular não aparecer como horizontal.
  - Se a trilha de vídeo termina antes dos 10%, a thumbnail usa o primeiro quadro.
  - O `ffprobe` não diferencia MKV de WebM: um MKV com codecs de WebM, enviado como `video/webm`, é aceito.
  - Leitura por HTTP medida fora da suíte, com um servidor local que conta os bytes enviados: MP4 de 2,73 GB com índice no fim, 4,7 MB nos metadados e 90,7 MB na thumbnail (0,6 s no total); MP4 de 1,01 GB com índice no início, 6,6 MB e 21,2 MB; WebM de 1,25 GB, 1,8 MB e 22,5 MB. A memória da API durante o upload foi medida no SI-03.16.

### SI-03.11 — Processar Vídeo em Segundo Plano
- **Status:** completed
- **Tests:** 25 passing (9 de integração)
- **Observations:**
  - O evento `failed` também dispara nas tentativas que serão repetidas. A rede de segurança só age quando o job terminou de vez (`finishedOn`).
  - Os testes de integração simulam a queda do storage com um proxy TCP e usam intervalos curtos entre as tentativas; os 30 s reais são verificados no teste do producer (SI-03.5).
  - `VideoProcessingModule` importa o `QueueModule` inteiro, porque é o registro da fila que ativa os consumidores no `@nestjs/bullmq`. O worker carrega o producer, mas não o usa.
  - Se o banco ficar fora do ar justamente ao gravar o erro da última tentativa, o vídeo continua em `processing`. A falha fica no log e o job permanece na fila como `failed`.

### SI-03.12 — Executar Worker em Container Próprio
- **Status:** completed
- **Tests:** 2 passing (integração)
- **Observations:**
  - Os quatro critérios foram verificados no ambiente real, com vídeos enviados pela API: processamento normal em menos de 1 s; worker parado (a API respondeu, o job esperou); parada no meio de um job (o worker terminou o vídeo antes de sair); morte abrupta no meio de um job (o container reiniciou e o vídeo ficou `ready` 60 s depois).
  - `VideoProcessor` espera o job em `onModuleDestroy`. O `@nestjs/bullmq` 11.0.5 só fecha o worker na última etapa do encerramento, a mesma do storage e do banco.
  - Os scripts do worker usam `exec`. Sem ele, o `npm` encerrava o shell e o Node morria no meio do job.
  - `start:worker:dev` usa `--transpile-only`: a partida caiu de cerca de 65 s para 28 s. Os tipos continuam verificados pelo `tsc`.
  - `buildTypeOrmOptions` saiu do `AppModule` para um arquivo próprio, usado pela API e pelo worker.
  - `stop_grace_period: 1m` no compose, porque os 10 s padrão podem não bastar para terminar um job.

### SI-03.13 — Consultar Vídeo pela URL Única
- **Status:** completed
- **Tests:** 13 passing (3 unitários, 6 de integração, 4 e2e)
- **Observations:**
  - `VideoResponseDto` usa `@ApiProperty` explícito. Os tipos anuláveis não são inferidos corretamente, e o `openapi:export` rodava pelo `ts-node`, sem o plugin do Swagger, até ser corrigido no SI-03.16.
  - A fábrica `createTestVideo` passou a aceitar um canal existente, para os testes e2e criarem vídeos do dono logado.

### SI-03.14 — Reproduzir Vídeo via Streaming
- **Status:** completed
- **Tests:** 8 passing (4 unitários, 1 de integração, 3 e2e)
- **Observations:** none

### SI-03.15 — Baixar Vídeo
- **Status:** completed
- **Tests:** 8 passing (4 unitários, 1 de integração, 3 e2e)
- **Observations:** none

### SI-03.16 — Verificar Fluxo Completo e Publicar Contrato
- **Status:** completed
- **Tests:** 10 passing (8 de integração, 2 e2e)
- **Observations:**
  - Medições em `measurements.md`: com um arquivo de 4 GiB, a memória da API foi de 188 para 205 MB.
  - `openapi:export` agora compila com o plugin do Swagger, em `node_modules/.cache/openapi`. Pelo `ts-node`, o plugin não rodava, e os DTOs de entrada saíam vazios. A correção também completou os DTOs de autenticação no `openapi.json`.
  - O teste do fluxo completo usa um vídeo real completado até passar de 64 MiB, para exigir duas partes sem codificar um arquivo grande.
