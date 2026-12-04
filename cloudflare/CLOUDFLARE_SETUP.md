# ☁️ Configuração do Banco de Dados na Cloudflare (Workers + D1)

Este guia configura o banco de dados global **Cloudflare D1** + **Cloudflare Workers** para o site hospedado no GitHub Pages (`top10cargas.com`), permitindo que **todos os usuários e solicitações criados em qualquer celular ou computador apareçam automaticamente no Painel Admin**.

---

## Passo 1 — Criar o Banco D1 e Publicar o Worker (5 minutos)

Você precisa ter o Node.js instalado e uma conta gratuita na Cloudflare (**https://dash.cloudflare.com**).

1. Entre na pasta `cloudflare`:
   ```bash
   cd cloudflare
   npm install
   ```

2. Faça login na sua conta Cloudflare:
   ```bash
   npx wrangler login
   ```

3. Crie o banco de dados D1:
   ```bash
   npx wrangler d1 create top10cargas-db
   ```
   O comando vai mostrar um bloco parecido com:
   ```toml
   database_id = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
   ```

4. Abra `cloudflare/wrangler.toml` e substitua `COLE_AQUI_O_DATABASE_ID` pelo `database_id` gerado.

5. Crie as tabelas no banco D1 remoto:
   ```bash
   npm run db:init
   ```
   *(Obs: o Worker também executa `CREATE TABLE IF NOT EXISTS` automaticamente na primeira requisição.)*

6. Publique o Worker:
   ```bash
   npm run deploy
   ```
   A Cloudflare exibirá a URL do seu Worker, por exemplo:
   `https://top10cargas-api.SEU-SUBDOMINIO.workers.dev`

---

## Passo 2 — Conectar o Site no GitHub ao Worker Cloudflare

> ⚠️ **Importante:** Não basta configurar a URL apenas no botão "Servidor" do Painel Admin (isso salva apenas no seu navegador). Para que **todos os clientes** enviem contas e cotações para a Cloudflare, a URL precisa estar no arquivo **`js/config.js`**!

1. Abra **`js/config.js`** na raiz do projeto e coloque a URL do Worker:
   ```javascript
   window.TOP10_SERVER_CONFIG = {
     serverUrl: "https://top10cargas-api.SEU-SUBDOMINIO.workers.dev/api"
   };
   ```

   *(Alternativa com domínio próprio: se o domínio `top10cargas.com` já usa DNS da Cloudflare com Proxy laranja ativado, você pode adicionar uma Rota em **Workers & Pages → top10cargas-api → Settings → Triggers → Routes**: `top10cargas.com/api/*`. Assim, `https://top10cargas.com/api` funciona automaticamente sem precisar editar `js/config.js`!)*

2. Envie as alterações para o GitHub:
   ```bash
   git add -A
   git commit -m "feat: migrar banco de dados para Cloudflare Workers + D1"
   git push origin main
   ```

---

## Passo 3 — Como Verificar

1. Abra **`https://top10cargas.com/api/health`** (ou a URL `workers.dev/api/health`) — deve retornar JSON com `"status": "online"` e `"database": "Cloudflare D1"`.
2. Cadastre um cliente ou envie uma cotação em **outro dispositivo / aba anônima**.
3. Entre no **Painel Admin** (`top10cargas@hotmail.com`) e verifique:
   - O indicador verde **Cloudflare DB Conectado** no topo do painel.
   - As abas **Análises Pendentes** e **Gestão de Usuários** mostrarão todas as contas e solicitações em tempo real.
