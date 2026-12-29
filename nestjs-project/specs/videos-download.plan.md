---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.15
target_file: test/videos-download.e2e-spec.ts
---

# GET /videos/{public_id}/download — Test Plan

## Application Overview

`GET /videos/{public_id}/download` devolve uma URL temporária que baixa o arquivo original, com o nome que ele tinha quando foi enviado.

## Test Scenarios

### 1. Baixar o original

**Setup:** `beforeAll` sobe o `AppModule` real com os pipes e filtros globais do `main.ts`; `beforeEach` limpa as tabelas, os buckets de teste e a fila de teste. Um usuário confirmado e logado (`dono`) e, quando citado, um segundo usuário (`outro`). Os vídeos são criados por uma fábrica de testes no status desejado, com o arquivo e a thumbnail gravados no storage quando o cenário pede; o processamento real é coberto em outros testes.

#### 1.1. baixa-o-arquivo-com-o-nome-original

**Covers AC:** #1, #2
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. GET /videos/{public_id}/download de um vídeo em `ready` cujo nome original é `Férias "2026".mp4`
    - expect: status `200` com `url` e `expires_at` cerca de 6 horas à frente
  2. GET na `url`, sem credenciais
    - expect: status `200` com `Content-Disposition` do tipo `attachment` e o nome original, com acento e aspas preservados
    - expect: o conteúdo é idêntico ao arquivo enviado

### 2. Recusar download

**Setup:** `beforeAll` sobe o `AppModule` real com os pipes e filtros globais do `main.ts`; `beforeEach` limpa as tabelas, os buckets de teste e a fila de teste. Um usuário confirmado e logado (`dono`) e, quando citado, um segundo usuário (`outro`). Os vídeos são criados por uma fábrica de testes no status desejado, com o arquivo e a thumbnail gravados no storage quando o cenário pede; o processamento real é coberto em outros testes.

#### 2.1. recusa-video-nao-pronto

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. GET /videos/{public_id}/download de vídeos em `draft`, `processing` e `error`
    - expect: as três respostas têm status `409` com `error` igual a `"VIDEO_NOT_READY"`

#### 2.2. so-o-dono-baixa

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. GET /videos/{public_id}/download com o token de `outro`
    - expect: status `404` com `error` igual a `"VIDEO_NOT_FOUND"`
  2. GET /videos/{public_id}/download sem token
    - expect: status `401`
