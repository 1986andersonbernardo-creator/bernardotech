# Painel administrativo da Taberna Praia

O cardápio público continua na raiz `/`. O painel fica em `/admin.html`, dentro do mesmo projeto. Não é preciso criar domínio, alterar DNS ou configurar redirecionamentos.

## Conectar ao projeto Firebase existente

1. No Firebase Console, abra o projeto existente `achei-54b4c` e confirme ou registre um app Web para este site.
2. Copie o objeto de configuração do app Web para `js/firebase-config.js`. São identificadores públicos do app; não use chave de conta de serviço nem credenciais privadas nesse arquivo.
3. Em Authentication, ative o provedor **E-mail/senha** e crie a conta do proprietário. Não há fluxo de cadastro no painel.
4. Confirme que o Cloud Firestore está ativo no banco padrão `(default)` e crie o documento `menu_admins/{UID_DO_PROPRIETARIO}` com o campo booleano `enabled` igual a `true`.
5. Copie o conteúdo de `firebase/firestore.rules` para as regras do Cloud Firestore e publique as regras.
6. Confirme que o Cloud Storage está ativo no projeto, copie `firebase/storage.rules` para as regras do Storage e publique-as. O primeiro salvamento de regras que consultam Firestore pode pedir autorização para conectar os dois serviços.
7. Abra `/admin.html`, entre com a conta do proprietário e clique em **Importar catálogo atual** uma única vez.

O app usa os SDKs web modulares do Firebase pelo CDN oficial, sem etapa de build. Se os serviços ainda não estiverem ativados no projeto existente, eles precisam ser habilitados antes de usar o painel.

## Uso

- Produtos podem ser criados, editados, excluídos, ocultados, reativados e reordenados.
- Preços simples, meia/inteira e variações são mantidos no formato usado pelo cardápio atual.
- Fotos podem ser acrescentadas, substituídas ou removidas individualmente. Um arquivo do Storage só é excluído quando nenhum outro produto ainda o utiliza; imagens locais do projeto apenas deixam de ser associadas ao produto. São aceitos JPG, PNG e WebP até 10 MB por arquivo.
- Categorias podem ser criadas, renomeadas, ocultadas, reativadas e reordenadas. Uma categoria com produtos não pode ser excluída antes de mover ou excluir esses produtos.
- O cardápio público escuta atualizações do Firestore e recarrega os dados quando há alterações. Se Firebase estiver indisponível, usa a cópia JSON local até a conexão voltar.
- Na tela de login, **Esqueci minha senha** envia as instruções de recuperação para o e-mail informado.

## Plano e armazenamento de imagens

Cloud Storage for Firebase requer o plano Blaze com uma conta de faturamento vinculada desde 3 de fevereiro de 2026. O Google Cloud Storage pode ter faixas de uso sem custo dependendo do bucket e da região, mas o plano é pay-as-you-go. Confirme a configuração e os alertas de orçamento do projeto existente antes de habilitar uploads. [Requisitos atuais do Firebase Storage](https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024)

## QR Code e publicação

A URL que você informou para o QR Code é `https://cardapiotaberna.vercel.app/`, com rota `/`. O painel adiciona somente `/admin.html`; não substitui a raiz. O projeto Vercel vinculado localmente aparece como `inst.cameras`, portanto confirme no painel da Vercel que `cardapiotaberna.vercel.app` está associado a esse projeto antes de publicar. Nenhum domínio, DNS ou arquivo de configuração da Vercel foi alterado.

Depois de confirmar o vínculo, publique a raiz atual do projeto no mesmo projeto Vercel. Mantenha `index.html` na raiz e não adicione redirects ou rewrites para o cardápio.
