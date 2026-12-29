---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.7
target_file: test/videos-upload-progress.e2e-spec.ts
---

# GET /videos/{public_id}/upload — Test Plan

## Application Overview

`GET /videos/{public_id}/upload` diz quais partes o storage já recebeu e quais faltam. É o que permite ao cliente retomar um upload depois de uma falha de conexão, enviando só o que falta.

## Test Scenarios

### 1. Informar o andamento

**Setup:** `beforeAll` sobe o `AppModule` real com os pipes e filtros globais do `main.ts`; `beforeEach` limpa as tabelas, os buckets de teste e a fila de teste. Um usuário confirmado e logado (`dono`) e, quando citado, um segundo usuário (`outro`). Vídeos criados por `POST /videos`; as partes são enviadas com `PUT` às URLs assinadas. O andamento não confere o tamanho de cada parte, então partes pequenas bastam nestes cenários.

#### 1.1. nenhuma-parte-enviada

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. Criar um vídeo de 157286400 bytes e chamar GET /videos/{public_id}/upload
    - expect: status `200`
    - expect: `part_count` igual a `3` e `part_size_bytes` igual a `67108864`
    - expect: `uploaded_parts` igual a `[]` e `missing_parts` igual a `[1, 2, 3]`

#### 1.2. partes-fora-de-ordem

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. Enviar ao storage as partes 1 e 3 de um vídeo de 3 partes
    - expect: os dois `PUT` retornam `200`
  2. GET /videos/{public_id}/upload
    - expect: status `200`
    - expect: `uploaded_parts` igual a `[1, 3]` e `missing_parts` igual a `[2]`

### 2. Recusar consultas

**Setup:** `beforeAll` sobe o `AppModule` real com os pipes e filtros globais do `main.ts`; `beforeEach` limpa as tabelas, os buckets de teste e a fila de teste. Um usuário confirmado e logado (`dono`) e, quando citado, um segundo usuário (`outro`). Vídeos criados por `POST /videos`; as partes são enviadas com `PUT` às URLs assinadas.

#### 2.1. nao-revela-video-de-outro-canal

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. GET /videos/{public_id}/upload com o token de `outro`
    - expect: status `404` com `error` igual a `"VIDEO_NOT_FOUND"`
  2. GET /videos/{public_id}/upload com um `public_id` inexistente
    - expect: o corpo é idêntico ao da resposta anterior
  3. GET /videos/{public_id}/upload sem token
    - expect: status `401`

#### 2.2. recusa-fora-de-draft

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. Alterar no banco o status do vídeo para `processing`, `ready` e `error`, chamando GET /videos/{public_id}/upload em cada caso
    - expect: as três respostas têm status `409` com `error` igual a `"UPLOAD_NOT_IN_PROGRESS"`

#### 2.3. informa-upload-expirado

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. Cancelar o multipart direto no storage, simulando o descarte após 24 horas
    - expect: o vídeo continua em `draft` no banco
  2. GET /videos/{public_id}/upload
    - expect: status `410` com `error` igual a `"UPLOAD_EXPIRED"`
