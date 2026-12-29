---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.13
target_file: test/videos-details.e2e-spec.ts
---

# GET /videos/{public_id} — Test Plan

## Application Overview

`GET /videos/{public_id}` é a URL única do vídeo. Nesta fase ela mostra ao dono o status, os metadados extraídos, o motivo de um eventual erro e uma URL assinada da thumbnail.

## Test Scenarios

### 1. Mostrar o vídeo ao dono

**Setup:** `beforeAll` sobe o `AppModule` real com os pipes e filtros globais do `main.ts`; `beforeEach` limpa as tabelas, os buckets de teste e a fila de teste. Um usuário confirmado e logado (`dono`) e, quando citado, um segundo usuário (`outro`). Os vídeos são criados por uma fábrica de testes no status desejado, com o arquivo e a thumbnail gravados no storage quando o cenário pede; o processamento real é coberto em outros testes.

#### 1.1. video-pronto-com-metadados-e-thumbnail

**Covers AC:** #1, #5
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. GET /videos/{public_id} de um vídeo em `ready`
    - expect: status `200` com `status` igual a `"ready"`
    - expect: `duration_seconds`, `width`, `height`, `video_codec`, `audio_codec` e `container` com os valores gravados
    - expect: `size_bytes` é um número
    - expect: o corpo não contém `id`, `upload_id`, `storage_key` nem `thumbnail_key`
  2. GET na `thumbnail_url`, sem credenciais
    - expect: o storage responde `200` com `Content-Type` igual a `image/jpeg`

#### 1.2. video-ainda-sem-metadados

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. GET /videos/{public_id} de um vídeo em `draft` e de outro em `processing`
    - expect: as duas respostas têm status `200` com o `status` correspondente
    - expect: os metadados, `thumbnail_url` e `error_reason` são `null`

#### 1.3. video-com-erro-mostra-o-motivo

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. GET /videos/{public_id} de um vídeo em `error` com motivo `UNSUPPORTED_FORMAT`
    - expect: status `200` com `status` igual a `"error"`
    - expect: `error_reason` igual a `"UNSUPPORTED_FORMAT"`

### 2. Restringir o acesso

**Setup:** `beforeAll` sobe o `AppModule` real com os pipes e filtros globais do `main.ts`; `beforeEach` limpa as tabelas, os buckets de teste e a fila de teste. Um usuário confirmado e logado (`dono`) e, quando citado, um segundo usuário (`outro`). Os vídeos são criados por uma fábrica de testes no status desejado, com o arquivo e a thumbnail gravados no storage quando o cenário pede; o processamento real é coberto em outros testes.

#### 2.1. so-o-dono-acessa

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. GET /videos/{public_id} com o token de `outro`
    - expect: status `404` com `error` igual a `"VIDEO_NOT_FOUND"`
  2. GET /videos/{public_id} sem token
    - expect: status `401`
