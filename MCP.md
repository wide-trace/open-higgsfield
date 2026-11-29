# OpenHiggsfield MCP

O endpoint Next.js /mcp usa Streamable HTTP com JSON-RPC. É stateless e negocia
as versões MCP 2026-07-28, 2025-11-25, 2025-06-18 e 2025-03-26. A geração reutiliza o catálogo,
os padrões e o mapeamento do estúdio. O envio retorna o identificador do job e a
consulta retorna o resultado quando o processamento termina.

| Ferramenta | Uso |
| --- | --- |
| list_models | Lista modelos por tipo ou retorna configurações e entradas de um modelo específico. |
| generate_image, generate_video | Envia o prompt e as mídias ao Higgsfield com o modelo solicitado. Requer confirm=true após autorização do usuário. |
| get_generation_status | Consulta status e URLs de resultado pelo requestId. |
| upload_file | Recebe um anexo do ChatGPT pelos parâmetros de arquivo. Limite de 20 MB no download. |
| upload_base64 | Envia JPEG, PNG, GIF, WebP, MP4 ou WAV em base64. Limite de 3 MB antes da codificação. |

O armazenamento de mídias usa Vercel Blob público, para que o Higgsfield consiga
ler os arquivos. Os links permitem acesso a quem os possuir. A ferramenta de
upload deve ser chamada apenas com arquivos que o usuário autorizou a armazenar
dessa forma.

## Testes sem créditos

Com Node.js 22.16 ou posterior, execute:

    pnpm install --frozen-lockfile
    pnpm test
    pnpm exec tsc --noEmit
    pnpm build

Os testes podem rodar sem instalar as dependências do aplicativo:

    node --import ./scripts/mcp-register-imports.mjs --test ./scripts/mcp.test.mjs

A suíte verifica o transporte, a autenticação usando chaves efêmeras, o catálogo,
o envio, a consulta e os uploads por meio de respostas simuladas. Nenhuma variável
real de credenciais é usada.

## Publicar a branch no fork

Se você recebeu o pacote com o bundle Git, extraia os arquivos e execute:

    git clone --branch mcp/streamable-http open-higgsfield-mcp.bundle open-higgsfield
    cd open-higgsfield
    git remote set-url origin https://github.com/SEU_USUARIO/open-higgsfield.git
    git push -u origin mcp/streamable-http

Crie o [fork no GitHub](https://github.com/wide-trace/open-higgsfield/fork) antes
do push. O bundle contém os commits originais e o commit do MCP.

## Vercel e OAuth

1. Importe o fork na Vercel como um projeto Next.js e escolha a branch com o MCP.
   Use Node.js 22.x. Defina um domínio HTTPS estável e acessível pelo ChatGPT.
2. No provedor OAuth, crie uma API cuja audiência seja a URL do MCP exata,
   por exemplo https://seu-dominio.vercel.app/mcp. Configure access tokens JWT
   RS256, o escopo higgsfield:use e Authorization Code com PKCE. Cadastre o
   cliente e o callback exibido pelo ChatGPT, ou habilite DCR/CIMD se o provedor
   e o fluxo escolhido oferecerem suporte. Configure o provedor para receber
   o parâmetro resource e usá-lo como audiência. No Auth0, essa opção chama-se
   Resource Parameter Compatibility Profile.
3. Em Settings → Environment Variables, configure as variáveis abaixo para o
   ambiente apropriado. Faça um novo deploy após alterações.

| Variável | Valor |
| --- | --- |
| MCP_PUBLIC_URL | URL HTTPS completa e permanente terminada em /mcp. |
| MCP_OAUTH_ISSUER | Issuer literal anunciado pelo provedor. |
| MCP_OAUTH_JWKS_URL | URL HTTPS do documento JWKS no mesmo domínio do issuer. |
| MCP_OWNER_SUB | Identificador sub do usuário autorizado a usar a conta Higgsfield. |
| HF_API_BASE_URL | https://api.higgsfield.ai, origem da API de geração do Higgsfield. |
| HF_API_KEY | Par completo id:secret do Higgsfield. |
| MCP_ENABLE_GENERATION | Mantenha false para homologação. Altere para true quando autorizar geração real com créditos. |
| MCP_BLOB_READ_WRITE_TOKEN | Token de um Blob Store público dedicado ao MCP. |
| MCP_MEDIA_HOSTS | Lista separada por vírgulas dos hostnames dos URLs de mídia permitidos, incluindo o hostname do Blob do MCP. |
| MCP_FILE_DOWNLOAD_HOSTS | Lista separada por vírgulas dos hostnames HTTPS confiáveis de download de anexos. Configure os domínios efetivamente usados pela sua integração ChatGPT. |

O token OPEN_HIGGSFIELD_READ_WRITE_TOKEN atende à rota de uploads do estúdio.
Deixe essa variável vazia numa implantação pública dedicada ao MCP. A rota
original do estúdio permite upload sem autenticação quando o token dela está
configurado.

4. Abra /.well-known/oauth-protected-resource/mcp e confira a audiência e o
   issuer. Uma chamada anônima a /mcp deve responder 401 com
   WWW-Authenticate informando o endereço de descoberta.
5. No ChatGPT web, abra Plugins → Adicionar servidor MCP personalizado.
   Informe o endpoint /mcp, selecione OAuth e conclua a autorização com o
   usuário configurado em MCP_OWNER_SUB. Teste list_models primeiro.
6. Em homologação, verifique também que as ferramentas de geração recusam o envio
   com MCP_ENABLE_GENERATION=false. Ative geração real somente após autorização.

Referências

- [Conectar um MCP ao ChatGPT](https://developers.openai.com/api/docs/guides/custom-mcp-server)
- [Autenticação de servidores MCP no ChatGPT](https://developers.openai.com/plugins/build/auth)
- [Compatibilidade do parâmetro resource no Auth0](https://support.auth0.com/center/s/article/mcp-audience-error-with-auth0)
- [Uploads no Vercel Blob](https://vercel.com/docs/vercel-blob/server-upload)
- [API do Higgsfield](https://docs.higgsfield.ai/docs)
