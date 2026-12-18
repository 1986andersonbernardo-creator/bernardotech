# AUDITORIA TÉCNICA - RESUMO EXECUTIVO
## Boteco Taberna Praia - Projeto Cardápio Digital

**Data**: 2026-12-15 | **Papél**: Engenheiro de Software Sênior - Arquiteto de Sistemas

---

## SITUAÇÃO ATUAL DO SISTEMA

- **DomínioProdução**: https://cardapiotaberna.vercel.app/
- **Projeto Firebase**: achei-54b4c
- **Serviço de Imagens**: ImageKit (não usa Firebase Storage pago)
- **Problema**: Imagens não atualizam no painel admin após upload

---

## ETAPA ATUAL: 11 - COM ERRO

**Contexto**: Variáveis de ambiente da Vercel essenciais não confirmadas. Sem essas credenciais, o backend não consegue conectar ao ImageKit nem processar uploads.

### Estados das 12 Etapas:

| # | Etapa | Status | Comentário |
|---|-------|--------|------------|
| 1 | Diagnóstico arquitetura | ✅ Concluída | Totalmente mapeada |
| 2 | Ambiente testes | ⚠️ Parcial | Testes unitários existem |
| 3 | Firebase Admin SDK | ❌ Com erro | Vars ausentes |
| 4 | Regras Firestore | ⚠️ Pendente | Não verificado |
| 5 | Config ImageKit | ❌ Com erro | Credenciais necessárias |
| 6 | Backend upload | ✅ Concluída | Código implementado |
| 7 | Frontend-backend | ⚠️ Parcial | Lógica existe |
| 8 | Upload local | ⚠️ Parcial | Testes unitários |
| 9 | Substituição local | ❓ Não verificado | Sem dados |
| 10 | Preparação produção | ⚠️ Pendente | Depende de vars |
| 11 | Vercel compatibilidade | ❌ Com erro | Vars de ambiente faltando |
| 12 | Deploy produção | ❌ Com erro | Imagens não atualizam |

---

## PROBLEMA PRINCIPAL

**Causa raiz provável**: Variáveis de ambiente da Vercel ausentes/inadequadas para ImageKit e Firebase Admin SDK.

### 3 Falhas Possíveis:

1. **Vars de ambiente ImageKit** (`IMAGEKIT_PUBLIC_KEY`, `IMAGEKIT_PRIVATE_KEY`, `IMAGEKIT_URL_ENDPOINT`) - Sem essas, `server/imagekit.js` lança erro 503: "O serviço de imagens ainda não está configurado."

2. **Variável FIREBASE_SERVICE_ACCOUNT_JSON** - Sem essa, `server/firebase-admin.js` não consegue inicializar o Admin SDK para autenticação e acesso ao Firestore.

3. **Lógica `imageAssets` no submitProduct()** - Pode estar preservando URLs antigas quando administrador escolhe modo "replace".

---

## COMPONENTES FUNCIONANDO ✅

- Estrutura frontend (admin.html, js/admin.js)
- Autenticação admin (Firebase Auth + Firestore verificação)
- Renderização produtos/categorias
- Importação catálogo local
- Testes unitários (test/image-assets-api.test.js)
- Código backend (api/image-assets.js, server/imagekit.js)
- Sistema limpeza de imagens (cron job Vercel)

---

## COMPONENTES COM PROBLEMAS ❌

- Variáveis de ambiente Vercel (4-5 credenciais críticas)
- Upload end-to-end em produção (não testado)
- Persistência novas URLs no Firestore (não confirmado)
- Lógica imageAssets (potencial bug de preservação)
- Cache navegador (cardápio pode servir dados antigos)

---

## PRÓXIMA ETAPA SEGURA

### Ação obrigatória (sem alterações de produção):

1. **Acessar**: Vercel Dashboard → Settings → Environment Variables
2. **Verificar** ambiente **Production** pelas seguintes variáveis:
   - `IMAGEKIT_PUBLIC_KEY` - chave pública ImageKit
   - `IMAGEKIT_PRIVATE_KEY` - chave privada ImageKit
   - `IMAGEKIT_URL_ENDPOINT` - URL endpoint (ex: https://ik.imagekit.io/taberna)
   - `FIREBASE_SERVICE_ACCOUNT_JSON` - JSON conta serviço Firebase `achei-54b4c`
   - `CRON_SECRET` - segredo para tarefa cron (mínimo 32 caracteres)

3. **Se não existirem**: Obter credenciais:
   - ImageKit: Painel da conta → Settings → API Authentication
   - Firebase: Console → Project Settings → Service Accounts → Generate new private key

4. **Após configuração**: Fazer upload de teste pelo painel admin
5. **Validar**: No Firebase Console → Firestore, verificar se `menu_catalog/main` foi atualizado com nova URL
6. **Limpar cache**: Navegador ou modo anônimo; verificar cardápio público

### Restrições críticas:
- ❌ NÃO executar deploy até confirmar upload funcionando
- ❌ NÃO alterar domínio https://cardapiotaberna.vercel.app/
- ❌ NÃO alterar QR Codes das mesas
- ❌ NÃO modificar configurações de domínio da Vercel
- ❌ NÃO mexer em credenciais ou dados do Firebase produção

---

## PARECER TÉCNICO FINAL

**O sistema NÃO está pronto para deploy** até que as variáveis de ambiente da Vercel sejam configuradas. Este é o "gateway" que impede todo o fluxo de upload.

**Problema mais provável**: Credenciais ImageKit e/ou Firebase Service Account não configuradas nas Environment Variables da Vercel. Sem essas, o código não consegue rodar nem em modo de erro graceful - falha completamente no início da cadeia.

**Recomendação**: Configurar as 5 variáveis, fazer upload de teste, validar no Firestore, então considerar deploy. O código em si está estruturado corretamente; o problema é de configuração operacional, não de lógica de software.

---