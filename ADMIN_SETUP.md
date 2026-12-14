# Painel administrativo da Taberna Praia

O cardápio público continua na raiz `/`. O painel fica em `/admin.html`, dentro do mesmo projeto. A API fica no mesmo domínio em `/api/image-assets`; não é preciso criar domínio, alterar DNS ou configurar redirecionamentos.

## Conectar ao projeto Firebase existente

1. No Firebase Console, abra o projeto existente `achei-54b4c` e confirme ou registre um app Web para este site.
2. Copie o objeto de configuração do app Web para `js/firebase-config.js`. São identificadores públicos do app; não use chave de conta de serviço nem credenciais privadas nesse arquivo.
3. Em Authentication, ative o provedor **E-mail/senha** e crie a conta do proprietário. Não há fluxo de cadastro no painel.
4. Confirme que o Cloud Firestore está ativo no banco padrão `(default)` e crie o documento `menu_admins/{UID_DO_PROPRIETARIO}` com o campo booleano `enabled` igual a `true`.
5. Revise e publique primeiro as regras de `firebase/firestore.rules`, preservando o restante das regras atuais. A extensão permite o campo interno `imageCleanupLocks` no documento do catálogo sem permitir que clientes o alterem e bloqueia atualizações de clientes enquanto o bloqueio estiver ativo. A coleção `menu_image_cleanups` permanece negada aos clientes; somente Firebase Admin a acessa.
6. No ImageKit, obtenha a chave pública, a chave privada e o URL endpoint da conta que armazenará as imagens.
7. Prepare uma credencial de conta de serviço do projeto Firebase existente para o Firebase Admin SDK. Ela precisa validar usuários e ler/atualizar `menu_catalog` e a coleção interna `menu_image_cleanups`; conceda somente as permissões necessárias e não use uma credencial com Owner/Editor. Proteja o arquivo JSON e não o adicione ao repositório.
8. No projeto Vercel já vinculado, abra **Settings → Environment Variables** e configure no ambiente **Production**:
   - `IMAGEKIT_PUBLIC_KEY`: chave pública do ImageKit.
   - `IMAGEKIT_PRIVATE_KEY`: chave privada do ImageKit; mantenha-a como segredo.
   - `IMAGEKIT_URL_ENDPOINT`: URL endpoint da conta ImageKit.
   - `FIREBASE_SERVICE_ACCOUNT_JSON`: conteúdo JSON da conta de serviço do Firebase, em uma única variável protegida.
   - `CRON_SECRET`: segredo aleatório forte com pelo menos 32 caracteres para autorizar a tarefa agendada da Vercel.
   - `IMAGEKIT_DELETE_RETENTION_DAYS`: prazo de retenção em dias, de `1` a `365`; o padrão é `30` dias.

   Configure também **Preview** se for testar deployments de pré-visualização. Não coloque esses valores em arquivos públicos, no GitHub ou no JavaScript do navegador. Os valores precisam ser fornecidos pelo proprietário; nenhum segredo é incluído no código.
9. Depois de publicar as regras revisadas e configurar as variáveis, faça primeiro uma implantação de pré-visualização na Vercel e valide o painel e a API antes de promover qualquer alteração a Production. Abra `/admin.html` e entre com a conta do proprietário. Se o Firestore ainda não tiver catálogo, clique em **Importar catálogo atual**. A importação usa transação e só cria o catálogo se ele ainda não existir; não substitui dados online.

O front-end usa os SDKs web modulares do Firebase pelo CDN oficial. A função da Vercel usa Node.js e as dependências declaradas no projeto. O novo fluxo de upload não usa Firebase Storage. Mantenha o bucket, as regras e os arquivos antigos de Storage intactos enquanto houver URLs antigas referenciadas no catálogo.

## Uso

- Produtos podem ser criados, editados, excluídos, ocultados, reativados e reordenados.
- Preços simples, meia/inteira e variações são mantidos no formato usado pelo cardápio atual.
- Fotos podem ser acrescentadas, substituídas ou removidas individualmente. O painel mostra pré-visualização e progresso do envio e impede salvamentos repetidos. A API exige um token Firebase válido e autorização `enabled: true`, valida o conteúdo da imagem e envia ao ImageKit. São aceitos JPG/JPEG, PNG e WebP até 10 MB por arquivo.
- URLs antigas de Firebase Storage e imagens locais continuam válidas e nunca são excluídas por este fluxo. Para novos arquivos ImageKit, `image` e `images` continuam guardando URLs compatíveis com o cardápio; `imageAssets` guarda os `fileId`. Ao remover ou substituir fotos, o painel registra uma solicitação pendente na coleção privada `menu_image_cleanups`; não há exclusão imediata.
- A tarefa Vercel `/api/cleanup-image-assets` roda diariamente às 03:00 UTC e processa no máximo uma exclusão confirmada por execução. Depois do prazo de retenção, ela verifica novamente o catálogo e instala um bloqueio transacional antes de pedir a exclusão ao ImageKit. As regras do Firestore bloqueiam gravações de clientes durante o bloqueio ativo; o painel também impede reintroduzir a imagem. Se houver referência, erro ou dúvida, a exclusão não ocorre; a solicitação permanece registrada para nova verificação. Se a atualização do catálogo falhar após a solicitação ser registrada, a verificação posterior cancela a limpeza enquanto a imagem continuar referenciada.
- Categorias podem ser criadas, renomeadas, ocultadas, reativadas e reordenadas. Uma categoria com produtos não pode ser excluída antes de mover ou excluir esses produtos.
- O Firestore é a fonte do catálogo quando conectado: o painel e o cardápio público acompanham as atualizações em tempo real. As alterações do painel são gravadas em transação para usar o catálogo mais recente e evitar sobrescrever edições simultâneas. Qualquer integração futura que altere o catálogo deve respeitar `imageCleanupLocks` e não contornar essas transações. Os dados JSON locais servem como fallback se o Firebase estiver indisponível.
- Na tela de login, **Esqueci minha senha** envia as instruções de recuperação para o e-mail informado.

## Credenciais e armazenamento

As credenciais ImageKit, Firebase Admin e Cron existem somente nas variáveis de ambiente da Vercel. A chave privada ImageKit, o JSON da conta de serviço e `CRON_SECRET` nunca devem ser copiados para arquivos do site. `IMAGEKIT_DELETE_RETENTION_DAYS` é aplicado ao registrar cada solicitação; mudar a variável não recalcula automaticamente solicitações pendentes. Confirme os limites e custos do plano ImageKit da conta antes de habilitar uploads em produção. Uma alteração nas variáveis exige uma nova implantação para as funções Vercel recebê-las.

O Firebase Storage pode continuar hospedando imagens antigas que já estejam referenciadas; o novo fluxo não grava nem apaga arquivos nele. Não remova o bucket ou as regras antigas sem antes confirmar que nenhum produto ainda depende dessas URLs.

## QR Code e publicação

O domínio e os QR Codes permanecem em `https://cardapiotaberna.vercel.app/`; o painel segue em `/admin.html`, a API em `/api/image-assets` e a limpeza agendada em `/api/cleanup-image-assets`. Não crie domínio, redirect ou rewrite novo. Para desenvolvimento local, use `vercel dev` depois de configurar as variáveis em `.env.local`; esse arquivo é ignorado pelo Git.
