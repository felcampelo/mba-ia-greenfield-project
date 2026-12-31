<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## Project setup

```bash
$ npm install
```

## Compile and run the project

```bash
# development
$ npm run start

# watch mode
$ npm run start:dev

# production mode
$ npm run start:prod
```

## Run tests

```bash
# unit tests
$ npm run test

# e2e tests
$ npm run test:e2e

# test coverage
$ npm run test:cov
```

## Envio e reprodução de vídeos

O arquivo vai do cliente direto para o storage, em partes, sem passar pela API. Por isso um arquivo de 10 GB não ocupa memória nem banda dela.

```mermaid
sequenceDiagram
    participant C as Cliente
    participant A as API
    participant S as Storage
    participant W as Worker
    C->>A: POST /videos
    A-->>C: public_id, tamanho e número de partes
    C->>A: POST /videos/{id}/upload/parts
    A-->>C: uma URL assinada por parte
    C->>S: PUT de cada parte
    C->>A: POST /videos/{id}/upload/complete
    A->>W: job na fila
    A-->>C: 202, em processamento
    W->>S: lê metadados e grava a thumbnail
    C->>A: GET /videos/{id}
    A-->>C: ready
    C->>A: GET /videos/{id}/stream
    A-->>C: URL assinada
    C->>S: GET com Range
```

O processamento depende do container `video-worker`, que inicia junto com `docker compose up -d`.

### Passo a passo

1. **Iniciar:** `POST /videos` com `filename`, `content_type` (`video/mp4` ou `video/webm`) e `size_bytes`, o tamanho exato. A resposta traz `public_id`, `part_size_bytes` e `part_count`.
2. **Assinar:** `POST /videos/{public_id}/upload/parts` com `part_numbers`, a partir de 1. Cada URL vale por 1 hora e pode ser pedida de novo.
3. **Enviar:** `PUT` de cada parte na sua URL, sem o header `Authorization`. Todas têm `part_size_bytes` (64 MiB), menos a última, que leva o resto. A ordem não importa, e podem ir em paralelo.
4. **Concluir:** `POST /videos/{public_id}/upload/complete`. Se faltar alguma parte, a resposta é `409`; envie-a e repita a chamada.
5. **Acompanhar:** `GET /videos/{public_id}` até o `status` ser `ready` ou `error`. Em caso de erro, `error_reason` diz o motivo.
6. **Assistir ou baixar:** `GET /videos/{public_id}/stream` ou `/download`. As URLs valem por 6 horas e funcionam sem login: trate-as como senhas.

`GET /videos` lista os vídeos do dono, do mais novo para o mais antigo, com `page` e `limit` (20 por padrão, no máximo 50).

### Retomar um envio interrompido

`GET /videos/{public_id}/upload` devolve `missing_parts`. Assine e envie só essas partes e conclua normalmente. O storage guarda as partes por 24 horas; depois disso a resposta é `410`, e é preciso começar de novo.

### Formatos aceitos

| Container | Vídeo | Áudio |
|-----------|-------|-------|
| MP4 | H.264 | AAC, ou sem áudio |
| WebM | VP8, VP9 ou AV1 | Opus, Vorbis, ou sem áudio |

Outros formatos terminam em `error` com `UNSUPPORTED_FORMAT`. Os vídeos não são convertidos.

Há requisições prontas para todos os endpoints em [`api.http`](api.http), e o contrato completo está em [`openapi.json`](openapi.json). Depois de mudar um endpoint ou DTO, atualize o contrato com `npm run openapi:export`, dentro do container.

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ npm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).
