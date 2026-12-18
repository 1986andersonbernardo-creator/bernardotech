## PIKA — DIAGNÓSTICO DE PRODUÇÃO (Relatório Final)

### Contexto
Administrador tenta fazer upload de imagens que funcionam localmente, mas não atualizam no painel publicado. Já estão na Vercel: FIREBASE_ADMIN_JSON (Production/Preview), CRON_SECRET, IMAGEKIT_PUBLIC_KEY, IMAGEKIT_PRIVATE_KEY, IMAGEKIT_URL_ENDPOINT. FIREBASE_SERVICE_ACCOUNT_JSON ainda não confirmado.

### Evidências Encontradas

1. **server/firebase-admin.js:19** — O código usa `process.env.FIREBASE_ADMIN_JSON || process.env.FIREBASE_SERVICE_ACCOUNT_JSON`. Se FIREBASE_ADMIN_JSON estiver preenchido mas inválido, o SDK falha calado em produção.

2. **server/imagekit.js:14-19** — As 3 variáveis ImageKit estão corretas e esperadas. Código local e remote usam mesma lógica.

3. **server/firebase-admin.js:28-37** — O JSON é parseado e validadado quanto a `project_id`, `client_email`, `private_key`. Se qualquer um estiver faltando, lança erro 503 "A credencial do servidor Firebase é inválida."

4. **api/image-assets.js:205** — Retorna `jsonResponse(response, 201, asset)` onde `asset` vem do `uploadImageKit()` que retorna `{url, fileId, mimeType, size}` — compatível com o esperado pelo admin.js (linhas 841-845).

5. **admin.js:841-845** — Espera explicitamente `result.url` e `result.fileId` no retorno JSON da API. O formato corresponde exatamente ao que o ImageKit retorna.

### Causa Mais Provável

**Divergência de inicialização Firebase entre ambientes**. O código na Vercel Production usa `FIREBASE_ADMIN_JSON` como variável prioritária (linha 19 do firebase-admin.js). Se essa variável tiver:
- JSON malformado
- `project_id` diferente do projeto `achei-54b4c`
- `client_email` sem permissão de leitura/escrita em `menu_catalog`
- `private_key` corrompida

Então o Admin SDK falha silenciosamente após a inicialização, o upload proceed (conexão OK com ImageKit) mas a gravação no Firestore falha sem erro aparente ao usuário. O upload "funciona" localmente porque as variáveis locais estão corretas.

A variável `FIREBASE_SERVICE_ACCOUNT_JSON` existe como fallback, mas nunca é usada enquanto `FIREBASE_ADMIN_JSON` tiver valor (devido ao `||`).

### Evidências contra outras hipóteses
- ✅ Formato de resposta compatível (admin.js espera url/fileId, api/image-assets.js entrega url/fileId)
- ✅ Variáveis ImageKit configuradas e código idêntico local/remote
- ❌ Regras Firestore poderiam bloquear, mas o upload registra solicitação pendente em `menu_image_cleanups` — se esse documento for criado, regras estão permitindo escrita administrativa
- ❌ Cache navegador explicaria cardápio não atualizar, mas o problema é no painel admin, não apenas no público

### Testes Necessários (somente leitura/verificação)

1. **Acessar logs de produção da Vercel**: Functions → Logs. Buscar por:
   - `"Firebase auth diagnostic"` com `stage: "missing_environment_variable"` ou `json_parse_error`
   - `"Could not initialize Firebase Admin"` 
   - Erro 503 no `api/image-assets`

2. **Verificar se FIREBASE_ADMIN_JSON tem projeto correto**: Comparar `project_id` no valor da variável vs `achei-54b4c`. Se diferente, essa é a causa.

3. **Testar troca de variável**: Temporariamente remover FIREBASE_ADMIN_JSON e verificar se o sistema passa a usar FIREBASE_SERVICE_ACCOUNT_JSON (se esta estiver correta). Isso confirmaria a hipótese de divergência.

4. **Verificar documento `menu_admins`**: No Firebase Console Firestore, confirmar que existe documento `menu_admins/{UID_ADMIN}` com `enabled: true` para o usuário administrador publicado.

5. **Tentar upload com modo anônimo/limpeza de cache**: Confirmar se o problema persiste em sessão limpa.

### Arquivos Envolvidos
- `server/firebase-admin.js` — Inicialização do Admin SDK, priorização de variáveis (linha 19)
- `server/imagekit.js` — Configuração e validação ImageKit (linhas 14-19)
- `api/image-assets.js` — Handler de upload e resposta (linha 205)
- `js/admin.js` — Upload front-end e expected response (linhas 830-845)

### Recomendação Imediata
Verificar os logs de produção da Vercel em busca de erros de inicialização do Firebase Admin SDK. Se encontrar erros de `project_id`, `client_email` ou `private_key` no `FIREBASE_ADMIN_JSON`, essa é a causa raiz. Caso contrário, testar a variável `FIREBASE_SERVICE_ACCOUNT_JSON` como alternativa ativa.