# API REST do OpenHiggsfield

A API atende em /api/v1 no domínio em que esta cópia do OpenHiggsfield for publicada.
O catálogo, as opções de geração e o armazenamento são compartilhados com a
integração MCP. A API recebe e devolve JSON.

| Método e caminho | Entrada | Resultado |
| --- | --- | --- |
| GET /api/v1/models | Filtro opcional surface=image ou surface=video | 200 com a lista de modelos |
| GET /api/v1/models/{id} | ID, por exemplo soul-2 | 200 com modelo, opções e tipos de mídia |
| POST /api/v1/generations | type, model, prompt, confirm e, se aplicáveis, settings e media | 202 com requestId e status |
| GET /api/v1/generations/{id} | requestId da solicitação | 200 com status e URLs disponíveis |
| POST /api/v1/uploads | contentType e base64 | 201 com a URL pública da mídia |

Todas as chamadas exigem o cabeçalho Authorization: Bearer SEU_TOKEN. POST usa
Content-Type: application/json. Erros retornam um objeto error com code e message.

## Configuração

- Gere um token de 32 bytes com
  node -p "require('node:crypto').randomBytes(32).toString('base64url')".
  Salve-o em OPEN_HIGGSFIELD_REST_TOKEN no .env.local ou nas variáveis da
  Vercel. Use HTTPS na implantação e mantenha o token no lado do servidor.
- Configure HF_API_BASE_URL e HF_API_KEY conforme o guia [MCP.md](MCP.md).
  O token da API REST e a chave id:secret de geração têm funções diferentes.
- Para uploads, configure MCP_BLOB_READ_WRITE_TOKEN e inclua em MCP_MEDIA_HOSTS
  o hostname do Blob público que servirá as referências. A API aceita imagens
  PNG, JPEG, WebP e GIF, vídeo MP4 e áudio WAV com até 3 MB antes de codificar.
- Mantenha MCP_ENABLE_GENERATION=false durante a homologação. A autorização
  do usuário deve anteceder o envio de confirm=true. A variável de geração
  é compartilhada entre o MCP e a API REST.

## Usar a API

Depois de instalar com pnpm install --frozen-lockfile e iniciar com pnpm dev,
um teste sem créditos é listar modelos. No PowerShell, com a variável do token
definida na sessão e a API local rodando:

    $headers = @{ Authorization = "Bearer $env:OPEN_HIGGSFIELD_REST_TOKEN" }
    Invoke-RestMethod -Uri 'http://localhost:3000/api/v1/models?surface=image' -Headers $headers

Após autorizar o uso de créditos, este é o formato do corpo de geração:

    {
      "type": "image",
      "model": "soul-2",
      "prompt": "Uma paisagem de montanha ao amanhecer",
      "confirm": true
    }

A saída da geração é assíncrona. Consulte GET /api/v1/generations/{requestId}
para obter as URLs de saída. Em caso de falha de comunicação no POST, confira
se o job foi criado antes de repetir o envio.

## Testes e implantação

Execute pnpm test para validar a API e o MCP com serviços simulados. Os testes
também podem rodar sem dependências do aplicativo com Node.js 22.16 ou posterior:

    node --import ./scripts/mcp-register-imports.mjs --test ./scripts/mcp.test.mjs ./scripts/rest.test.mjs

Para publicar, importe na Vercel a branch que contém a API e selecione Next.js e
Node.js 22.x. Configure as variáveis da seção acima, implante e consulte
/api/v1/models usando o token da implantação. Se também quiser o conector do
ChatGPT, configure o endpoint /mcp conforme [MCP.md](MCP.md).
