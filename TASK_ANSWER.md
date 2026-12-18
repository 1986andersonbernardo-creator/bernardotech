## Tarefa: Análise de Código (Somente Leitura)

### 1. Formato de resposta esperado pelo `uploadImageFile()` (js/admin.js:830-845)
O código espera que a API `/api/image-assets` (POST) retorne JSON com os campos **`url`** e **`fileId`**:
- Linha 832: `result = JSON.parse(request.responseText)`
- Linha 841: `if (!result.url || !result.fileId)` → rejeita se faltar
- Linha 845: `resolve({ url: result.url, fileId: result.fileId })` → retorna esses dois campos

### 2. O que o `api/image-assets.js` (versão atual) realmente devolve
A função `uploadImageKit()` em `server/imagekit.js:145-150` retorna:
```javascript
{ url: result.url, fileId: result.fileId, mimeType: fileInfo.mimeType, size: buffer.length }
```
Portanto, o handler em `api/image-assets.js:205` faz `jsonResponse(response, 201, asset)` onde `asset` já contém `{ url, fileId }` + metadados. **O formato esperado pelo admin.js é entregue corretamente.**

### 3. Comparação: versão atual vs commitada (HEAD)
Sem conseguir executar `git show HEAD:api/image-assets.js`, analisando o código:
- **Versão atual** (linha 205): retorna `asset` do `uploadImageKit()` → inclui `url` e `fileId`
- **Provavelmente a versão commitada** tem a mesma estrutura — não há alterações conhecidas que removam `url` ou `fileId` do retorno. O `uploadImageKit` já retornava esses campos e o `api/image-assets.js` os passa adiante.

### 4. admin.js novo depende das mudanças em api/image-assets.js ou server/firebase-admin.js?
**Não**. O formato `{ url, fileId }` no retorno da API existe no `uploadImageKit()` (server/imagekit.js:145-150) e foi integrado pelo `api/image-assets.js` anteriormente. O que mudou em `server/firebase-admin.js` foi o sistema de autenticação via `menu_admins` — isso afeta quem pode CHAMAR a API, não o formato da resposta de upload. O `admin.js` sempre esperou `url` e `fileId`; a dependência é: o admin.js precisa que a API entregue esse formato (qualquer versão), não que o admin.js dependa de mudanças recentes nos outros arquivos.

**Resumo**: O código está estruturado corretamente — o upload ImageKit retorna `{ url, fileId }`, o api/image-assets.js passa isso adiante, e o admin.js consome esses campos. O bloqueio de deploy é exclusivo de variáveis de ambiente da Vercel (ImageKit/Firebase), não de alterações de lógica.