# phase-03-videos — Telas de Vídeo (fora do escopo)

## A decisão

O frontend não fazia parte do escopo da fase 03, que foi planejada e entregue só como backend. Mesmo assim, decidi criar estas telas para testar tudo o que a fase implementou do jeito que um usuário usaria: enviar um vídeo grande, interromper, retomar, acompanhar o processamento, assistir e baixar.

O que isso significa na prática:

- As telas foram feitas **depois** de a fase 03 estar concluída e verificada, e em uma branch própria (`feature/phase-03-videos-frontend`).
- Elas **não passaram** pelos estágios de planejamento do projeto (research, context, validate, build). Este documento é o registro delas.
- Usam os tokens e componentes que o frontend já tinha, mas não foram feitas a partir do design do Figma (`FC Tube.fig`). As telas definitivas são das fases 04 (painel do canal) e 05 (página do vídeo).

## O que dá para fazer

| Tela | Recursos |
|------|----------|
| `/videos` | Enviar vídeos e ver os que já foram enviados |
| `/videos/{public_id}` | Assistir, ver os metadados e baixar |
| `/` | Página inicial simples, no lugar do exemplo do Next.js |

**Envio**

- Arrastar ou escolher um ou mais arquivos. Eles são enviados um de cada vez, na ordem.
- Progresso com porcentagem, velocidade e tempo restante.
- Pausar e continuar. Ao pausar, só conta o que o storage já confirmou.
- Retomar depois de fechar ou recarregar a página: o vídeo aparece como "Envio incompleto", e basta escolher o mesmo arquivo. Só as partes que faltam são enviadas.
- Cada parte que falha é tentada até 4 vezes antes de o envio parar com erro.
- Formato, arquivo vazio e tamanho acima de 10 GB são recusados antes de começar.
- O painel de envios continua visível ao trocar de tela, e o navegador avisa antes de fechar a página com um envio em andamento.

**Acompanhamento**

- Lista paginada com thumbnail, duração, resolução, tamanho e status.
- O status se atualiza sozinho, a cada 3 segundos, enquanto houver vídeo em processamento.
- Vídeos com erro mostram o motivo em linguagem comum.

**Reprodução e download**

- O player recebe a URL assinada e busca o vídeo por trechos, direto do storage.
- O download usa o nome original do arquivo.

## Qual parte da fase cada tela exercita

| Implementado na fase 03 | Onde aparece |
|--------------------------|--------------|
| Upload em partes direto ao storage | Envio na tela `/videos` |
| Retomada de upload | Botão "Retomar envio" |
| Rascunho criado ao iniciar | Vídeo na lista antes de o envio terminar |
| Fila e worker | Status "Processando" até "Pronto" |
| Metadados e thumbnail com FFmpeg | Lista e página do vídeo |
| Recusa de formatos | Status "Erro", com o motivo |
| URL única | `/videos/{public_id}` |
| Streaming por trechos | Player |
| Download | Botão "Baixar" |
| Acesso só do dono | Exige login; vídeos de outros respondem "não encontrado" |

## Como foi construído

O navegador conversa com dois lugares: com o próprio Next.js, que repassa as chamadas à API (o modelo BFF do projeto), e com o storage, para onde vão os bytes do vídeo.

| Onde (em `next-frontend/`) | Responsabilidade |
|------|------------------|
| `app/api/videos/` | Rotas BFF, uma para cada endpoint de vídeo |
| `lib/api/forward.ts` | Repassa a chamada com o token do usuário e renova a sessão quando preciso |
| `lib/videos/upload-manager.ts` | Fila de envios, pausa, retomada e estado de cada arquivo |
| `lib/videos/send-parts.ts` | Envia até 3 partes ao mesmo tempo, com novas tentativas |
| `lib/videos/put-part.ts` | Envia uma parte ao storage e informa o progresso |
| `hooks/use-polled-resource.ts` | Busca dados e repete enquanto ainda podem mudar |
| `components/videos/` | Componentes das telas |

Os tipos vêm do `openapi.json`, como no restante do frontend.

## Mudanças fora das telas

- **`GET /videos` no backend.** A API só consultava um vídeo por vez, e a lista precisava de um endpoint. Ele devolve os vídeos do dono, do mais novo para o mais antigo, com `page` e `limit`. A fase 04 pode ampliá-lo ou substituí-lo.
- **Renovação da sessão** (`next-frontend/lib/auth/refresh.ts`). Chamadas simultâneas podiam reutilizar um token já trocado, o que faz a API encerrar a sessão, e a espera pela renovação era compartilhada entre usuários diferentes. Agora o resultado é guardado por token.

## Como rodar

Com o backend no ar (veja o [README](../../../README.md)), a partir da raiz do repositório:

```bash
docker compose -f next-frontend/compose.yaml up -d
docker compose -f next-frontend/compose.yaml exec next-frontend npm install   # só na primeira vez
docker compose -f next-frontend/compose.yaml exec -u root -e API_URL=http://host.docker.internal:3000 next-frontend npm run dev
```

Acesse http://localhost:3001, entre com uma conta confirmada e abra "Meus vídeos".

No Windows:

- O `-u root` evita um erro de permissão do Next.js ao gravar em `.next`, na pasta compartilhada com o Docker.
- O servidor não percebe mudanças de código feitas pelo Windows. Reinicie-o depois de alterar algo.
- Não rode `npm run dev` pelo Windows e pelo Docker ao mesmo tempo: os dois usam a mesma pasta `.next`. Se rotas existentes passarem a responder "Not Found", pare o servidor, apague `next-frontend/.next/dev` e inicie de novo.

## Testes

- **Automatizados:** Vitest com MSW para as rotas BFF, a renovação da sessão, o motor de envio e as telas; Jest para o `GET /videos` (integração e e2e).
- **No navegador, com API, worker e storage reais:** envio de vários arquivos, pausa, retomada depois de recarregar a página (só 4 das 5 partes foram reenviadas), recusa de um arquivo errado na retomada, de um vídeo HEVC e de um arquivo de texto, reprodução com avanço, renovação da sessão e versão para celular.
- **Não há** teste e2e com Playwright para estas telas.

## Limitações

- Não é possível apagar vídeos, porque a API não tem esse endpoint. Rascunhos abandonados continuam na lista.
- Para retomar depois de recarregar a página, é preciso escolher o arquivo de novo: o navegador não guarda o acesso a ele.
- Título, descrição e visibilidade não podem ser editados; isso é da fase 04.
