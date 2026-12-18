# Carnaval do Fogo e Paixão — Guia de configuração e deploy

Este site é feito só com HTML, CSS e JavaScript puro (sem build, sem npm, sem framework), usando o **Firebase** como backend (login e banco de dados) e o **Netlify** para hospedar. Não é preciso instalar nada no computador — tudo é feito pelo navegador.

Tempo estimado: 30–45 minutos, feito uma única vez.

## Antes de começar

Você vai precisar de:
- Uma conta Google (para o Firebase).
- Uma conta no [GitHub](https://github.com) (para guardar o código).
- Uma conta no [Netlify](https://netlify.com) (para publicar o site — pode entrar direto com a conta do GitHub).

---

## Parte 1 — Criar o projeto no Firebase

1. Acesse [console.firebase.google.com](https://console.firebase.google.com) e clique em **"Adicionar projeto"**.
2. Dê um nome, por exemplo `carnaval-fogo-e-paixao`. Pode desativar o Google Analytics (não é necessário).
3. Aguarde o projeto ser criado e clique em **"Continuar"**.

### 1.1 — Ativar o login por e-mail e senha

1. No menu lateral, vá em **Build → Authentication**.
2. Clique em **"Get started"** (ou "Vamos lá").
3. Na aba **Sign-in method**, clique em **"Email/Password"**.
4. Ative a primeira opção ("Email/Password") e clique em **Salvar**.

O cadastro não exige confirmação por e-mail — assim que a pessoa cria o login e preenche os dados, já entra direto na área do batuqueiro.

> Dica opcional: em **Authentication → Templates**, você pode personalizar o texto do e-mail de redefinição de senha (trocar para português, adicionar o nome da bateria, etc.).

### 1.2 — Criar o banco de dados (Firestore)

1. No menu lateral, vá em **Build → Firestore Database**.
2. Clique em **"Criar banco de dados"**.
3. Escolha a região mais próxima do Brasil, por exemplo `southamerica-east1 (São Paulo)`.
4. Escolha o modo **"Produção"** (production mode). Não use o modo de teste — as regras corretas serão publicadas no próximo passo.

### 1.3 — Publicar as regras de segurança

O arquivo `firestore.rules` (incluído neste pacote) já contém as regras corretas: qualquer pessoa logada pode ver a lista de batuqueiros e a presença de todos, mas só quem tem permissão marca presença; celular, data de nascimento, os pagamentos individuais e o financeiro de cada carnaval (valor pago, forma de pagamento e isenção) só o dono e a organização leem; só o dono de um cadastro (ou um admin) pode editá-lo; e só admins mexem em edições, posições, ensaios, músicas, preços ou concedem acessos; cada pessoa grava o próprio registro de acesso ao site, que só a organização lê; e a encomenda de pele e adesivo de cada um é lida só pelo dono e pela organização. Uma edição encerrada fica travada até para o admin.

> **Sempre que este arquivo mudar numa atualização do site, republique as regras.** É um passo separado de subir o código no GitHub — se esquecer, o site publica normalmente mas algumas ações passam a dar erro de permissão.

1. No Firestore, vá na aba **"Regras"** (Rules).
2. Apague o conteúdo que estiver lá.
3. Abra o arquivo `firestore.rules` deste pacote, copie todo o conteúdo e cole no editor do Firebase.
4. Clique em **"Publicar"**.

### 1.3b — Ligar o armazenamento de fotos e áudios (necessário só para a WikiBrega)

A WikiBrega guarda fotos e áudios no **Cloud Storage for Firebase**, e ele **exige o plano Blaze** (pague conforme o uso, com cartão cadastrado). Isso não é uma escolha do site: desde setembro de 2024, o Firebase não libera o Storage no plano gratuito Spark. O Blaze mantém uma faixa sem custo, e o uso de um bloco de carnaval cabe dentro dela com folga — o que muda é que passa a existir a possibilidade de conta se algo sair do controle, e é por isso que o teto de gasto abaixo não é opcional.

**Se você não quiser ligar o Blaze**, o resto do site funciona igual: a WikiBrega continua aceitando texto e link (YouTube, Drive, Instagram), só não aceita upload de arquivo.

1. **Firebase Console → ícone de engrenagem → Uso e faturamento → Detalhes e configurações → Modificar plano → Blaze.** Cadastre o cartão.
2. **Defina um orçamento com alerta**, no mesmo lugar ("Definir um orçamento"): coloque um valor baixo (R$ 20, por exemplo) e marque os alertas por e-mail. O alerta avisa; ele **não corta** o serviço sozinho.
3. **Firebase Console → Build → Storage → Começar.** Aceite as regras provisórias (você as substitui no passo seguinte) e escolha a região `southamerica-east1` (São Paulo) se o console oferecer — menos latência para a bateria.
4. **Storage → aba "Regras"**: apague o que estiver lá, cole todo o conteúdo do arquivo **`storage.rules`** deste pacote e clique em **Publicar**.

> **São duas regras diferentes.** `firestore.rules` (passo 1.3) protege o banco; `storage.rules` protege os arquivos. Publicar uma e esquecer a outra é o erro clássico — e o sintoma é "foto não sobe" ou, pior, foto subindo sem limite de tamanho.

> **O que o teto de gasto não cobre.** Orçamento no Google Cloud é aviso, não trava. Se quiser garantia de custo zero, a saída é não ligar o Blaze. Com o Blaze ligado e os limites deste pacote (foto reduzida para 1600px antes de subir, teto de 8 MB por foto e 15 MB por áudio, e só quem tem cadastro no site consegue ler ou escrever), um acervo de alguns milhares de fotos fica dentro da faixa gratuita.

### 1.4 — Criar o app Web e pegar as chaves de configuração

1. Na página inicial do projeto (ícone de engrenagem ⚙️ → **"Configurações do projeto"**), role até **"Seus apps"**.
2. Clique no ícone `</>` (Web).
3. Dê um apelido, por exemplo `site-carnaval`, e clique em **"Registrar app"**. Não é necessário marcar a opção de Firebase Hosting.
4. O Firebase vai mostrar um bloco de código com `const firebaseConfig = { apiKey: "...", ... }`. Copie esses valores.
5. Abra o arquivo `firebase-init.js` deste pacote e substitua os valores de exemplo:

```js
const firebaseConfig = {
  apiKey: "COLE_AQUI_SUA_apiKey",
  authDomain: "COLE_AQUI_SEU_authDomain",
  projectId: "COLE_AQUI_SEU_projectId",
  storageBucket: "COLE_AQUI_SEU_storageBucket",
  messagingSenderId: "COLE_AQUI_SEU_messagingSenderId",
  appId: "COLE_AQUI_SEU_appId",
};
```

pelos valores reais copiados do Firebase. Salve o arquivo. (Essas chaves não são secretas — elas identificam o projeto, não dão acesso a nada por si só; quem protege os dados são as regras do Firestore que você publicou no passo 1.3.)

---

## Parte 2 — Colocar o código no GitHub

1. Crie um repositório novo em [github.com/new](https://github.com/new) — por exemplo `carnaval-fogo-e-paixao`. Pode ser privado ou público.
2. Suba todos os arquivos desta pasta (`index.html`, `app.js`, `styles.css`, `firebase-init.js`, `firestore.rules`, `storage.rules`, `repertorio-historico.json`, `_headers`, `_redirects`, e opcionalmente `test.html` e `firebase-init.mock.js`) para o repositório. A pasta `backup` não precisa ir para o site — ela roda no seu computador; se subir, o `.gitignore` que está lá dentro é o que impede a chave de serviço de ir junto. Os arquivos `_headers` e `_redirects` começam com underline e são lidos pelo Netlify — se a interface do GitHub esconder eles, arraste assim mesmo, que sobem. O jeito mais simples é pela própria interface do GitHub: **"Add file" → "Upload files"**, arrastar todos os arquivos, e clicar em **"Commit changes"**.

---

## Parte 3 — Publicar no Netlify

1. Acesse [app.netlify.com](https://app.netlify.com) e entre com sua conta.
2. Clique em **"Add new site" → "Import an existing project"**.
3. Escolha **GitHub** e autorize o acesso; selecione o repositório que você criou.
4. Nas configurações de build:
   - **Build command:** deixe em branco (não há build).
   - **Publish directory:** deixe em branco ou `.` (a raiz do repositório).
5. Clique em **"Deploy site"**.

Em cerca de 1 minuto o Netlify gera um endereço tipo `https://algum-nome-aleatorio.netlify.app`. Esse já é o site funcionando. Se quiser, em **"Site settings" → "Change site name"** dá para trocar por um nome mais bonito (ex: `carnaval-fogo-e-paixao.netlify.app`), ou conectar um domínio próprio em **"Domain settings"**.

Qualquer alteração futura no código: basta subir os arquivos atualizados no GitHub, e o Netlify publica a nova versão automaticamente.

### Os arquivos `_headers` e `_redirects`

Os dois vão na raiz do repositório, junto com o `index.html`, e o Netlify os aplica sozinho — não precisa configurar nada no painel dele.

O `_headers` liga proteções do navegador: impede que o site seja colocado dentro de um iframe de outro site (golpe de clique falso), restringe de onde os scripts podem vir, e desliga permissões que o site não usa. O `_redirects` esconde do público os arquivos que só servem para desenvolvimento (`test.html`, `run-tests.mjs`, `firebase-init.mock.js`, `firestore.rules`, `SETUP.md`).

> **Se o site parar de funcionar logo depois de subir o `_headers`**, é quase certo que a política de segurança bloqueou alguma chamada. Apagar o arquivo e subir de novo desfaz na hora — e vale me avisar qual erro apareceu no console do navegador (F12 → Console), porque a linha a ajustar aparece lá com o nome do endereço bloqueado.

### Opcional, mas recomendado: hospedar a biblioteca do Excel junto com o site

O botão "Baixar Excel (.xlsx)" usa uma biblioteca chamada SheetJS. Por padrão ela vem de um servidor de terceiros (cdnjs) no momento do clique — e um script de terceiro roda com todos os privilégios da página, na sessão de quem clicou, que é sempre um organizador. Se aquele servidor for comprometido, a conta de organizador vai junto.

Para tirar esse terceiro do caminho: baixe uma vez o arquivo `https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.20.3/xlsx.full.min.js`, crie uma pasta `vendor` no repositório e coloque o arquivo lá como `vendor/xlsx.full.min.js`. O site tenta essa cópia primeiro e só recorre ao servidor externo se ela não existir — então funciona antes e depois, e passa a não depender de ninguém quando você fizer.


---

## Parte 4 — Virar o primeiro administrador (passo manual, uma única vez)

Por segurança, ninguém consegue se autopromover a admin pelo próprio site — nem no cadastro, nem depois (as regras do Firestore impedem isso de propósito). Por isso, a primeira pessoa admin precisa ser configurada manualmente, direto no Firebase, uma única vez:

1. Acesse o site publicado e crie seu cadastro normalmente (**"Criar meu cadastro"**), como qualquer batuqueiro faria.
2. No **Firebase Console → Firestore Database → Dados**, abra a coleção `pessoas`.
3. Encontre o documento com o seu e-mail (o ID do documento é o seu UID, mas o campo `email` mostra qual é o seu).
4. Clique no campo `adminAccess`, que estará como `false`, e mude para `true`.
5. Volte ao site e atualize a página — o botão **"Painel admin"** já vai aparecer no seu cabeçalho.

A partir daí, você (como admin) pode conceder acesso admin a outras pessoas diretamente pelo painel (**Cadastros → Editar → "Acesso ao painel admin"**), sem precisar mexer no Firebase Console de novo.

---

## Parte 5 — Criar a primeira edição do carnaval

O site guarda um carnaval por **edição** (2027, 2028, ...). Cada edição tem as próprias posições, ensaios, músicas, valores de anuidade, inscrições e presenças — é isso que permite acumular um histórico ano após ano sem misturar os dados de um carnaval com os do outro. Os dados permanentes de cada pessoa (nome, sobrenome, apelido, e mais o celular e a data de nascimento, guardados à parte com leitura restrita) ficam fora das edições e nunca precisam ser redigitados.

No painel admin, vá em **"Gerenciar edições" → "Criar nova edição"**:

1. Informe o ano, o nome (ex: "Carnaval do Fogo e Paixão 2027") e a data do desfile.
2. Se já existir uma edição anterior, deixe marcado **"Copiar posições e valores de anuidade"** — você começa com tudo pronto e só ajusta o que mudou.
3. A edição nasce **"Em preparação"**: só você a enxerga. Aproveite para conferir posições, valores, prazos e já cadastrar as datas de ensaio com calma.
4. Quando estiver tudo certo, clique em **"Abrir para os batuqueiros"**. A partir daí eles passam a ver e preencher os dados dessa edição.

Na primeira edição, quando ela ainda não tem nada, aparece a caixa **"Primeiro acesso desta edição"** com um botão que carrega as 17 posições/instrumentos e os valores de anuidade padrão de uma vez — evita cadastrar tudo à mão.

### O ciclo de vida de uma edição

| Situação | O que significa |
|---|---|
| **Em preparação** | Só o admin vê. Serve para montar tudo antes de liberar. |
| **Aberta** | Em andamento. Os batuqueiros se inscrevem, pagam e marcam presença. Só uma edição fica aberta por vez — ao abrir uma nova, a anterior é encerrada automaticamente. |
| **Encerrada** | Virou histórico. Ninguém edita mais nada nela, nem o admin. Continua visível para consulta. |

Se precisar corrigir algo depois do carnaval, use **"Reabrir"** na tela de edições: ela volta para "Em preparação" (visível só para você), você corrige, e abre de novo se for o caso.

### O que acontece com os batuqueiros a cada novo carnaval

Quando você abre uma edição nova, quem já tem cadastro entra no site e vê uma tela de **"Confirmar inscrição"**, já preenchida com os dados do último carnaval em que a pessoa participou (posição, camisa, se vai tocar). Ela só confere, ajusta o que mudou e confirma. Nome e data de nascimento não são pedidos de novo.

Quem é novo na bateria passa pelos mesmos passos, em ordem: cria o login, preenche o cadastro (só o que vale para sempre — nome, sobrenome, apelido, celular, nascimento) e então faz a inscrição no carnaval que estiver aberto. Ou seja, **posição, camisa e "vai tocar" nunca são perguntados como se fossem parte do cadastro** — eles pertencem a um carnaval específico, e é por isso que aparecem numa tela própria, a mesma que a pessoa vai reencontrar a cada ano. Se não houver carnaval aberto no momento, o cadastro é concluído normalmente e a inscrição fica para quando você abrir a próxima edição.

Cada pessoa também passa a ter um **"Meu histórico de carnavais"**, com a posição de cada ano, a situação da anuidade e quantos ensaios frequentou.

---

## Parte 6 — Importar dados de antes (só se o site já estava em uso)

Se você já estava usando o site antes da separação por edições, os dados antigos precisam ser reorganizados uma única vez. É um botão, feito por você mesmo pelo site.

> **Você continua sendo admin durante a transição.** O acesso de organizador que estava em `users` é reconhecido normalmente pelo site novo até a importação acontecer — não é preciso mexer no Firebase Console de novo. Ao entrar, você vê direto um aviso com o botão de importar; se você tiver refeito o cadastro por engano nesse meio-tempo, a importação corrige o registro duplicado sozinha, trazendo de volta seus dados originais.

1. Entre no site como admin.
2. Vá em **Painel admin → "Gerenciar edições" → "Importar agora"** (ou, se ainda não houver nenhuma edição, no botão **"Importar dados do formato antigo"** que aparece direto no painel).
3. O site pergunta de que ano são aqueles dados. Informe (ex: 2027).
4. Pronto: os cadastros, posições, ensaios, músicas, valores e presenças que existiam passam a viver dentro dessa edição, já separando o que é permanente do que é daquele carnaval. A edição nasce **aberta**, então nada muda na prática para quem já estava usando.

Os comprovantes de pagamento de cada pessoa são levados automaticamente na primeira vez que ela entrar no site depois da importação — isso porque as regras de segurança só deixam cada um ler os próprios comprovantes (nem o admin vê os dos outros). O total já pago vai junto na importação, então nenhum saldo fica errado nesse meio-tempo.

A importação já coloca celular e data de nascimento na área restrita (`/contatos`), então quem veio do formato antigo não precisa do passo de separação descrito nas perguntas frequentes.

Depois de conferir que está tudo certo, as coleções antigas (`users`, `posicoes`, `ensaios`, `musicas`, `config`, `presencas`, `pagamentos` na raiz) podem ser apagadas no Firebase Console, junto com o bloco correspondente no final do `firestore.rules`.

---

## Testando antes de divulgar o link (opcional, recomendado)

Este pacote inclui `test.html`, uma versão do site que usa um Firebase "simulado" (`firebase-init.mock.js`) — tudo acontece só na memória do navegador, nada é enviado para a internet nem para o Firebase real. É útil para você mesmo clicar em tudo e conferir os fluxos (cadastro, pagamento, presença, painel admin) sem misturar dados de teste com os dados reais da bateria.

Para usar: abra `test.html` num navegador (pode ser localmente ou publicando também esse arquivo). O rótulo preto no topo ("MODO TESTE") deixa claro que não é o site de verdade.

Se você tiver o Node.js instalado, também há um script de teste automatizado (`run-tests.mjs`) que exercita o site inteiro — cadastro, login, ciclo de vida das edições (criar, preparar, abrir, encerrar, reabrir), renovação de inscrição de um ano para o outro, pagamentos, presença, histórico, isolamento entre edições e a importação dos dados antigos — e imprime um relatório de sucesso/falha. É uma ferramenta de desenvolvedor, opcional, não necessária para o dia a dia.

---

## Backup do banco de dados

Primeiro confira em que plano o projeto está: Firebase Console, canto inferior esquerdo da barra lateral, ou **Configurações do projeto → Uso e faturamento**.

### Se o projeto está no plano Blaze (pago por uso)

Ligue o **backup agendado do próprio Firestore** — é o caminho certo, feito pelo Google, sem script e sem depender do seu computador estar ligado.

No **Google Cloud Console → Firestore → Databases**, ache o banco, clique em **"View backups"** (ou **"Edit settings"** → configurações de recuperação de desastre), escolha **Daily**, defina o período de retenção e salve. Pelo Firebase CLI, o equivalente é:

```powershell
firebase firestore:backups:schedules:create --database "(default)" --recurrence "DAILY" --retention 4w
```

Para conferir o que está agendado:

```powershell
firebase firestore:backups:schedules:list --database "(default)"
```

A retenção vai até 14 semanas (`14w`), e dá para ter um agendamento diário e um semanal ao mesmo tempo. O custo é cobrado por GiB armazenado — para um banco do tamanho deste (algumas centenas de documentos, bem abaixo de 1 GiB), é praticamente nada.

> **O que realmente merece atenção no Blaze não é o backup, é a conta.** Crie um alerta de orçamento em **Google Cloud Console → Faturamento → Orçamentos e alertas**, com um valor baixo (uns R$ 20). Não impede gastos, mas avisa por e-mail se algo sair do esperado.

A restauração fica na mesma tela de backups. Não testei esse caminho e ele tem uma sutileza que vale ler na hora: o Firestore restaura para um banco de destino, então fazer isso com o site no ar exige atenção para não apontar o site para o lugar errado.

### Se o projeto está no plano gratuito (Spark)

A exportação gerenciada e o backup agendado **não estão disponíveis** — exigem o Blaze. Nesse caso os dois caminhos abaixo são o que você tem.

### Em qualquer um dos dois planos, vale manter estes dois

O backup do Google, agendado ou não, vive na **mesma conta Google** do projeto. Se essa conta for perdida ou comprometida, os dois vão juntos. Uma cópia fora dali, em formato que você abre sem depender de ninguém, é o que cobre esse caso — e é o que os dois caminhos abaixo fazem.

### O rápido: botão no painel

**Painel admin → role até "Todos os carnavais juntos" → "Baixar backup"**. Baixa um arquivo `.json` com os cadastros, os contatos e todos os carnavais (inscrições, posições, ensaios, músicas, valores, presenças e os comprovantes de pagamento). Um clique, sem instalar nada.

Vale rodar antes de encerrar um carnaval, antes de importar dados antigos, e de vez em quando por garantia.

Os comprovantes passaram a entrar quando as regras de segurança começaram a deixar a organização lê-los — antes ficavam de fora por falta de permissão, e era justamente o dado que não dá para reconstruir depois. **Se o arquivo baixado trouxer um aviso dizendo que não foi possível lê-los**, é sinal de que as regras atualizadas ainda não foram publicadas no Console do Firebase; publique e gere o backup de novo. O script abaixo continua sendo o backup completo de verdade, porque roda fora do navegador e não depende de regra nenhuma.

### O completo: script no seu computador

Roda com uma credencial de servidor, que ignora as regras e enxerga tudo — inclusive os comprovantes. Preparação uma vez só:

**1. Instale o Node.js** (se ainda não tiver): baixe em [nodejs.org](https://nodejs.org), versão LTS, next-next-finish. Para conferir, abra o PowerShell e rode:

```powershell
node --version
```

**2. Pegue a chave de serviço:** Firebase Console → engrenagem → **Configurações do projeto** → aba **Contas de serviço** → **"Gerar nova chave privada"**. Salve o arquivo baixado dentro da pasta `backup` do projeto, com o nome exato `chave-de-servico.json`.

> **Essa chave dá acesso total ao banco, ignorando todas as regras de segurança.** Nunca suba ela para o GitHub nem mande por mensagem. O arquivo `backup/.gitignore` já impede o envio acidental, mas a responsabilidade de não espalhar é sua. Se ela vazar, revogue na mesma tela em que foi gerada.

**3. Instale as dependências** (uma vez só):

```powershell
cd C:\caminho\para\carnaval-FP\backup
npm install
```

**4. Faça o backup** — este é o comando do dia a dia:

```powershell
node backup.mjs
```

O arquivo aparece em `backup/backups/`, com data e hora no nome. Guarde uma cópia fora do computador (nuvem pessoal, pendrive). Ele contém telefone, data de nascimento e o financeiro da bateria inteira — trate como planilha de RH, não como foto de ensaio.

**5. Teste a restauração uma vez.** Backup que nunca foi restaurado não é backup, é esperança. Comece pela simulação, que não grava nada:

```powershell
node restaurar.mjs backups\backup-2026-09-11-0800.json
```

Ele lista o que faria. Para gravar de verdade, acrescente `--gravar` no final. **Faça esse teste num projeto Firebase separado**, não no que está no ar — a restauração escreve por cima do que existe e não desfaz o que foi criado depois do backup.

### Quer que rode sozinho?

No Windows, **Agendador de Tarefas** → Criar Tarefa Básica → semanal → Iniciar um programa → programa `node`, argumento `backup.mjs`, iniciar em `C:\caminho\para\carnaval-FP\backup`. O computador precisa estar ligado na hora.

---

## Perguntas frequentes

**Isso vai custar alguma coisa?** Para o tamanho de uma bateria (algumas dezenas a poucas centenas de pessoas), tanto o Firebase (plano gratuito "Spark") quanto o Netlify (plano gratuito) são mais do que suficientes. O Firebase Spark inclui, por mês, um volume generoso de leituras/escritas no Firestore e de logins — muito acima do que esse uso gera.

**Uma pessoa pode ver os pagamentos de outra?** Um batuqueiro comum, não — só os próprios. A organização vê os de todos, porque é quem confere cada Pix no extrato do bloco e responde pela conta. Em **Cadastros → Editar**, há um bloco "Pagamentos" com os comprovantes daquela pessoa, que só carregam quando você clica em "Ver pagamentos".

**Como funciona a tela de presença?** A tabela mostra **um ensaio por vez**, escolhido no seletor **Ensaio**. Ela abre no ensaio mais recente que já aconteceu — o que acabou de ser chamado — e dá para trocar a data a qualquer momento. Quem precisar da matriz inteira escolhe "Todos os ensaios (tabela larga)" no fim da lista.

Isso substituiu a tabela com a temporada inteira lado a lado: para alcançar a data do dia era preciso rolar para o lado e, como marcar presença redesenha a tela, a rolagem voltava ao começo a cada SIM/NÃO. Além da coluna única, a rolagem de qualquer tabela do site agora é preservada quando a tela se redesenha.

O **total de presentes** saiu do rodapé da tabela e virou um bloco próprio, logo abaixo: uma linha por ensaio da temporada, com presentes, total de pessoas e percentual, mais a média dos ensaios já realizados. Ele não depende da data escolhida — é a comparação entre os ensaios que interessa ali. O filtro de posição, esse sim, vale para os dois.

**Quem pode marcar presença nos ensaios?** Só admins e quem recebeu esse acesso individualmente. Todo mundo vê a tabela de presença de todos os ensaios (como uma "lista de chamada" coletiva, só para consulta), mas só marca SIM/NÃO quem tiver permissão. Para dar esse acesso a alguém que não é admin: painel admin → Cadastros → editar a pessoa → marcar "Pode marcar presença nos ensaios (de qualquer batuqueiro) sem ser admin".

**Como vejo que naipe está faltando aos ensaios?** Logo abaixo da tabela de presença há o quadro **"Presença por naipe"**, em **duas tabelas**: uma com os **naipes de percussão** — a presença da bateria tocando, que é o número que interessa — e outra com **apoio, voz e outras funções**, que vão a ensaio por motivos diferentes e têm régua própria. Cada tabela traz uma linha por posição, o percentual em cada ensaio, a média, quanto do grupo **nunca foi a nenhum ensaio** e o total do próprio grupo. Não há total misturando os dois. Todo mundo vê o quadro; o botão **"Baixar Excel (.xlsx)"** aparece só para a organização.

**Quem decide o que é naipe de percussão?** Cada posição carrega essa marcação: **Painel admin → Posições → "Toca percussão"**. Desmarcando, a posição passa para a tabela de apoio na hora. Posições cadastradas antes dessa marcação existir caem na tabela certa por uma lista de nomes conhecidos — Apoio, Breguete/Bregato, Diretor (de bateria), Guitarra, Metal/Metais, Harmonia, Mestre, Princesa/Rainha, Produção, Voz e "Outro" ficam fora da percussão; o resto entra. Quem ainda não escolheu posição também fica fora. A lista é só o ponto de partida: assim que você salvar a tela de Posições, vale a marcação gravada, e uma posição nova entra como percussão até você dizer o contrário.

**Só entram na conta os ensaios que já aconteceram.** Ensaio marcado para daqui a três semanas não é falta de ninguém — contá-lo derrubava a média da bateria inteira no começo da temporada, e o naipe levava bronca por ensaio que ainda nem existiu. Ensaio que já passou e está **sem nenhuma presença anotada** também fica de fora: na prática é ensaio que ninguém registrou (ou que não houve), e tratá-lo como "ninguém foi" transformaria esquecimento da organização em falta de 150 pessoas. O quadro diz quantos ensaios entraram na conta e quantos ficaram de fora, e por quê.

O outro fator são os **universos** de cada naipe: ele é formado por quem está inscrito no carnaval **e respondeu que vai tocar**. Quem avisou que não vai tocar fica fora da conta, nos dois lados da divisão — contar a lista inteira faria um naipe com muita gente que já avisou que não vem parecer pior do que é, e a conversa com o naipe começaria por um número errado. Naipe que ficou sem ninguém ativo some do quadro, em vez de aparecer zerado.

> **Por que duas medidas e não só a média.** A média pode estar razoável com metade do naipe faltando sempre, desde que a outra metade vá a tudo: 50% de média é tanto "todo mundo vai à metade dos ensaios" quanto "metade do naipe nunca apareceu". São problemas diferentes e pedem conversas diferentes, por isso a coluna **Nunca foi** fica ao lado da média. A média de um naipe abaixo da média da bateria vem destacada em amarelo — a comparação é com o próprio bloco, não com uma nota de corte inventada.

O quadro é sempre o carnaval inteiro: os filtros acima valem para a tabela de presença, não para ele.

**O que vem na planilha de presença?** Duas abas, no mesmo desenho da planilha que a organização já usava:

- **Presença** — a matriz: uma linha por inscrito, com naipe, a coluna **"Grupo"** (Percussão ou Apoio), nome, a coluna **"Vai tocar"**, 1 ou 0 em cada ensaio e o total de presenças.
- **Percentual por naipe** — os percentuais, todos em fórmula, nos mesmos dois blocos da tela, cada um com o seu total.

A matriz leva **todos os inscritos**, inclusive quem respondeu que não vai tocar, e cada fórmula da segunda aba filtra pelas colunas "Vai tocar" e "Grupo". É de propósito: assim o universo fica à vista e auditável dentro do arquivo, em vez de ser uma decisão escondida na hora de exportar. Quem abrir confere a conta, e mudar de ideia sobre quem entra é mexer na fórmula — não pedir outro arquivo.

**O que é a WikiBrega?** Uma enciclopédia do bloco, dentro do site. A chamada fica **no alto da área do batuqueiro**, antes de "Meus dados" — de propósito: pagamento e presença a pessoa abre por obrigação, a história do bloco só é lida se estiver no caminho dela.

Na lista, **cada verbete aparece inteiro**: o texto todo e as fotos, sem precisar clicar. Lista de títulos com resumo cortado é a forma mais segura de ninguém ler. O botão no pé de cada verbete leva para a página dele, que é onde ficam a conversa, o histórico e a edição. Qualquer pessoa com cadastro cria um verbete (de onde veio o nome do bloco, a história de uma música, o ensaio que virou lenda) e **corrige o que já existe** — é wiki, não mural de recados.

O que torna isso seguro não é travar a edição, é guardar o que havia antes: **cada gravação arquiva a versão anterior**, com autor e hora, e a organização restaura com um clique em "Ver o histórico de alterações". Em um bloco de 150 pessoas, o risco real não é vandalismo; é alguém apagar sem querer a história que outro escreveu e não ter como voltar. Só a organização remove um verbete inteiro ou restaura uma versão antiga.

O texto é guardado e exibido **como texto**, nunca como HTML: um verbete é escrito por qualquer pessoa logada e vai para a tela de todo mundo, então interpretar marcação ali seria abrir a porta para código no meio da história do bloco. Links viram links clicáveis, e só eles. Parágrafos são separados por linha em branco.

**E quem não se sente à vontade para mexer no texto dos outros?** Comenta. Embaixo de cada verbete existe a **Conversa**: qualquer pessoa da bateria escreve, fica assinado e com data, e some do site quando o autor (ou a organização) apaga.

A divisão é de propósito, e é a mesma que a Wikipédia usa há vinte anos: **o verbete é a versão consolidada, a conversa é onde as pessoas acrescentam e discordam**. Quase ninguém edita o texto de outra pessoa — parece atrevimento, e a maioria não se sente à vontade. Comentar, todo mundo comenta. Sem o verbete, a história se espalha por quarenta comentários e ninguém sabe o que é consenso; sem a conversa, a página nasce morta e fica no primeiro parágrafo para sempre.

Na prática: alguém comenta "a caixa desafinada era do Tião, não do Zeca"; quando isso virar consenso, qualquer um edita o texto do verbete e incorpora. O comentário pode ficar ou ser apagado — o que vale como história é o que está no texto.

> **Comentário não é editável, só apagável.** É fala de uma pessoa, com o nome dela em cima; deixar alterar depois permitiria reescrever o que alguém disse sem ninguém ver. Para corrigir, comenta-se de novo, ou corrige-se o texto do verbete.

**E as fotos, áudios e vídeos?** Foto e áudio sobem direto no verbete, se o Storage estiver ligado (passo 1.3b). **Dá para escolher várias fotos de uma vez** — até 20 por envio; no celular, segure o dedo numa foto e marque as outras. Elas sobem uma a uma, com o contador mostrando onde está ("Enviando 3 de 7"), e a legenda preenchida vale para todas daquele envio.

Se um arquivo do meio do lote for recusado (tipo errado, tamanho acima do limite), **os outros continuam subindo** e no fim aparece a lista do que ficou de fora, com o nome de cada arquivo — assim você repete só o que faltou em vez de mandar tudo de novo. Três limites, cada um por um motivo:

- **Tipo**: só imagem e áudio. Um bucket que aceita qualquer arquivo vira hospedagem grátis de arquivo alheio, e a conta é do bloco.
- **Tamanho**: 8 MB por foto, 15 MB por áudio — conferido no navegador e **de novo na regra do Storage**, porque checagem só no navegador não protege nada.
- **Dimensão**: a foto é reduzida no próprio celular antes de subir (lado maior de 1600 pixels). Uma foto de celular tem 4 a 8 MB; a mesma com 1600px tem cerca de 300 KB e aparece igual na tela. Sem isso, uma temporada de ensaios enche os 5 GB gratuitos.

**Clicar na foto abre ela grande.** A miniatura da galeria serve para achar a foto, não para olhar: na tela cheia dá para reconhecer quem está no fundo. Setas passam para a foto seguinte e anterior do mesmo verbete (dá a volta: depois da última vem a primeira), o X ou a tecla **Esc** fecham, e clicar no fundo escuro fecha também — clicar na própria foto, nas setas ou no botão de baixar não fecha. Ao lado de **Remover**, cada foto e cada áudio têm o botão **Baixar**, que salva o arquivo no aparelho com o nome original.

> **Se o download abrir uma aba em vez de salvar.** O arquivo mora no domínio do Storage, e navegador nenhum obedece ao atributo `download` entre domínios — por isso o site busca o arquivo e entrega como download de verdade. Quando o bucket não autoriza essa busca (CORS), o site cai para abrir o arquivo em outra aba e avisa para tocar e segurar (ou botão direito) para salvar. Funciona, só dá um passo a mais. Para fazer o download direto em todos os casos, autorize o domínio do site no bucket, uma vez:
>
> ```powershell
> '[{"origin":["https://carnaval-fp.netlify.app"],"method":["GET"],"responseHeader":["Content-Type"],"maxAgeSeconds":3600}]' | Out-File -Encoding ascii cors.json
> gcloud storage buckets update gs://carnaval-fp.firebasestorage.app --cors-file=cors.json
> ```
>
> Isso exige o Google Cloud CLI instalado e login na conta do projeto (`gcloud auth login`). É opcional: sem isso o botão continua funcionando pelo caminho da outra aba.

**Vídeo não sobe**, de propósito: é o que faz a conta sair do zero, e o YouTube faz isso de graça e melhor. Suba lá (ou no Drive) e cole o link no texto do verbete.

> **Quem apaga o quê.** Cada pessoa remove as fotos e áudios que subiu, e a organização remove qualquer um. Há uma diferença técnica que vale saber: quando a organização remove a foto de outra pessoa, ela **some do site na hora**, mas o arquivo continua no armazenamento — regra de Storage não consegue consultar o banco para saber quem é admin, então só quem subiu consegue apagar o arquivo de verdade. Para apagar mesmo: Firebase Console → Storage → pasta `wiki/` → localize e apague. Na prática isso quase nunca é necessário; vale para o caso de alguém subir algo que não pode ficar nem guardado.

> **Foto de gente é dado pessoal.** O acervo só é visível para quem tem cadastro no site, e o aviso de privacidade no rodapé fala disso. Ainda assim, combine com a bateria: quem não quiser aparecer pede para remover, e a organização remove. Se houver menor de idade na bateria, trate foto dele como assunto dos responsáveis, não do bloco.

**E se eu esquecer minha senha?** Na tela de login há um link "Esqueci minha senha", que envia um e-mail de redefinição pelo próprio Firebase.

**Um batuqueiro pode adulterar o próprio valor pago?** Tecnicamente sim, e é uma limitação conhecida de um site sem servidor próprio: o total pago fica no cadastro da pessoa naquele carnaval, e as regras precisam deixar ela mesma gravar ali (é o que acontece quando ela registra um pagamento). Alguém com conhecimento técnico conseguiria escrever um valor diferente por fora do site.

**Mas agora dá para conferir.** Em **Cadastros → Editar → Ver pagamentos**, o site compara o total lançado com a soma dos comprovantes e avisa quando os dois não batem, com um botão para acertar. Uma adulteração aparece exatamente aí — o total sobe sem comprovante atrás.

> Essa mesma tela é onde você vê o resíduo da importação do site antigo: quem veio de lá com valor já pago e sem comprovante aparece como divergência. Antes de acertar, confira se o que falta não é um pagamento real que simplesmente nunca foi lançado aqui.

**Apaguei alguém de um carnaval por engano; e os pagamentos dela?** Os comprovantes ficam guardados (por segurança, pagamento não é apagável). Se a pessoa se inscrever de novo naquele mesmo carnaval, o total pago recomeça do zero enquanto a lista de comprovantes antigos continua aparecendo para ela — nesse caso, registre o acerto ou peça para conferirem juntos, porque o site não recalcula sozinho.

**Como adiciono mais um organizador?** Painel admin → Cadastros → editar a pessoa → marcar "Acesso ao painel admin". Ela continua aparecendo normalmente nas listas de presença e pagamento, só ganha também a visão de admin.

**Como registro quais músicas foram ensaiadas?** Painel admin → "Repertório / músicas" cadastra o repertório (nome, tom e cantor(a) de cada música). Depois, em Painel admin → Ensaios, cada data tem um botão "Editar músicas" onde você marca quais músicas dessa lista foram tocadas naquele ensaio. Tanto o repertório quanto as marcações valem só para a edição em que foram feitos.

**Como monto a ordem em que a bateria vai tocar?** O repertório é dividido em **Set 1** e **Set 2**, cada um numa tabela própria: uma linha por música, na ordem de execução, numeradas 1, 2, 3. Nome, tom e cantor(a) são editados direto na linha — não é preciso abrir nada. Três jeitos de mexer na ordem, todos na mesma linha:

- As **setas** ao lado do número sobem e descem a música uma posição dentro do set. A seta some (fica apagada) na primeira e na última.
- O campo **Posição** aceita o número direto: digitar 1 leva a música para a abertura do set, sem precisar clicar seta vinte vezes.
- O seletor **Set** passa a música para o outro set, na mesma linha. Ela entra no fim dele, e o set de onde saiu é renumerado sozinho — a música desaparece de uma tabela e aparece na outra.

Passando o mouse sobre o nome da música, aparece em quantos anos a bateria já tocou ela e qual foi a vez mais recente.

> **Ordem e set gravam na hora**, igual a publicar. O botão "Salvar todas as músicas" cuida só de nome, tom e cantor(a) — ele nunca mexe na ordem nem no set, então não há como perder a montagem por sair da tela sem salvar.

Ao cadastrar uma música nova, o seletor **"no fim do Set"**, ao lado do botão Adicionar, diz em qual set ela entra. Ele vale também para o botão "Adicionar ao repertório" da lista de músicas já tocadas, logo abaixo — então para montar o set 2 inteiro, deixe o seletor em 2 e vá acrescentando.

A ordem e os sets aparecem para todo mundo: na área do batuqueiro o repertório vem com as colunas **Set** e **#**, e na tela de marcar músicas do ensaio as músicas aparecem agrupadas e numeradas por set. Música em rascunho continua invisível para os outros até ser publicada.

**Como sei se a música é nova no bloco?** A coluna **Nova?**, na linha de cada música, responde isso sozinha. O site procura o nome da música em todo o histórico — a planilha antiga e os repertórios dos outros carnavais do próprio site — e mostra uma caixinha: **"Já tocou"** (verde) quando achou, **"Nova"** (violeta) quando não achou em nenhum ano. Passando o mouse na caixinha, aparece em quais carnavais ela foi tocada.

A avaliação é automática, mas não é a palavra final: **clicar na caixinha troca a classificação à mão**. Cada clique passa para o estado seguinte — automático → forçar "Nova" → forçar "Já tocou" → automático —, então um clique a mais sempre devolve a decisão para o site. Quando a classificação está forçada, a caixinha ganha um asterisco (`Nova *`), para a tela não parecer errada depois. A troca grava na hora, sem depender do "Salvar todas as músicas".

> A música é reconhecida **pelo nome**, igual ao resto do histórico — maiúsculas, acentos e espaço a mais não contam. Nome escrito diferente do que está no arquivo é avaliado como música nova; é para esses casos que serve a edição à mão. Mudar a classificação à mão não mexe no histórico nem no arquivo: muda só o rótulo daquela música naquele carnaval.

**Dá para levar o repertório para o Excel?** Dá, pelo botão **"Baixar Excel (.xlsx)"**, no alto da tela de Repertório. O arquivo sai formatado — título, cabeçalho fixo ao rolar, filtro em cada coluna, largura certa e as caixinhas "Nova" e "Já tocou" com a mesma cor da tela — e tem duas abas:

- **Repertório**: uma linha por música, na ordem dos sets, com set, posição, nome, se é nova no bloco, tom, cantor(a), em quantos ensaios já foi tocada e em quais datas, se está publicada ou em rascunho, e em que carnavais anteriores ela aparece.
- **Resumo**: quantas músicas no total, quantas são novas, quantas já tocaram, a porcentagem de novidade, quantas em cada set, quantas ainda não foram ensaiadas, **quantas músicas cada cantor(a) canta** (separando novas de já tocadas) e quantas músicas por tom.

> **O resumo é fórmula, não número gravado.** Corrigir um cantor(a) ou apagar uma linha na aba Repertório atualiza os totais da aba Resumo na hora. É o que diferencia uma planilha de uma foto: o arquivo continua certo depois de editado, em vez de passar a mentir a partir do dia em que foi gerado.

A planilha sai com o **repertório inteiro**, mesmo com filtro ligado na tela — arquivo com parte das músicas, e sem dizer isso, é exatamente o que circula no grupo e vira a versão oficial errada. Também sai o que está na tela, inclusive o que você digitou e ainda não salvou.

Na **área do batuqueiro** o mesmo botão aparece no alto do Repertório, com uma diferença: ali a planilha tem **só a aba do repertório**, sem resumo, sem a coluna de situação e sem as músicas em rascunho — rascunho é assunto da organização.

> O arquivo é gerado dentro do navegador, sem mandar nada para fora e sem depender de biblioteca nenhuma: o `.xlsx` é montado pelo próprio site. (A exportação de **cadastros**, em Cadastros, é outra coisa: ela usa a biblioteca SheetJS, como está documentado mais abaixo.)

**Dá para filtrar o repertório enquanto monto?** Dá: acima das duas tabelas há **um filtro para cada coluna**, no mesmo formato do resto do site — cada um aceita mais de uma opção, e ao lado de cada opção aparece quantas músicas ela tem.

- **Buscar música** acha pelo nome, sem percorrer a lista.
- **Set** mostra só um dos dois sets.
- **Nova no bloco?** separa o que é novidade do que a bateria já tocou — serve para conferir quantas músicas novas o repertório tem antes de fechar.
- **Tom** e **Cantor(a)** filtram por valor, e têm as opções "Sem tom definido" e "Sem cantor(a) definido" para achar o que ainda falta preencher.
- **Situação** separa o que já foi publicado do que ainda está em rascunho.

As opções de cada filtro são calculadas sobre o que os outros já deixaram passar: escolhido o Set 2, o filtro de Cantor(a) passa a oferecer só quem canta no set 2, em vez de oferecer combinações sem nenhuma música. Tom e Cantor(a) olham o texto que está na tela, inclusive o que você acabou de digitar e ainda não salvou.

> Enquanto algum filtro (ou a busca) está ligado, **as setas e o campo de posição ficam desligados**: numa tabela que esconde linhas, subir uma música uma posição significaria coisa diferente do que está na tela. O número de cada música continua sendo a posição dela no set inteiro, e o título de cada set mostra quantas músicas passaram no filtro e quantas o set tem. Um botão **"Limpar filtros"** devolve a tabela inteira, com a ordenação de volta.

**Dá para ver quantas músicas cada cantor(a) canta?** No fim da tela de Repertório há a tabela **"Músicas por cantor(a)"**: uma linha por pessoa, quantas músicas são dela e quais. Quem canta mais aparece primeiro, e as músicas que ainda não têm cantor(a) definido entram agrupadas em **"Sem cantor(a) definido"** — é o jeito rápido de ver o que falta decidir e se o repertório não está pesado demais para uma voz só. A tabela conta o repertório deste carnaval, rascunhos incluídos.

**Como ligo o vídeo do arranjo a cada música?** Em **Painel admin → Repertório / músicas**, embaixo do nome de cada música há **"+ link do vídeo"**. Cole o endereço do vídeo no YouTube e pronto — grava na hora, sem depender do "Salvar todas as músicas". Depois, o link vira **"vídeo ▶"** na mesma linha, com um "trocar" ao lado; para tirar, abra o campo, apague tudo e confirme.

Na **área do batuqueiro**, a música que tem vídeo aparece com o **nome em azul e uma setinha**; clicar abre o YouTube em outra aba. O cabeçalho do box explica isso em uma linha, que só aparece quando existe pelo menos um vídeo no repertório. O azul não é escolha de gosto: vermelho, amarelo e verde já querem dizer outra coisa no site (pendência, atraso, resolvido), e um nome de música em vermelho seria lido como problema. E o filtro **"Vídeo do arranjo"** separa o que já tem vídeo do que ainda falta gravar — serve tanto para o batuqueiro achar o que estudar quanto para a organização ver o que está faltando. A coluna também entra nas duas planilhas do repertório.

**O link fica guardado na música, não no carnaval.** Ao colar o endereço no repertório de um ano, ele sobe junto para o catálogo de músicas do site (a mesma lista do **Repertório histórico**). No carnaval seguinte, quando a música for puxada da lista de sugestões, ela entra **já com o vídeo ligado** — do mesmo jeito que tom e cantor(a) já vinham. Na lista de sugestões, a música que tem vídeo guardado aparece com uma setinha ao lado do nome.

Isso vale também para quem cadastra a música digitando o nome: se o bloco já tocou essa música e há link guardado, ele vem junto.

**Um link por música, em todo lugar.** Mexer no link — no repertório de um ano ou no catálogo — atualiza a mesma música em todos os carnavais que a têm. Cada carnaval guarda a sua cópia (é o que faz a tela do batuqueiro abrir sem precisar carregar o catálogo inteiro no celular), e quem escreve é que mantém as cópias iguais. Na prática: corrigiu em um lugar, está corrigido em todos.

Apagar o link apaga em todos também — apagar é decisão, diferente de um campo que ficou em branco. Entre dois carnavais que gravaram links diferentes antes desta atualização, vale o mais recente.

**Painel admin → Repertório histórico** tem a coluna **Vídeo**, com o mesmo "+ link do vídeo" / "trocar". É por onde se mexe no link de uma música que não está no carnaval em andamento, e também o caminho mais curto para corrigir a de uma que está.

**A tela de Vídeos.** Na área do batuqueiro, logo abaixo da faixa da WikiBrega, há a **faixa dos vídeos**: ela mostra qual foi o **último vídeo que entrou** (miniatura, nome da música, set e posição, tom e cantor), leva ao vídeo em um toque e tem o botão **Ver os vídeos**, que abre a lista. A mesma lista também abre pelo botão **Vídeos** na caixa do Repertório. A faixa não depende do repertório estar montado — é em janeiro, antes do repertório novo, que a pessoa quer rever os vídeos do ano passado.

Para saber qual foi o último, o site carimba a hora em que o link entrou (`videoEm`). Vídeo colado antes desta atualização não tem carimbo: ele aparece na lista normalmente, só não disputa o posto de "último" com data inventada. Ela reúne só as músicas que têm vídeo, em cartões grandes com a miniatura, o set e a posição, o tom e o cantor(a) — toque no cartão e o YouTube abre em outra aba. Tem busca por nome e um link para **mostrar também as músicas de outros carnavais que têm vídeo**, que só então carrega o catálogo (é leitura grande para quem abriu a tela atrás do repertório do ano).

No alto da tela, fixo e inteiro, está o aviso da regência:

> Esses vídeos, arranjos e formas são ORIENTATIVOS e não definitivos. Pode haver mudanças de acordo com necessidades identificadas pela regência e harmonia. Portanto, como sempre, OLHO E CONFIA NO MESTRE!

Para mudar esse texto, é a constante `AVISO_VIDEOS` no `app.js`.

> **O campo aceita só YouTube** (youtube.com e youtu.be). Não é frescura: um campo de endereço livre, num site que a bateria inteira abre no celular, é um convite a colar qualquer coisa — inclusive link de golpe que chega por grupo de WhatsApp. Se um dia o bloco passar a publicar vídeo em outro lugar, é uma linha de código a mudar.

**Dá para ordenar e filtrar o repertório na área do batuqueiro?** Dá, e vale para qualquer pessoa da bateria, não só para a organização.

- **Clicar no título de uma coluna** ordena por ela: Música e Cantor(a) em ordem alfabética, Tom idem, Nova? pelas novidades primeiro, Ensaios e "Ensaiada em" pela quantidade de ensaios. Um segundo clique inverte; o terceiro devolve a ordem dos sets.
- A coluna **Nova?** diz se a música é nova no bloco ou se a bateria já tocou ela em algum carnaval anterior — é a mesma avaliação que a organização vê no painel, inclusive as correções feitas à mão.
- A coluna **Ensaios** mostra **em quantos ensaios deste carnaval a música já foi tocada**; ao lado, "Ensaiada em" traz as datas. Serve para ver de relance o que está pouco rodado perto do carnaval.
- O botão **"Baixar Excel (.xlsx)"**, no alto do box, baixa o repertório completo em planilha, na ordem dos sets. O filtro e a ordenação da tela não mudam o arquivo.
- **Os filtros acima da tabela** filtram por Set, Tom, Cantor(a), "Nova no bloco?", "Quantos ensaios", "Vídeo do arranjo" e por ensaio, cada um aceitando mais de uma opção — inclusive duas que resolvem perguntas frequentes: "Ainda não ensaiada" e "Sem tom definido".
- O campo **Buscar música** acha pelo nome, sem precisar percorrer a lista.
- Um botão **"Limpar e voltar à ordem dos sets"** aparece assim que algo está filtrado ou reordenado.

> Reordenado por outra coluna, o número da música **continua sendo a posição dela no set**, não o número da linha — ordenar por nome não inventa uma ordem de tocar nova. O rodapé avisa quando a tabela não está na ordem de tocar.
>
> Ordenação e filtros são só de visualização: cada pessoa mexe nos seus, nada é gravado e nada muda para os outros. Trocar de carnaval zera os filtros, porque tom, cantor(a) e datas de ensaio são de cada ano.

> Músicas cadastradas antes desta atualização não tinham set nem posição. Elas entram no fim do Set 1, em ordem alfabética, e ganham número de verdade assim que você mexer na ordem do set pela primeira vez. Nada precisa ser migrado à mão.

**Dá para montar o repertório sem anunciar antes da hora?** Dá. **Toda música nova entra como rascunho**, com um selo "Rascunho" na linha. Enquanto está assim, ela não aparece na área do batuqueiro, não pode ser marcada num ensaio e não conta no histórico — é como se ainda não existisse para o resto do bloco. Quando estiver do jeito que você quer, publique: o botão **"Publicar"** na linha da música solta uma de cada vez, e o aviso amarelo no topo da tela tem um botão para **publicar todas de uma vez**. Publicar e despublicar gravam na hora, sem depender do "Salvar todas as músicas" — e o "Salvar todas" mexe só em nome, tom e cantor(a), nunca devolve uma música publicada para rascunho.

Uma música já publicada pode voltar para rascunho pelo botão **"Voltar para rascunho"**. Se ela já estava marcada em algum ensaio, o site avisa: ela some da lista daquele ensaio para os batuqueiros, mas a marcação continua guardada e reaparece quando você publicar de novo.

> **O rascunho esconde da tela, não do banco.** As regras do Firestore deixam qualquer pessoa com cadastro no site ler a coleção de músicas do carnaval, então alguém que saiba abrir o console do navegador consegue ver as músicas em rascunho. Serve para não anunciar antes da hora para o bloco — não é segredo à prova de curioso técnico. Se quiser fechar isso de verdade, dá para mudar a regra para o batuqueiro só conseguir ler as músicas publicadas; é uma alteração maior, que muda como o site lê a lista e exige marcar as músicas antigas, e por isso não foi feita junto.

**Quem fica isento da anuidade?** Duas situações automáticas, e basta uma delas: quem respondeu que NÃO vai tocar naquele carnaval, e quem está numa função marcada como isenta (Voz, Mestre, Apoio etc., configurável em Posições). Se a pessoa já tinha pago antes de ficar isenta, o valor continua aparecendo para ela e no relatório — a cobrança some, o registro não.

Acima das duas está a decisão da organização, no cadastro de cada pessoa (**Painel admin → Cadastros → editar a pessoa → "Isenção de anuidade"**), com três opções:

- **Automática** — vale a regra do site. É como todo mundo nasce, e a opção diz, ali na hora, o que a regra está decidindo para aquela pessoa ("hoje isenta pela função de Voz", por exemplo).
- **Isenta** — decisão sua, independentemente de função e de resposta.
- **Paga a anuidade** — também decisão sua, e é a que faltava: serve para cobrar quem está numa função marcada como isenta mas combinou de pagar. Antes, a única saída era tirar a pessoa da função, o que bagunçava o naipe e a lista de presença.

> A escolha vale para **aquele carnaval**, fica na área restrita (só a pessoa e a organização leem) e **o próprio batuqueiro não consegue mexer nela** — nem pela tela, nem pelo banco: a regra do Firestore exige que a isenção continue igual em qualquer gravação feita pelo dono. Trocar de posição continua sendo decisão livre dele, como você pediu; o que a posição isenta decide sozinha, você reverte aqui.

**Alguém lançou um pagamento errado. Dá para corrigir?** De dois jeitos.

A **própria pessoa** remove: na área dela, cada lançamento tem um botão **Remover**. O valor sai da conta na hora; se foi erro de digitação, ela remove e registra de novo certo. Ela não edita — remover e relançar evita que um registro mude por baixo no histórico dela.

**Você** corrige direto, em **Cadastros → Editar → Ver pagamentos**: dá para mudar a data, o valor e o nome de quem pagou, remover, e também **lançar um pagamento por ela** (dinheiro em mãos, ou um Pix que você conferiu no extrato). Toda alteração ali já mexe no total — não depende do botão "Salvar" do cadastro acima.

> Se a pessoa remover todos os lançamentos, o total volta a zero e o botão "Alterar forma de pagamento" reaparece para ela — o que é o comportamento certo, já que a trava existe para não bagunçar um pagamento real.

**A pessoa pode trocar a forma de pagamento depois?** Só enquanto não tiver registrado nenhum pagamento. No primeiro pagamento lançado, o botão "Alterar forma de pagamento" desaparece e o site explica o motivo — trocar de plano depois mudaria o valor devido deixando o pagamento já feito sem referência. Se alguém escolheu errado e já pagou, quem destrava é o admin: em **Cadastros → Editar**, o campo "Forma de pagamento" pode ser trocado a qualquer momento. O valor já pago continua contando e o total devido passa a ser o do novo plano — então confira as parcelas depois de trocar.

**O que o batuqueiro escreve no terceiro campo do pagamento?** O **nome do titular da conta de onde saiu o Pix**, como aparece no extrato do bloco. Na maioria das vezes é o nome da própria pessoa; a razão de o campo existir é o caso em que não é — muita gente paga da conta do cônjuge, do pai ou de um amigo, e sem esse nome você recebe um Pix de "Maria Souza" sem saber a qual batuqueiro ele pertence. O campo vem com o nome da pessoa já sugerido e, se ela deixar em branco, é o nome dela que entra.

> Se você usava o site antes desta mudança, os lançamentos antigos guardam a chave Pix em vez do nome — eram o que o campo pedia. Eles continuam aparecendo normalmente; só o rótulo mudou.

**Onde coloco a chave Pix?** Painel admin → Editar valores e prazos → campo "Chave Pix para receber a anuidade". Ela aparece na área de pagamento de cada batuqueiro, com botão de copiar. É por carnaval, então dá para trocar de um ano para o outro; deixando em branco, nada é mostrado.

**O que exatamente é guardado por carnaval e o que é permanente?** Permanente: em `/pessoas`, nome, sobrenome, apelido, e-mail, acesso ao painel admin e acesso para marcar presença; em `/contatos`, celular e data de nascimento (ver a pergunta sobre privacidade, abaixo). Por carnaval (dentro de `/edicoes/{id}`): em `/inscricoes`, posição/instrumento, tamanho da camisa e se vai tocar; em `/financeiro`, isenção, forma de pagamento e valor pago (área restrita, ver a pergunta sobre privacidade); além das posições disponíveis, ensaios, repertório, valores da anuidade e presenças daquele ano.

**Por que às vezes aparece "Carregando..." por um instante ao entrar?** Porque o site espera os dados chegarem antes de decidir o que mostrar. Parece um detalhe, mas é proteção: antes ele afirmava "você ainda não confirmou a inscrição" enquanto as inscrições ainda estavam a caminho, e quem já tinha respondido via a tela de confirmação piscar por cerca de um segundo a cada login. Quem clicasse ali naquele instante reescrevia a própria inscrição por cima — zerando forma de pagamento e valor já pago. Hoje isso não acontece por dois motivos: a tela só aparece depois que os dados chegaram e, mesmo que aparecesse, confirmar a inscrição de quem já está inscrito só atualiza posição, camisa e "vai tocar", sem tocar em dinheiro.

**Mudei a data de um ensaio. Preciso avisar alguém?** Não. A data grava sozinha assim que você troca, e a tabela de presença dos batuqueiros muda na mesma hora, sem ninguém precisar recarregar o site. Não existe botão de salvar nessa tela — se existisse, seria fácil trocar a data, ver o campo com a data nova e sair achando que salvou.

**Como funciona a encomenda de peles e adesivos?** Painel admin → **Peles e adesivos**. A tela tem quatro partes:

1. **Catálogo** — cada linha é um item que o batuqueiro pode pedir: tipo (**Nylon**, **Adesivo para couro** ou **Plástico para couro**), instrumento, tamanho e preço. Alterar um campo grava na hora, sem botão de salvar. Item que saiu de linha: desligue **À venda** em vez de remover — removendo, quem já pediu perde aquela linha do pedido.
2. **Arte e aviso** — o JPG que aparece na caixa do batuqueiro (pode ser mais de um: a arte da pele e a do adesivo) e um texto livre com prazo, local de retirada, o que for.
3. **Abrir / encerrar a encomenda** — enquanto aberta, a caixa aparece na área do batuqueiro e cada um muda o próprio pedido. Encerrada, quem já pediu continua vendo o que pediu, sem poder mexer, e quem não respondeu deixa de ver a caixa. Não dá para abrir sem nenhum item no catálogo.
4. **O que encomendar e pedido de cada um** — a soma por item (a lista que vai para o fornecedor), quanto é no total, quem pagou, quem recebeu e quem ainda não respondeu. O botão **Baixar Excel** gera as duas abas: "Encomendar" e "Por pessoa".

Do lado do batuqueiro, a caixa fica na área dele, abaixo do pagamento da anuidade: responde **Sim** ou **Não** e monta o pedido uma linha por vez — escolhe o item na lista, diz quantas e clica em **Acrescentar**. Cada linha acrescentada pode ter a quantidade corrigida ali mesmo ou ser removida, e dá para acrescentar quantas linhas quiser, de tipos diferentes. Escolher de novo um item que já está na lista soma à quantidade em vez de criar linha repetida. O total aparece somado na hora, com a **mesma chave Pix da anuidade** ali do lado, e no fim ele marca se já pagou e se já recebeu. A arte aparece como **miniatura**; clicar abre em tela cheia (Esc ou o X fecham) — em tamanho grande ela empurrava o formulário para fora da tela no celular. A organização confere e também marca pelo painel — a tela guarda quem marcou a entrega e quando.

O pedido fica em `/edicoes/{id}/pedidos/{uid}`, lido só pelo dono e pela organização (mesmo desenho do financeiro, porque envolve dinheiro). O catálogo fica em `/edicoes/{id}/loja`, lido por qualquer pessoa com cadastro — é lista de preço. Os dois são por carnaval: o ano que vem começa com catálogo em branco, sem herdar preço velho.

**Como funciona o comprovante do Pix?** Em dois lugares, do mesmo jeito:

- **Anuidade** — no formulário de registrar pagamento há o campo **Comprovante do Pix (opcional)**, que aceita print (imagem) ou PDF, até 8 MB. Como cada parcela é um pagamento registrado à parte, quem paga em 2x ou 3x anexa **um comprovante por parcela**. Quem lançou o pagamento sem o comprovante vê o botão **Anexar comprovante** na linha daquele lançamento e pode anexar depois, sem apagar e lançar de novo.
- **Encomenda de peles e adesivos** — o campo fica junto do "Já fiz o pagamento" e sobe quando a pessoa salva a encomenda. Enviar outro substitui o anterior.

A organização vê o link **Ver comprovante** na lista de pagamentos de cada pessoa (Cadastros → Ver pagamentos) e na coluna Comprovante do painel da encomenda. A imagem é reduzida no próprio celular antes de subir, como as fotos da WikiBrega, então um print de 5 MB vira algumas centenas de KB; PDF sobe como está.

> **Figura recusada mesmo sendo figura.** Alguns caminhos entregam o arquivo sem dizer ao navegador que tipo ele é (gerenciador de arquivos do Android, `.heic` do iPhone aberto no Windows, arquivo salvo pelo WhatsApp). Nesse caso o site olha a extensão do nome: `.jpg`, `.jpeg`, `.png`, `.gif`, `.webp`, `.bmp`, `.heic`, `.heif`, `.tif`, `.tiff` e `.pdf` passam. Não dando nem por aí, a mensagem de erro diz o nome do arquivo e o que o navegador achou que era — é esse texto que você deve pedir a quem reclamar.

> **Quem consegue abrir o arquivo.** O endereço do arquivo tem um código aleatório e só aparece dentro do registro do pagamento, que apenas o dono e a organização leem. A regra do Storage, porém, não consegue consultar o banco para saber quem é admin — então, tecnicamente, qualquer pessoa com cadastro que tivesse o endereço completo conseguiria abrir. Isso vale para as fotos da WikiBrega pelo mesmo motivo. Um comprovante já anexado não pode ser trocado por outro arquivo, nem pelo dono.

> **O botão Copiar a chave Pix.** Ele tenta copiar de dois jeitos: pela API moderna do navegador e, se ela estiver bloqueada (acontece no navegador embutido do WhatsApp e em celular antigo), por um campo escondido. Não dando nenhum dos dois, aparece a chave numa caixa para copiar à mão. A chave na tela também seleciona inteira com um toque longo. Se alguém disser que teve de digitar a chave, peça o nome do navegador: é o dado que falta para saber se sobrou algum caso.

> **Nomes de tipo da primeira versão.** A encomenda nasceu com "Pele", "Adesivo" e "Outro". Item cadastrado com esses nomes continua funcionando e **aparece com o nome de hoje** em todas as telas — nada se perde. Enquanto houver algum gravado com o nome antigo, o painel mostra um aviso com o botão **Atualizar os tipos**, que acerta o que está no banco de uma vez. Ele mexe só no tipo: instrumento, tamanho, preço e os pedidos já feitos ficam como estão. Para mudar essa lista de tipos no futuro, é a constante `GRUPOS_LOJA` no `app.js`, e o de-para dos nomes antigos é o `GRUPOS_LOJA_ANTIGOS` logo abaixo.

> **Isso entrou no aviso de privacidade do rodapé.** O que a pessoa pediu, se pagou e se recebeu é visto por ela e pela organização, como os pagamentos da anuidade.

**O relatório de pagamentos sai em Excel?** Sai: **Painel admin → Relatório geral de pagamentos → Baixar Excel (.xlsx)**. São três abas, cada uma respondendo a uma pergunta diferente:

- **Pagamentos** — lançamento a lançamento, em ordem de data: data, pessoa, quem fez o Pix (o nome a procurar no extrato do bloco), valor e se tem comprovante anexado. É a aba para conferir contra o extrato.
- **Por pessoa** — a situação de cada inscrito: posição, se vai tocar, se é isento, forma de pagamento, devido, pago, saldo e status.
- **Resumo** — tudo em fórmula sobre as duas abas anteriores: inscritos, isentos, arrecadado, a receber, totais por status e por forma de pagamento. Tem também a linha "Soma dos lançamentos", que existe para conferência: se ela não bater com o arrecadado, há pagamento lançado fora dos comprovantes (ou importado do site antigo sem eles).

Nenhum número do resumo é digitado — corrigiu um valor na aba de dados, o resumo acompanha ao reabrir. O filtro da tela não muda a planilha: ela sai sempre completa.

**Como vejo quantas pessoas usam o site?** Painel admin → **Acesso ao site**. A tela mostra, mês a mês: quantas pessoas entraram, quantos dias de uso somados, que porcentagem da bateria inscrita isso representa, a lista de quem entrou (com o último acesso) e — a parte que decide alguma coisa — **quem está inscrito neste carnaval e não entrou no mês**. Essas são as pessoas que precisam ser avisadas no ensaio ou no grupo, porque o aviso publicado no site não chegou nelas.

Três coisas a saber antes de confiar no número:

- **Um acesso por pessoa por dia.** Abrir o site cinco vezes no mesmo dia conta um. O número mede dias de uso, não cliques — contar cada abertura faria campeão de acesso quem deixa a aba aberta no celular.
- **A contagem começa quando esta versão entra no ar.** O Firebase guarda só o último login de cada pessoa, sem histórico, então não há como reconstruir os meses anteriores. Mês anterior a isso aparece vazio, e a tela diz por quê.
- **Isso é registro de pessoa, e está no aviso de privacidade do rodapé** ("Uso do site"), que toda a bateria lê. A organização passa a ver quem entrou e quando; não vê o que a pessoa fez dentro do site. Se preferir não ter esse registro, apague a chamada `registrarAcesso(user.uid)` no `app.js` — o resto do site funciona igual, e a tela passa a mostrar sempre zero.

Onde fica no banco: `/metricas/{aaaa-mm}/acessos/{uid}`, um documento por pessoa por mês, com a lista de dias e a hora do último acesso. Cada pessoa só escreve o próprio registro; ler é só da organização; e o site não apaga nada — para limpar meses antigos, Firebase Console → Firestore → `metricas`.

**Como mudo os tamanhos de camisa?** A lista é a constante `CAMISAS`, na primeira tela do `app.js`: hoje `P, M, G, GG, XGG, G1, G2, G3, G4`. Tamanho acrescentado ali aparece sozinho no cadastro, na inscrição, na edição pelo painel e na encomenda de camisas. A ordem da lista é a ordem usada na encomenda, então escreva do menor para o maior — em ordem alfabética, GG viria antes de P. Tirar um tamanho da lista não apaga quem já o escolheu: a pessoa continua com ele até trocar, e o painel mostra o valor antigo como "Sem tamanho informado" no seletor, então prefira acrescentar a remover.

**Quem respondeu que NÃO vai tocar aparece onde?** Num bloco próprio na tela de **Cadastros**, chamado "Não vão tocar no [carnaval]". Essas pessoas ficam de fora de tudo que é operacional daquele carnaval: não aparecem na tabela de presença dos ensaios, não entram na contagem por naipe nem na encomenda de camisas, e não são cobradas (a regra da bateria é que quem não desfila é isento). O cadastro, o histórico e os pagamentos delas continuam intactos, e no carnaval seguinte a inscrição aparece normalmente — inclusive pré-preenchida com os dados do ano anterior.

Duas consequências que valem saber:

- Os números do painel passam a ser de quem vai desfilar. "Vão desfilar: 33" e "Avisaram que não vão tocar: 8" são coisas diferentes, e a soma é o total de respostas que você recebeu.
- Se alguém pagou e depois avisou que não vai tocar, esse dinheiro continua no caixa. O relatório de pagamentos ganha um bloco **"Pagaram, mas não vão tocar"** com os nomes e o total — o site não decide se é devolução ou crédito, só garante que a quantia não desapareça da sua vista.

Para corrigir o "vai tocar" de alguém, a própria pessoa muda em "Meus dados", ou você muda em **Cadastros → Editar → "Vai tocar neste carnaval?"**.

**A planilha exportada também exclui quem não vai tocar?** Não — ali vai todo mundo que respondeu, com a coluna "Vai tocar" distinguindo. A planilha é o seu registro de quem respondeu o quê; as telas é que são a visão operacional do carnaval.

**Quem consegue ver o quê, na prática?** O site é usado por um grupo pequeno e conhecido, então quase tudo é visível para quem tem cadastro — nome, apelido, posição e presença nos ensaios aparecem para todo mundo, porque é o que faz a lista de ensaio funcionar. Duas coisas fogem disso:

- **Celular e data de nascimento** ficam em `/contatos`, uma área que só a própria pessoa e a organização conseguem ler.
- **Pagamentos individuais** (valor, data e o nome de quem fez o Pix) são lidos pelo dono e pela organização. Nenhum outro batuqueiro vê o pagamento de ninguém.
- **Quanto cada pessoa já pagou, a forma de pagamento e a isenção** ficam em `/edicoes/{ano}/financeiro`, com a mesma regra: só o dono e a organização leem. Até a separação, esses três campos moravam dentro da inscrição daquele carnaval, que é legível por qualquer pessoa com cadastro — as telas não mostravam, mas quem soubesse consultar o banco pelo navegador via quanto cada um pagou e quem estava isento.

Vale entender por que o contato precisou ficar separado, porque a mesma armadilha pega qualquer campo novo que você adicione: uma regra do Firestore autoriza ou nega **um registro inteiro**, nunca um campo. Como o registro em `/pessoas` precisa ser legível por qualquer pessoa logada (é o que monta a lista da bateria), qualquer campo guardado ali é legível por todos — mesmo que nenhuma tela mostre, já que o banco pode ser consultado direto pelo navegador. Por isso o celular saiu de lá. **Se um dia você quiser guardar mais alguma coisa pessoal — endereço, documento, contato de emergência —, guarde em `/contatos`, não em `/pessoas`.**

**Já tenho gente cadastrada. Como restrinjo o contato de quem se cadastrou antes?** O painel admin avisa sozinho quando encontra cadastros nessa situação, com um botão **"Restringir esses dados agora"**. Ele move o celular e a data de nascimento de todos os cadastros de uma vez, sem apagar nada, e o aviso some quando termina. Pode clicar mais de uma vez sem risco: quem já foi separado não entra na conta.

**E o dinheiro de quem já estava inscrito?** Mesmo mecanismo, aviso próprio: quando o painel encontra inscrições com forma de pagamento, valor pago ou isenção guardados dentro delas, aparece um segundo botão **"Restringir esses dados agora"**, logo abaixo do de contato. Ele move os três para a área restrita daquele carnaval. **Nada é apagado e nenhum valor muda** — o total de cada pessoa continua o mesmo na tela e no relatório; o dado só sai de onde qualquer pessoa logada conseguia ler. Rode uma vez por carnaval: o aviso olha o carnaval que está selecionado no painel, então troque de carnaval e confira se o aviso aparece lá também.

> Ordem recomendada: **publique as regras novas no Firebase Console primeiro, depois clique no botão.** Com as regras antigas publicadas, a área restrita ainda não existe para o Firestore e a cópia é recusada. Como nada é apagado antes da cópia entrar, uma tentativa recusada não perde dado nenhum — só não faz nada.

**Onde cadastro a chave Pix da bateria?** **Painel admin → "Editar valores e prazos" → campo "Chave Pix"**. Ela vale para o carnaval que estiver selecionado, e aparece na área de pagamento de todo batuqueiro que não é isento — antes e depois de ele escolher a forma de pagamento, com botão de copiar.

> Enquanto a chave não estiver cadastrada, o batuqueiro vê, no lugar dela, um aviso de que a organização ainda não cadastrou — e o painel admin mostra um alerta em vermelho no cartão de valores. Antes a área simplesmente não aparecia, e ninguém descobria que faltava preencher.
>
> A chave fica guardada no banco de dados, não no código. Isso é de propósito: o código do site está num repositório público do GitHub, e uma chave Pix ali seria lida pela internet inteira e por robôs de varredura. No banco, só quem tem cadastro no site enxerga.

**O site tem aviso de privacidade?** Sim, no rodapé de todas as telas: o que é guardado, para que serve, quem enxerga o quê e como pedir correção ou exclusão. Sobre a LGPD, vale a ressalva honesta: um bloco de carnaval fica numa zona cinzenta da lei (o art. 4º, I exclui tratamento feito por pessoa natural para fins particulares e não econômicos, mas há cobrança de anuidade aqui). O aviso e a restrição do contato não são um parecer jurídico — são o mínimo razoável, e existem principalmente porque as pessoas estão entregando telefone e data de nascimento para um site.

**Como faço para exportar a lista para uma planilha?** No painel admin, em **Cadastros**, há dois botões: **"Baixar Excel (.xlsx)"** e **"Baixar CSV"**. Os dois trazem exatamente o mesmo conteúdo — uma linha por pessoa inscrita no carnaval que estiver selecionado, com nome, apelido, e-mail, celular, nascimento, idade, se vai tocar, posição, camisa, isenção e o motivo dela, data da inscrição, forma de pagamento, valor devido, valor pago, saldo, quanto pagou a mais, situação, presenças e os acessos de organização. O filtro de posição da tela não muda o arquivo: a planilha sai sempre completa.

> **A "Data da inscrição" é o dia em que aquela pessoa respondeu o questionário daquele carnaval** — não a data em que ela criou a conta no site. Quem se inscreve em dois carnavais tem uma data em cada um. No .xlsx ela vai como data de verdade, então dá para ordenar e filtrar por período no Excel; no CSV sai escrita em dd/mm/aaaa.
>
> Duas situações em que a célula sai **vazia**, e vazio aqui quer dizer "não se sabe": quem foi trazido pela importação do formato antigo (aquele formato não guardava quando a pessoa respondeu, e carimbar a hora da importação faria a planilha afirmar que a bateria inteira se inscreveu no mesmo minuto), e um punhado de inscrições feitas nos primeiros dias do site, antes de o campo existir.

> **Valor devido e Saldo saem em branco para quem ainda não escolheu a forma de pagamento** — em branco, não zero. Não dá para dizer quanto essa pessoa deve, e sair zero fazia a soma da coluna Saldo no Excel responder que não falta entrar nada, com a bateria inteira ainda sem plano escolhido. A coluna **Pago a mais** só é preenchida quando alguém pagou acima do plano, o que normalmente acontece quando o plano é trocado depois do pagamento.

Sobre os dois formatos: o **.xlsx** é a planilha nativa do Excel, com cabeçalho e colunas dimensionadas, mas ele precisa buscar uma biblioteca na internet no momento do clique. Se essa busca falhar (internet ruim, rede corporativa bloqueando), o site avisa e baixa o **CSV** no lugar, sem perder o clique. O **CSV** não depende de nada e abre no Excel em português já separado em colunas — ele é gravado com ponto-e-vírgula e com a marca de codificação que faz os acentos aparecerem certos. Se você abrir o CSV no Google Sheets em vez do Excel, escolha ponto-e-vírgula como separador na importação.

A primeira linha do arquivo é um aviso de que ali há dados pessoais. Ele não protege nada tecnicamente — o ponto é que a planilha sai do controle de acesso do site: quem receber o arquivo passa a ter o telefone e a data de nascimento da bateria inteira, sem as restrições descritas acima. Vale mandar para quem realmente precisa, e não para o grupo do WhatsApp.

**Como funcionam os filtros do site?** Todos iguais, no admin e na área do batuqueiro: o filtro é um botão que abre uma lista de caixas de seleção.

- **Dá para marcar mais de uma opção ao mesmo tempo.** Marcar Repique e Caixa mostra os dois naipes juntos; marcar duas faixas de valor mostra as duas. O botão passa a dizer quantas estão marcadas, e **Limpar** desmarca tudo daquele filtro.
- **As opções de um filtro acompanham o que os outros deixaram na tela.** Escolhido um naipe, o filtro de Status passa a oferecer só os status que existem entre aquelas pessoas — em vez de oferecer combinações que não têm nenhuma linha. O mesmo vale para ensaio, tom, cantor(a) e faixa de valor.
- Uma opção que deixa de existir é desmarcada sozinha, e não volta a valer se a opção reaparecer depois.

**Como acho quem ainda não pagou?** No **relatório geral de pagamentos** há quatro filtros que funcionam juntos: Status, Posição, **Pago** e **Saldo**. Os dois de valor trabalham por faixa de R$ 100, geradas a partir dos valores daquele carnaval — então acompanham a anuidade de cada ano sozinhas. Cada um tem ainda a opção mais usada em destaque: "Não pagou nada" e "Não deve nada".

O rodapé da tabela soma o que está na tela, acompanhando os filtros: quantas pessoas, quanto já entrou e quanto falta entrar naquele recorte. Embaixo do total de saldo ele avisa quantas pessoas do recorte ainda não têm saldo definido, para o número não ser lido como "só falta isso".

> Quem ainda não escolheu a forma de pagamento não tem saldo definido — não dá para dizer que deve zero nem que deve tudo. Essas pessoas só aparecem com o filtro de Saldo em "Qualquer valor"; para achá-las, use o filtro de Status em "Sem plano".

**Posso ver os dados de um carnaval antigo?** Sim. No painel admin, o seletor **"Estou vendo os dados de"** troca a edição que está sendo exibida — todas as telas (ensaios, posições, músicas, relatório, cadastros) passam a mostrar aquele carnaval. Se a edição estiver encerrada, tudo fica só leitura, com um aviso no topo. Cada batuqueiro também tem o próprio "Meu histórico de carnavais".

**Como entra o repertório de antes do site?** O bloco tinha uma planilha com as músicas de cada ano desde 2011. Ela vem convertida no arquivo `repertorio-historico.json`, que fica junto do site, e entra com um clique: **Painel admin → "Repertório histórico" → "Importar repertório histórico"**. É passo único — se a planilha já tiver sido importada, o site recusa, para não duplicar.

> Se a importação parar no meio (rede caindo), basta clicar de novo: o site conta quantas músicas da planilha já estão lá e acrescenta só as que faltam, atualizando pelo nome as que já existem. Ele só recusa quando não falta nenhuma.
>
> A trava olha só para músicas **com ano marcado**. A mesma coleção guarda também o catálogo de tom e cantor(a) das músicas do site (abaixo), cujas entradas não têm ano nenhum — se a trava contasse essas, bastaria cadastrar uma música no repertório do ano para bloquear a importação da planilha para sempre. Quando a planilha traz uma música que já estava no catálogo, as duas viram uma só: o tom e o cantor(a) são preservados e ela só ganha os anos.

Depois de importar, esses anos aparecem **na mesma tabela** "Músicas por carnaval" do Histórico geral, como colunas à direita dos carnavais do site. Uma música que tocou em 2014 e voltou em 2027 é uma linha só. A diferença entre as duas partes: nos carnavais do site a célula diz em quantos ensaios a música foi tocada; nos anos de arquivo diz só que tocou, porque a planilha antiga não registrava ensaio.

**Como corrijo alguma coisa no repertório histórico?** **Painel admin → "Repertório histórico" → "Ver e editar"**. A tela é a própria planilha: uma linha por música, uma coluna por ano, e cada ano é um botão que liga e desliga. Dá para corrigir o nome (clique no campo, altere e saia dele), acrescentar música que ficou de fora e remover alguma que não deveria estar lá. Tem busca por nome no topo.

As três primeiras colunas são **Música**, **Anos** (em quantos anos ela tocou) e o botão **Remover** — ficam juntas à esquerda justamente para você não precisar rolar a tabela para o lado passando por todas as colunas de ano. Ao lado da busca há **"Ordenar por"**, com três opções: ordem alfabética (o padrão), mais tocadas primeiro e menos tocadas primeiro. "Mais tocadas primeiro" é o atalho para ver as clássicas do bloco; "menos tocadas primeiro" costuma trazer à tona o que entrou uma vez só — inclusive nome digitado de dois jeitos diferentes, que é o erro mais comum de se achar aqui.

Embaixo de cada ano, no cabeçalho, aparece **quantas músicas estão marcadas naquele ano** — é o tamanho do repertório daquele carnaval. O número conta o que está na tabela: com filtro aplicado, ele acompanha o filtro, para não haver dois totais discordando na mesma tela.

> **Cada alteração grava na hora, sem botão de salvar.** É diferente da tela de Repertório do carnaval, onde você mexe em várias músicas e salva tudo junto. Aqui são correções pontuais num registro que quase nunca muda; um botão de salvar só criaria a chance de sair da tela e perder a correção.

Mudar o nome aqui muda só o arquivo — o repertório de cada carnaval no site é independente. Mas as duas listas se juntam **pelo nome** no Histórico geral, então mantenha a grafia igual se quiser que a música apareça numa linha só.

**E o arquivo serve para alguma coisa além de consultar?** Serve na hora de montar o repertório. Na tela de **Repertório / músicas**, cada música cadastrada mostra em quantos anos já foi tocada e qual a vez mais recente. Embaixo, a lista **"Músicas que a bateria já tocou"** traz **tudo** que já foi tocado e ainda não está no repertório deste carnaval — o arquivo antigo mais os carnavais anteriores do próprio site —, da mais tocada para a menos tocada, com **em quantos anos**, **a última vez** e um botão para trazer cada uma para o repertório. Tem busca por nome no topo da lista, para quando você já sabe qual música quer.

> Antes essa lista só mostrava as "clássicas", com um corte em metade dos anos registrados. O corte saiu: o que é tradição e o que foi experiência de um ano só é decisão da bateria, não do site — e a ordem por quantidade de anos mais a busca já resolvem achar qualquer uma das duas.

**O tom e quem canta ficam guardados de um carnaval para o outro.** São da música, não do ano: ao salvar o repertório, o tom e o cantor(a) de cada música vão para o catálogo do site. Quando a mesma música entrar no repertório de um carnaval seguinte, ela já chega preenchida — é só corrigir na linha se mudou, e a correção volta para o catálogo.

Três regras que valem a pena saber:

- **Quem manda é o carnaval mais recente.** Cada música guarda de que ano veio o tom. Corrigir o repertório de 2027 depois de já ter escolhido o tom em 2028 não desfaz a escolha de 2028 — o repertório de 2027 guarda o que você digitou nele, mas o catálogo fica com o mais novo.
- **Campo em branco não apaga nada.** Cadastrar a música sem preencher Tom e Cantor(a) é o caminho normal, e deixar em branco não é uma decisão: o que já estava guardado continua lá. Para tirar um tom do catálogo, é preciso escrever outro por cima.
- **Corrigir o nome renomeia a entrada do catálogo**, em vez de criar uma segunda e abandonar a primeira com o tom certo.
- **Música nova entra no catálogo sozinha**, no momento em que você a cadastra no repertório de um carnaval. Não há passo separado.
- Música que veio da planilha antiga chega sem tom e sem cantor(a), porque aquela planilha não tinha esses campos. Da primeira vez você preenche; daí em diante ela volta preenchida.

> Duas coisas que a planilha trazia e eu resolvi na conversão: "MEL NA SUA BOCA" e "AMOR DE CHOCOLATE" apareciam em duas linhas cada, com anos diferentes, e viraram uma música só; e vários nomes tinham espaço sobrando no fim, o que impediria a música de casar entre os anos. Ficou uma pendência para você decidir: a música "SÓ PRO MEU PRAZER - FESTIVAL 2029" está marcada em 2026 e o 2029 parece erro de digitação. Não mexi no nome — corrija na tela de edição descrita abaixo.

**E se eu quiser comparar todos os carnavais de uma vez?** Painel admin → **"Histórico geral"**. São duas tabelas com uma coluna por carnaval:

- **Batuqueiros por carnaval** — todo mundo que já teve cadastro no site, tenha participado de um carnaval ou de todos. Cada célula mostra a posição da pessoa naquele ano (verde) quando ela tocou, "Não tocou" (amarelo) quando ela se inscreveu mas avisou que não ia tocar, e um traço quando ela não teve inscrição naquele carnaval. A última coluna conta em quantos carnavais a pessoa tocou.
- **Músicas por carnaval** — todo o repertório já cadastrado, em qualquer ano. Cada célula mostra em quantos ensaios daquele carnaval a música foi tocada (verde), "No repertório" (amarelo) quando ela foi cadastrada mas nunca ensaiada, e um traço quando não fazia parte do repertório daquele ano. A mesma música é reconhecida de um ano para o outro pelo nome.

O campo de busca no topo filtra as duas tabelas ao mesmo tempo, e os totais do rodapé acompanham o filtro. Como essa tela lê todos os carnavais de uma vez, ela é carregada sob demanda — se você acabou de mudar alguma coisa em outra tela, use o botão "Atualizar".

**Por que o identificador da edição é `2027-1` e não a data do desfile?** No Firestore, o identificador de um registro não pode ser alterado depois de criado — só copiando tudo para outro e apagando o original. Como a data do desfile costuma mudar depois de cadastrada, usá-la como identificador deixaria o nome permanentemente errado. O ano não muda, e o `-1`, `-2` cobre o caso de desfilar duas vezes no mesmo ano. A data do desfile fica num campo próprio, que você edita quando quiser — e é ela que aparece em todas as telas.

**Alguém pode se inscrever num carnaval que já passou?** Não. Só é possível se inscrever na edição que estiver aberta. Quem não participou de uma edição encerrada simplesmente não aparece nas listas daquele ano — e quem participou fica registrado ali para sempre, mesmo que saia da bateria depois.

**Tirei alguém da edição por engano. Perdi o cadastro dela?** Não. "Tirar da edição" remove só a inscrição naquele carnaval; o cadastro da pessoa e o histórico dela em outros anos continuam intactos. Ela aparece na seção "Cadastrados sem inscrição nesta edição" e pode se inscrever de novo entrando no site.

**Por que o campo de calendário pode mostrar mm/dd/aaaa em vez de dd/mm/aaaa?** Todo texto de data que o próprio site escreve (datas de nascimento, prazos de parcela, data de pagamento, data de ensaio) está sempre em dd/mm/aaaa. Só o "calendário" clicável (o ícone 📅 dentro do campo, ao editar) é um componente do navegador da pessoa, não do site — a grande maioria dos navegadores em português já mostra esse seletor em dd/mm/aaaa, mas em algum navegador configurado em outro idioma ele pode aparecer diferente. Isso não afeta o valor salvo, só a aparência do seletor.
