# Cardápio Taberna Praia

Cardápio em HTML, CSS e JavaScript, sem build do front-end. A Vercel hospeda os arquivos estáticos e funções Node.js para upload de imagens no ImageKit e limpeza agendada com retenção.

## Dados do cardápio

Com Firebase configurado, o cardápio usa o Cloud Firestore para os dados dos produtos. `data/restaurant.json` é a cópia local de contingência. Para cada produto correspondente pelo `id`, uma lista local de fotos não vazia (`images` ou `image`) pode complementar o catálogo online; os demais dados continuam vindo do Firestore.

Sem Firebase, o cardápio usa `data/restaurant.json`. `js/restaurant-data.js` é a segunda cópia de contingência para quando o carregamento do JSON falhar. Mantenha ambos sincronizados ao atualizar dados ou fotos.

As URLs das imagens continuam nos campos `image` e `images` do produto. Novos uploads também guardam, em `imageAssets`, os pares opcionais `{url, fileId}` usados pelo fluxo de limpeza segura no ImageKit. Produtos antigos sem esse campo permanecem válidos e não são regravados em massa.

## Imagens

As fotos já existentes no projeto continuam em `images/cardapio/` e podem permanecer vinculadas por caminho relativo. Novas fotos enviadas pelo painel usam ImageKit por uma função autenticada da Vercel; o fluxo novo não depende do Firebase Storage. Fotos ImageKit removidas ficam registradas em uma fila privada e só podem ser excluídas após o prazo configurado e novas verificações de referência. Consulte [ADMIN_SETUP.md](./ADMIN_SETUP.md) para configurar as variáveis protegidas.

## Visualização local

Sirva a raiz por HTTP, por exemplo:

```sh
python -m http.server 5174
```

Abra `http://localhost:5174/`. Abrir `index.html` com `file://` não funciona porque o catálogo é carregado com `fetch()`.

## Publicação

O front-end não requer build. A Vercel instala as dependências Node usadas pela função da API e publica a raiz estática. Não adicione credenciais ao repositório; configure-as como variáveis de ambiente da Vercel.