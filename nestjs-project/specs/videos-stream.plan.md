---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.14
target_file: test/videos-stream.e2e-spec.ts
---

# GET /videos/{public_id}/stream — Test Plan

## Application Overview

`GET /videos/{public_id}/stream` devolve uma URL temporária de reprodução. O storage entrega o vídeo por trechos (`Range`), o que permite assistir sem baixar o arquivo inteiro.

## Test Scenarios

### 1. Reproduzir por trechos

**Setup:** `beforeAll` sobe o `AppModule` real com os pipes e filtros globais do `main.ts`; `beforeEach` limpa as tabelas, os buckets de teste e a fila de teste. Um usuário confirmado e logado (`dono`) e, quando citado, um segundo usuário (`outro`). Os vídeos são criados por uma fábrica de testes no status desejado, com o arquivo e a thumbnail gravados no storage quando o cenário pede; o processamento real é coberto em outros testes. O arquivo de teste tem alguns megabytes de conteúdo conhecido, para comparar os trechos.

#### 1.1. entrega-url-de-reproducao

**Covers AC:** #1, #4
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. GET /videos/{public_id}/stream de um vídeo em `ready`, para um MP4 e para um WebM
    - expect: status `200` com `url` e `expires_at` cerca de 6 horas à frente
  2. GET em cada `url`, sem credenciais
    - expect: o `Content-Type` é `video/mp4` para o MP4 e `video/webm` para o WebM

#### 1.2. responde-206-a-trechos

**Covers AC:** #2, #3
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. GET na `url` com `Range: bytes=0-1023`
    - expect: status `206` com 1024 bytes
    - expect: `Content-Range` igual a `bytes 0-1023/<tamanho total>`
  2. GET na `url` com um intervalo no meio do arquivo
    - expect: status `206` só com os bytes pedidos, iguais aos do arquivo original naquela posição

### 2. Recusar reprodução

**Setup:** `beforeAll` sobe o `AppModule` real com os pipes e filtros globais do `main.ts`; `beforeEach` limpa as tabelas, os buckets de teste e a fila de teste. Um usuário confirmado e logado (`dono`) e, quando citado, um segundo usuário (`outro`). Os vídeos são criados por uma fábrica de testes no status desejado, com o arquivo e a thumbnail gravados no storage quando o cenário pede; o processamento real é coberto em outros testes.

#### 2.1. recusa-video-nao-pronto-e-acesso-indevido

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. GET /videos/{public_id}/stream de vídeos em `draft`, `processing` e `error`
    - expect: as três respostas têm status `409` com `error` igual a `"VIDEO_NOT_READY"`
  2. GET /videos/{public_id}/stream de um vídeo em `ready` com o token de `outro` e depois sem token (contrato do endpoint)
    - expect: status `404` com `error` igual a `"VIDEO_NOT_FOUND"` para `outro`
    - expect: status `401` sem token
