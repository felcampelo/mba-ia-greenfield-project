---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.8
target_file: test/videos-upload-parts.e2e-spec.ts
---

# POST /videos/{public_id}/upload/parts — Test Plan

## Application Overview

`POST /videos/{public_id}/upload/parts` assina URLs temporárias para o cliente enviar partes direto ao storage. A API só autoriza; os bytes não passam por ela. A mesma parte pode ter a URL emitida de novo.

## Test Scenarios

### 1. Assinar e enviar partes

**Setup:** `beforeAll` sobe o `AppModule` real com os pipes e filtros globais do `main.ts`; `beforeEach` limpa as tabelas, os buckets de teste e a fila de teste. Um usuário confirmado e logado (`dono`) e, quando citado, um segundo usuário (`outro`). Vídeos criados por `POST /videos`; as partes são enviadas com `PUT` às URLs assinadas.

#### 1.1. assina-as-partes-pedidas

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. POST /videos/{public_id}/upload/parts com `{ part_numbers: [1, 2] }`
    - expect: status `200`
    - expect: `parts` com os números 1 e 2, cada um com sua `url`
    - expect: `expires_at` cerca de 1 hora à frente

#### 1.2. envia-parte-sem-credenciais

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. Obter a URL da parte 1 e fazer `PUT` com os bytes, sem `Authorization`
    - expect: o storage responde `200`
  2. GET /videos/{public_id}/upload
    - expect: `uploaded_parts` contém `1`

#### 1.3. renova-url-sem-perder-progresso

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. Enviar a parte 1 e pedir a URL da parte 2 sem usá-la
    - expect: `uploaded_parts` igual a `[1]`
  2. Pedir de novo a URL da parte 2 e enviar os bytes
    - expect: o storage responde `200`
    - expect: `uploaded_parts` igual a `[1, 2]`

### 2. Recusar pedidos inválidos

**Setup:** `beforeAll` sobe o `AppModule` real com os pipes e filtros globais do `main.ts`; `beforeEach` limpa as tabelas, os buckets de teste e a fila de teste. Um usuário confirmado e logado (`dono`) e, quando citado, um segundo usuário (`outro`). Vídeos criados por `POST /videos`; as partes são enviadas com `PUT` às URLs assinadas.

#### 2.1. recusa-parte-inexistente

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. POST /videos/{public_id}/upload/parts com `{ part_numbers: [4] }` em um vídeo de 3 partes
    - expect: status `400` com `error` igual a `"INVALID_PART_NUMBER"`

#### 2.2. recusa-lista-invalida-e-acesso-indevido

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-29T21:45:57Z

**Steps:**
  1. POST /videos/{public_id}/upload/parts com `part_numbers` igual a `[]` e depois a `[1, 1]`
    - expect: as duas respostas têm status `400` com `error` igual a `"VALIDATION_ERROR"`
  2. Repetir um pedido válido com o token de `outro` e depois sem token (contrato do endpoint)
    - expect: status `404` com `error` igual a `"VIDEO_NOT_FOUND"` para `outro`
    - expect: status `401` sem token
