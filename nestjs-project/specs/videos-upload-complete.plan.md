---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.9
target_file: test/videos-upload-complete.e2e-spec.ts
---

# POST /videos/{public_id}/upload/complete — Test Plan

## Application Overview

`POST /videos/{public_id}/upload/complete` monta o arquivo no storage, confere o tamanho real e enfileira o processamento. O vídeo só sai de `draft` depois que a fila aceita o job, e a chamada pode ser repetida sem duplicar nada.

## Test Scenarios

### 1. Concluir o upload

**Setup:** `beforeAll` sobe o `AppModule` real com os pipes e filtros globais do `main.ts`; `beforeEach` limpa as tabelas, os buckets de teste e a fila de teste. Um usuário confirmado e logado (`dono`) e, quando citado, um segundo usuário (`outro`). Vídeos criados por `POST /videos`; as partes são enviadas com `PUT` às URLs assinadas. Nenhum worker roda nesta suíte, então os jobs permanecem na fila de teste para inspeção.

#### 1.1. conclui-e-enfileira

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. Enviar a única parte de um vídeo pequeno e chamar POST /videos/{public_id}/upload/complete
    - expect: status `202` com o `public_id` e `status` igual a `"processing"`
    - expect: o vídeo está em `processing` no banco
    - expect: a fila tem um job `process-video` com o `video_id` do vídeo

#### 1.2. repetir-nao-duplica-o-job

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. Concluir o upload e chamar o mesmo endpoint outra vez
    - expect: as duas respostas têm status `202`
    - expect: a fila continua com um único job para o vídeo

#### 1.3. retoma-depois-de-parte-faltando

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. Em um vídeo de 2 partes, enviar só a parte 1, com 67108864 bytes, e chamar POST /videos/{public_id}/upload/complete
    - expect: status `409` com `error` igual a `"UPLOAD_INCOMPLETE"`
    - expect: o vídeo continua em `draft`, e a fila está vazia
  2. Enviar a parte 2 e chamar o endpoint de novo
    - expect: status `202` com `status` igual a `"processing"`

### 2. Tratar falhas

**Setup:** `beforeAll` sobe o `AppModule` real com os pipes e filtros globais do `main.ts`; `beforeEach` limpa as tabelas, os buckets de teste e a fila de teste. Um usuário confirmado e logado (`dono`) e, quando citado, um segundo usuário (`outro`). Vídeos criados por `POST /videos`; as partes são enviadas com `PUT` às URLs assinadas. A falha da fila é simulada fazendo a inclusão do job falhar por conexão no cliente da fila.

#### 2.1. recusa-tamanho-divergente

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. Declarar um tamanho, enviar uma parte com outro e chamar POST /videos/{public_id}/upload/complete
    - expect: status `422` com `error` igual a `"UPLOAD_SIZE_MISMATCH"`
    - expect: o vídeo está em `error` com `error_reason` igual a `"UPLOAD_SIZE_MISMATCH"`
    - expect: o arquivo não existe no storage, e a fila está vazia

#### 2.2. fila-indisponivel-mantem-rascunho

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. Com a fila falhando, chamar POST /videos/{public_id}/upload/complete em um upload com todas as partes
    - expect: status `503` com `error` igual a `"PROCESSING_QUEUE_UNAVAILABLE"`
    - expect: o vídeo continua em `draft`
  2. Restaurar a fila e repetir a chamada, sem enviar partes de novo
    - expect: status `202` com `status` igual a `"processing"`
    - expect: a fila tem um job para o vídeo

#### 2.3. recusa-video-em-error-e-acesso-indevido

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. Alterar no banco o status para `error` e chamar POST /videos/{public_id}/upload/complete
    - expect: status `409` com `error` igual a `"UPLOAD_NOT_IN_PROGRESS"`
  2. Chamar o endpoint de um vídeo em `draft` com o token de `outro` e depois sem token (contrato do endpoint)
    - expect: status `404` com `error` igual a `"VIDEO_NOT_FOUND"` para `outro`
    - expect: status `401` sem token
