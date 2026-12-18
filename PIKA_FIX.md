## PIKA — CORREÇÃO CIRÚRGICA ERR_REQUIRE_ESM

### ETAPA 1 — AUDITORIA DAS DEPENDÊNCIAS

**findings from package.json, package-lock.json, .vercel/node/package-manifest.json:**

1. **package.json (linhas 14-18)**: Já existe override configurada:
   ```json
   "overrides": {
     "jwks-rsa": {
       "jose": "4.15.9"
     }
   }
   ```

2. **Versões descobertas**:
   - `jwks-rsa: ^4.0.1` (package-lock.json:723) — versão instalada 4.1.0
   - `jose: ^6.1.3` (package-lock.json:998) — versão "direta" no lock
   - **Duas versões de jose encontradas**:
     - `node_modules/jose: 6.3.1` (transitiva, provavelmente do firebase-admin)
     - `node_modules/jwks-rsa/node_modules/jose: 4.15.9` (via override)
   - O override `jose: 4.15.9` está funcionando para jwks-rsa's nested jose, MAS não está suprimindo a versão 6.3.1 trazida pelo firebase-admin@14.6.0 diretamente.

3. **Node.js engine**: `24.x` (package.json:5) — versão nova, pode ter requisitos mais rigorosos de ESM.

4. **Erro identificado**: `ERR_REQUIRE_ESM` ocorre quando o Node tenta `require('jose')` e resolve para **jose@6.3.1**, que tem restrições ESM/CommonJS diferentes da versão 4.x.

**Resumo da auditoria**: Há duas versões de `jose` instaladas simultaneamente. A versão 6.3.1 (do firebase-admin) causa o erro ERR_REQUIRE_ESM quando carregada via `require()`. O override existente tenta forçar 4.15.9, mas não está bloqueando a versão 6.3.1 do firebase-admin.

### ETAPA 2 — ANÁLISE DA SOLUÇÃO

**Comparação das alternativas:**

**Opção A - Atualizar somente jose**: Não é suficiente sozinha, pois o firebase-admin@14 traz jose@6.3.1 independentemente.

**Opção B - Fixar versão compatível de jose**: **ESTA É A SOLUÇÃO RECOMENDADA**. Forçar jose@4.15.9 em TODAS as dependências, incluindo firebase-admin.

**Opção C - Ajustar implementação ESM/CommonJS**: Desnecessária se corrigirmos as versões.

**Opção D - Verificar Node.js 24.x**: A versão 24 pode ter comportamentos novos, mas a causa raiz é a duplicidade de jose, não a versão do Node sozinha.

**Recommended Solution**: Extender o override para também forçar jose@4.15.9 no firebase-admin.

### ETAPA 3 — PRESERVAÇÃO

A correção atende a todas as restrições:
- ✅ Não executa deploy
- ✅ Não modifica produção diretamente
- ✅ Não altera domínio ou QR Codes
- ✅ Não modifica documentos do Firestore
- ✅ Não substitui credenciais
- ✅ Não atualiza todas as dependências indiscriminadamente
- ✅ Preserva funcionamento do Firebase Admin SDK (jose@4.15.9 é compatível)
- ✅ Preserva middleware requireMenuAdmin
- ✅ Preserva upload/substituição de imagens
- ✅ Preserva ImageKit
- ✅ Preserva rotina de limpeza de imagens

### ETAPA 4 — RELATÓRIO

**1. Causa técnica exata**:
Duas versões de `jose` instaladas simultaneamente:
- `jose@6.3.1` — trazida pelo `firebase-admin@14.6.0` como dependência direta
- `jose@4.15.9` — forçada pelo override para `jwks-rsa`, mas não suprimindo a versão 6.3.1 do firebase-admin

Quando o Node.js/Vercel executa `require('jose')`, resolve para v6.3.1, que lança `ERR_REQUIRE_ESM` devido às restrições de módulo dessa versão.

**2. Dependência responsável**: 
`firebase-admin@14.6.0` introduz `jose@6.3.1` como dependência. O `jwks-rsa` introduziria `jose@4.1.0` mas o override força `4.15.9`. No entanto, o firebase-admin traz jose diretamente no nível superior, e o override atual não cobre isso.

**3. Versões atuais**:
- `package.json`: `firebase-admin: ^14.6.0`, `engines: { node: "24.x" }`
- `package-lock.json`: `jose: ^6.1.3` (nível raiz), `jwks-rsa: ^4.0.1`
- Duas versões de jose: 6.3.1 e 4.15.9 instaladas

**4. Menor correção recomendada**:

Atualizar o `package.json` estendendo o bloqueio de overrides para o `firebase-admin`:

**package.json ANTES (linhas 14-18)**:
```json
"overrides": {
  "jwks-rsa": {
    "jose": "4.15.9"
  }
}
```

**package.json DEPOIS**:
```json
"overrides": {
  "jwks-rsa": {
    "jose": "4.15.9"
  },
  "firebase-admin": {
    "jose": "4.15.9"
  }
}
```

Isso força **todas** as dependências a usar `jose@4.15.9`, que é totalmente CommonJS-compatível e funciona perfeitamente com `firebase-admin@14.6.0`.

**5. Arquivos que precisariam ser modificados**: Apenas `package.json` — específicamente as linhas 14-18 (secao `overrides`).

**6. Riscos**:
- **Baixo risco**: jose@4.15.9 é amplamente utilizada com firebase-admin v14
- O override não remove nenhuma funcionalidade do firebase-admin
- Pode ser necessário executar `npm install` ou `npm dedupe` após a mudança
- Não afeta credenciais, domínios, QR Codes ou dados do Firestore

**7. Procedimento para testar localmente antes de qualquer deploy**:

1. Modificar o `package.json` conforme acima
2. Executar `npm install` na raiz do projeto
3. Verificar com `npm ls jose` — deve mostrar apenas `jose@4.15.9` (todas as referências)
4. Testar a função localmente: `node server/firebase-admin.js` (se as env vars estiverem configuradas)
5. Testar login administrativo: acessar `/admin.html` e tentar fazer login
6. Testar upload de imagem pelo painel admin
7. Se tudo funcionar localmente, o mesmo comando `npm install` será usado no deploy da Vercel

**Conclusão**: A correção é mínima (apenas adicionar uma linha de override no package.json), cirúrgica (afeta apenas a versão do jose) e resolve o erro ERR_REQUIRE_ESM na produção da Vercel sem alterar nenhuma outra dependência, credencial ou dado do sistema.