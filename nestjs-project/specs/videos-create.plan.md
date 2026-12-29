---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.6
target_file: test/videos-create.e2e-spec.ts
---

# POST /videos — Test Plan

## Application Overview

`POST /videos` registra o vídeo como rascunho no momento em que o upload começa. A API cria a URL única, deriva o título do nome do arquivo e abre o upload multipart no storage, devolvendo o tamanho e o número de partes. Nenhum byte do vídeo passa por este endpoint.

## Test Scenarios

### 1. Iniciar upload

**Setup:** `beforeAll` sobe o `AppModule` real com os pipes e filtros globais do `main.ts`; `beforeEach` limpa as tabelas, os buckets de teste e a fila de teste. Um usuário confirmado e logado (`dono`) e, quando citado, um segundo usuário (`outro`). As suítes e2e compartilham banco, buckets e fila, então precisam rodar em série.

#### 1.1. cria-rascunho-e-abre-upload

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. POST /videos com o token do dono e body `{ filename: "Minha viagem.mp4", content_type: "video/mp4", size_bytes: 157286400 }`
    - expect: status `201`
    - expect: `public_id` com 11 caracteres, só com letras, números, `-` e `_`
    - expect: `title` igual a `"Minha viagem"` e `status` igual a `"draft"`
    - expect: `upload` igual a `{ part_size_bytes: 67108864, part_count: 3 }`
  2. Consultar o vídeo no banco pelo `public_id`
    - expect: existe uma linha em `draft`, ligada ao canal do dono, com `original_filename` igual a `"Minha viagem.mp4"`
    - expect: o storage tem um upload multipart aberto para a chave do vídeo

#### 1.2. aceita-o-limite-de-10-gib

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. POST /videos com `size_bytes: 10737418240`
    - expect: status `201`
    - expect: `upload.part_count` igual a `160`

#### 1.3. gera-url-unica-para-arquivos-iguais

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. POST /videos duas vezes, com o mesmo body
    - expect: as duas respostas têm status `201`
    - expect: os `public_id` são diferentes
    - expect: o banco tem dois vídeos

### 2. Recusar pedidos inválidos

**Setup:** `beforeAll` sobe o `AppModule` real com os pipes e filtros globais do `main.ts`; `beforeEach` limpa as tabelas, os buckets de teste e a fila de teste. Um usuário confirmado e logado (`dono`) e, quando citado, um segundo usuário (`outro`).

#### 2.1. recusa-acima-do-limite

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. POST /videos com `size_bytes: 10737418241`
    - expect: status `400` com `error` igual a `"VALIDATION_ERROR"`
    - expect: nenhum vídeo é criado

#### 2.2. recusa-formato-nao-aceito

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. POST /videos com `content_type: "video/quicktime"`
    - expect: status `400` com `error` igual a `"VALIDATION_ERROR"`
    - expect: nenhum vídeo é criado

#### 2.3. recusa-titulo-enviado-pelo-cliente

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. POST /videos com um body válido mais `title: "Outro título"`
    - expect: status `400` com `error` igual a `"VALIDATION_ERROR"`
    - expect: nenhum vídeo é criado

#### 2.4. exige-autenticacao

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. POST /videos sem o cabeçalho `Authorization`
    - expect: status `401`
    - expect: nenhum vídeo é criado no banco
