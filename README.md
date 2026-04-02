# Projeto Zap Web - Backup de Conversas

Painel web para backup de mensagens recebidas no WhatsApp com `@whiskeysockets/baileys`.

## Funcionalidades

- Lista de contatos que enviaram mensagens recentemente.
- Abertura de conversa para ver historico completo salvo.
- Mensagens recebidas e enviadas com render em lados opostos no chat.
- Visualizacao de texto, foto, audio, figurinha e video.
- Deteccao de mensagens editadas (com marcacao de edicao no historico).
- Download e armazenamento local de midias.
- Atualizacao em tempo real da interface via Socket.IO.

## Estrutura de dados

- `data/messages.json`: banco local das conversas.
- `data/media/`: arquivos de midia baixados.

## Requisitos

- Node.js 18+
- NPM

## Instalar

```bash
npm install
```

## Configurar

1. Copie o arquivo de ambiente:

```powershell
Copy-Item .env.example .env
```

2. Variaveis principais:

- `PORT`: porta do painel web
- `SESSION_FOLDER`: pasta de sessao do WhatsApp
- `RECONNECT_DELAY_MS`: reconexao automatica
- `MAX_MESSAGES_PER_CHAT`: limite por conversa
- `DEBUG`: logs detalhados (`true` ou `false`)

## Rodar

```bash
npm start
```

Acesse:

- `http://localhost:3010`

## Como usar

1. Abra o painel web.
2. Escaneie o QR Code quando aparecer.
3. Aguarde chegarem mensagens no WhatsApp.
4. Clique no contato na coluna da esquerda.
5. Veja o historico com midias no painel da direita.

## Endpoints

- `GET /api/health`: status do servico
- `GET /api/chats`: lista de conversas recentes
- `GET /api/chats/:jid/messages`: mensagens da conversa
- `POST /api/reconnect`: tenta reconectar WhatsApp
- `POST /api/new-login`: limpa sessao e forca novo QR

## Producao (internet)

- Exponha a porta `PORT` no servidor.
- Use proxy reverso com HTTPS (Nginx/Apache/Cloudflare).
- Se precisar novo login, apague `auth_info/` e reinicie.
