# Cardápio Taberna Praia

Site estático em HTML, CSS e JavaScript, sem dependências npm, backend ou etapa de build.

## Dados do cardápio

`data/restaurant.json` é a fonte principal do catálogo. Os itens preservam a ordem da planilha `CARDÁPO ATUAL - TABERNA COM A PRECIFICAÇÃO 5.12.xlsx`; os valores de fórmula foram convertidos em preços finais em reais. Variações com preços diferentes ficam registradas no próprio produto.

`js/restaurant-data.js` é uma cópia de contingência para quando o carregamento do JSON falhar. Mantenha esse arquivo sincronizado com o JSON ao atualizar o catálogo.

## Imagens

As fotos confirmadas estão organizadas por categoria em images/cardapio/ e vinculadas aos produtos em data/restaurant.json. Dez itens do cardápio receberam 34 fotos em galerias, convertidas de HEIC para JPEG e redimensionadas para uso web. A imagem de grupo de bebidas permanece no destaque em images/estabelecimento/bebidas-da-taberna.jpeg. Os arquivos originais em img.cardapio.taberna foram preservados; fotos compostas, repetidas ou sem correspondência segura no catálogo não foram associadas a produtos.

## Visualização local

Sirva a raiz por HTTP, por exemplo:

```sh
python -m http.server 5174
```

Abra `http://localhost:5174/`. Abrir `index.html` com `file://` não funciona porque o catálogo é carregado com `fetch()`.

## Publicação

O site não requer instalação nem build. A configuração local da Vercel serve os arquivos estáticos a partir da raiz. A publicação não é executada automaticamente por este projeto.