# phase-03-videos — Medições com Arquivos Grandes

Responde ao que a research deixou sem medir (`phase-03-videos/TD-02`, `phase-03-videos/TD-08`). Feitas em 2026-12-30, no ambiente local com Docker Desktop no Windows, fora da suíte automática.

## Memória da API durante o upload

Um arquivo de 4 GiB foi enviado de fora do Docker, com as URLs assinadas pela API: 64 partes, 4 em paralelo. A API rodou compilada, em um container só para ela, com a mesma imagem do `nestjs-api`.

| Medida | Resultado |
|--------|-----------|
| Memória do processo antes do envio | 188 MB |
| Memória máxima durante o envio | 205 MB |
| Pico do processo, atingido ao iniciar | 252 MB |
| Tráfego recebido pela API | 0,40 MB |
| Outras rotas durante o envio (385 consultas ao banco) | mediana de 17 ms, pior caso de 1155 ms |
| Conclusão do upload | 100 ms |
| Conclusão até `ready` | 4,6 s |

A memória não acompanha o tamanho do arquivo, porque os bytes não passam pela API.

O conteúdo era um vídeo curto real, completado até 4 GiB com um bloco que os players ignoram. Isso não altera a medição da API, que não lê o arquivo.

## Volume lido pelo FFmpeg via HTTP

Os vídeos são reais do começo ao fim, com os mesmos comandos do worker. Um servidor HTTP local contou os bytes enviados.

| Arquivo | Tamanho | Metadados | Thumbnail | Tempo total |
|---------|---------|-----------|-----------|-------------|
| MP4, índice no fim | 2,73 GB | 4,7 MB | 90,7 MB | 0,6 s |
| MP4, índice no início | 1,01 GB | 6,6 MB | 21,2 MB | 0,3 s |
| WebM | 1,25 GB | 1,8 MB | 22,5 MB | 0,3 s |

O volume da thumbnail depende da taxa de bits e da distância entre quadros-chave, não do tamanho do arquivo. O primeiro caso, com cerca de 80 Mbps e um quadro-chave a cada 10 segundos, é desfavorável de propósito.
