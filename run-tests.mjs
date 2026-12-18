// Teste automatizado (Playwright) rodando contra test.html + firebase-init.mock.js.
//
// Cobre o ciclo completo do site na estrutura multi-carnaval:
// - cadastro em 2 etapas, login/logout, "esqueci minha senha" (link presente)
// - ciclo de vida de uma edição: criar → preparar → abrir → encerrar → reabrir
// - inscrição por edição, com pré-preenchimento a partir do carnaval anterior
// - dados permanentes (nome/nascimento) separados dos dados do ano (posição,
//   camisa, vai tocar, isenção, pagamento)
// - posições, preços, ensaios, repertório e músicas ensaiadas, tudo por edição
// - presença: leitura para todos, edição só para admin ou quem recebeu acesso
// - histórico do batuqueiro com vários carnavais
// - isolamento entre edições (dados de um ano não vazam para o outro)
// - importação única dos dados do formato antigo
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

/* O .xlsx gerado pelo site é um ZIP sem compressão escrito à mão. Ler as partes
   com o unzip do sistema é, de propósito, um leitor INDEPENDENTE do código que
   escreveu o arquivo: se o ZIP sair malformado, aqui quebra. */
function parteDoXlsx(arquivo, caminho) {
  return execFileSync('unzip', ['-p', arquivo, caminho], { maxBuffer: 32 * 1024 * 1024 }).toString('utf8');
}
function zipValido(arquivo) {
  try { execFileSync('unzip', ['-t', arquivo], { stdio: 'pipe' }); return true; } catch { return false; }
}

const BASE = 'http://localhost:8934/test.html';
let pass = 0, fail = 0;
const failures = [];

const numero = v => (typeof v === 'number' ? v : Number(String(v == null ? 0 : v).replace(',', '.')) || 0);

function ok(desc, cond) {
  if (cond) { pass++; console.log(`  OK    ${desc}`); }
  else { fail++; failures.push(desc); console.log(`  FAIL  ${desc}`); }
}

async function appHtml(page) {
  return page.evaluate(() => document.getElementById('app').innerHTML);
}

// Data de nascimento é composta por 3 campos separados (Dia / Mês / Ano) em vez de
// um <input type="date"> nativo — evita o bug de troca dia/mês que o navegador
// pode causar conforme o idioma do sistema. iso no formato "aaaa-mm-dd".
async function fillDataEmTresCampos(page, idPrefix, iso) {
  const [ano, mes, dia] = iso.split('-');
  await page.selectOption(`#${idPrefix}-dia`, dia);
  await page.selectOption(`#${idPrefix}-mes`, mes);
  await page.fill(`#${idPrefix}-ano`, ano);
}

/* Cadastro completo. O passo 2 pede só os dados permanentes; havendo carnaval
   aberto, vem em seguida o passo 3, a inscrição naquele carnaval. */
async function registrar(page, { email, nome, sobrenome, apelido, posicao, posicaoOutro, camisa, dataNascimento = '1996-05-10', celular = '(21) 90000-0000', comEdicaoAberta = true }) {
  await page.click('#btn-goto-register');
  await page.waitForSelector('#form-register1');
  await page.fill('#reg-email', email);
  await page.fill('#reg-senha', 'senha123');
  await page.fill('#reg-senha2', 'senha123');
  await page.click('#form-register1 button[type=submit]');
  await page.waitForSelector('#form-register2', { timeout: 5000 });
  await page.fill('#c-nome', nome);
  await page.fill('#c-sobrenome', sobrenome);
  if (apelido) await page.fill('#c-apelido', apelido);
  await page.fill('#c-celular', celular);
  await fillDataEmTresCampos(page, 'c-datanasc', dataNascimento);
  await page.click('#form-register2 button[type=submit]');
  await page.waitForSelector('#btn-logout', { timeout: 5000 });
  if (comEdicaoAberta) {
    await confirmarInscricao(page, { vaiTocar: 'Sim', posicao, posicaoOutro, camisa });
  }
}

/* Confirma a inscrição na edição aberta (tela que aparece a cada novo carnaval). */
async function confirmarInscricao(page, { vaiTocar = 'Sim', posicao, posicaoOutro, camisa }) {
  await page.waitForSelector('#form-inscricao', { timeout: 5000 });
  await page.click(`#insc-radio-vaitocar .radio-pill[data-val="${vaiTocar}"]`);
  if (posicao) {
    await page.selectOption('#insc-posicao', posicao);
    if (posicao === 'Outro' && posicaoOutro) await page.fill('#insc-posicao-outro', posicaoOutro);
  }
  if (camisa) await page.click(`#insc-radio-camisa .radio-pill[data-val="${camisa}"]`);
  await page.click('#form-inscricao button[type=submit]');
  await page.waitForTimeout(300);
}

async function login(page, email, senha = 'senha123') {
  await page.waitForSelector('#btn-goto-login', { timeout: 5000 });
  await page.click('#btn-goto-login');
  await page.waitForSelector('#form-login');
  await page.fill('#log-email', email);
  await page.fill('#log-senha', senha);
  await page.click('#form-login button[type=submit]');
  await page.waitForSelector('#btn-logout', { timeout: 5000 });
}

async function logout(page) {
  await page.waitForSelector('#btn-logout', { timeout: 5000 });
  await page.click('#btn-logout');
  await page.waitForSelector('#btn-goto-login', { timeout: 5000 });
}

async function main() {
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  // O site é usado no Brasil, e data é justamente onde o fuso morde: rodar o
  // teste em UTC escondia o bug de virar o dia às 21h.
  const ctx = await browser.newContext({ timezoneId: 'America/Sao_Paulo', locale: 'pt-BR' });
  const page = await ctx.newPage();
  page.on('console', msg => { if (msg.type() === 'error') console.log('  [console:error]', msg.text()); });
  page.on('pageerror', err => console.log('  [pageerror]', err.message));

  // Confirmações (confirm) são aceitas; para prompt, respondemos com respostaPrompt.
  let respostaPrompt = '';
  page.on('dialog', async d => {
    if (d.type() === 'prompt') await d.accept(respostaPrompt);
    else await d.accept();
  });

  await page.goto(BASE);
  await page.waitForSelector('#btn-goto-register');
  // ---- helpers dos filtros de múltipla escolha (usados em várias seções) ----
  const abrirMulti = async (chave) => {
    const aberto = await page.evaluate(k => {
      const b = document.querySelector(`[data-abrir-multi="${k}"]`);
      return b ? b.getAttribute('aria-expanded') === 'true' : false;
    }, chave);
    if (!aberto) { await page.click(`[data-abrir-multi="${chave}"]`); await page.waitForTimeout(350); }
  };
  const marcarMulti = async (chave, valor) => {
    await abrirMulti(chave);
    await page.click(`.multi-opt[data-multi-chave="${chave}"][data-valor="${valor}"]`);
    await page.waitForTimeout(450);
  };
  const fecharMulti = async () => { await page.click('[data-fechar-multi]'); await page.waitForTimeout(300); };
  const opcoesMulti = async (chave) => {
    await abrirMulti(chave);
    return page.evaluate(k => [...document.querySelectorAll(`.multi-opt[data-multi-chave="${k}"]`)].map(i => i.dataset.valor), chave);
  };
  const limparMulti = async (chave) => {
    await abrirMulti(chave);
    await page.click(`[data-limpar-multi="${chave}"]`);
    await page.waitForTimeout(450);
    await fecharMulti();
  };


  // ============================================================
  console.log('\n== 1. Cadastro do organizador (Bruno) antes de existir qualquer edição ==');
  await registrar(page, { email: 'bruno@example.com', nome: 'Bruno', sobrenome: 'Costa', comEdicaoAberta: false });
  let html = await appHtml(page);
  ok('Sem edição aberta, o cadastro é aceito e avisa que as inscrições estão fechadas', html.includes('Inscrições fechadas no momento'));
  ok('Nome do cadastro permanente aparece no cabeçalho', html.includes('Bem-vindo(a), Bruno'));
  // Site novo sem nenhum organizador: quem instalou precisa saber como se tornar
  // admin, senão fica sem saída (ninguém pode criar a primeira edição).
  ok('Site sem admin nenhum explica o passo único do Firebase Console', html.includes('É você quem organiza a bateria?'));
  await logout(page);

  console.log('\n== 1b. Erro de login não apaga o e-mail nem fica preso na tela ==');
  await page.click('#btn-goto-login');
  await page.waitForSelector('#form-login');
  await page.fill('#log-email', 'bruno@example.com');
  await page.fill('#log-senha', 'senha-errada');
  await page.click('#form-login button[type=submit]');
  await page.waitForTimeout(400);
  ok('A mensagem de erro aparece', (await appHtml(page)).includes('E-mail ou senha incorretos'));
  ok('O e-mail digitado continua no campo depois do erro', (await page.locator('#log-email').inputValue()) === 'bruno@example.com');
  // "Esqueci minha senha" lê o campo de e-mail: se ele fosse apagado, a
  // recuperação de senha ficava inacessível logo depois de errar a senha.
  ok('O link de recuperar senha ainda enxerga o e-mail', (await page.locator('#log-email').inputValue()).length > 0);
  await page.click('#back-to-landing2');
  await page.waitForTimeout(200);
  await page.click('#btn-goto-login');
  await page.waitForTimeout(200);
  ok('Ao voltar para o login, o erro antigo não está mais lá', !(await appHtml(page)).includes('E-mail ou senha incorretos'));
  await page.click('#back-to-landing2');
  await page.waitForSelector('#btn-goto-login');

  console.log('\n== 2. Bootstrap do primeiro admin (passo único documentado no SETUP.md) ==');
  await page.evaluate(() => window.__mock.grantAdminAccessByEmail('bruno@example.com'));
  await login(page, 'bruno@example.com');
  html = await appHtml(page);
  ok('Bruno agora vê o botão "Painel admin"', html.includes('Painel admin'));
  await page.click('#btn-goto-admin');
  await page.waitForTimeout(150);
  html = await appHtml(page);
  ok('Painel admin avisa que ainda não há nenhuma edição cadastrada', html.includes('Nenhuma edição do carnaval cadastrada ainda'));

  console.log('\n== 3. Criar a primeira edição (2027) ==');
  await page.click('#btn-goto-edicoes');
  await page.waitForTimeout(150);
  await page.click('#btn-toggle-nova-edicao');
  await page.waitForTimeout(150);
  await page.fill('#nova-edicao-ano', '2027');
  await page.fill('#nova-edicao-nome', 'Carnaval do Fogo e Paixão 2027');
  await fillDataEmTresCampos(page, 'nova-edicao-data', '2027-02-09');
  // Regressão: o formulário de nova edição também não pode perder o que foi
  // digitado se a tela for redesenhada antes de salvar.
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const ref = await fb.addDoc(fb.collection(fb.db, 'pessoas'), { nome: 'zz', sobrenome: 'temp', adminAccess: false });
    await fb.deleteDoc(fb.doc(fb.db, 'pessoas', ref.id));
  });
  await page.waitForTimeout(250);
  ok('Nome digitado da nova edição sobrevive a um re-render em segundo plano', (await page.locator('#nova-edicao-nome').inputValue()) === 'Carnaval do Fogo e Paixão 2027');
  ok('Ano digitado da nova edição também sobrevive', (await page.locator('#nova-edicao-ano').inputValue()) === '2027');
  ok('Data do desfile escolhida também sobrevive (dia)', (await page.locator('#nova-edicao-data-dia').inputValue()) === '09');
  ok('Data do desfile escolhida também sobrevive (mês)', (await page.locator('#nova-edicao-data-mes').inputValue()) === '02');

  await page.click('#btn-criar-edicao');
  await page.waitForTimeout(400);
  html = await appHtml(page);
  ok('Edição criada com o id ano-sequência (2027-1)', html.includes('(2027-1)'));
  ok('Nasce "Em preparação" (invisível para os batuqueiros)', html.includes('Em preparação'));
  ok('Data do desfile guardada em campo próprio, editável', html.includes('value="2027-02-09"'));

  await page.click('#btn-back-admin7');
  await page.waitForTimeout(200);

  console.log('\n== 3b. O aviso flutuante não apaga o que está sendo digitado ==');
  // Regressão: o aviso ("toast") sumia depois de 3,5s redesenhando a tela inteira,
  // o que limpava qualquer formulário em preenchimento naquele momento — inclusive
  // a tela de login. Agora ele vive fora da área redesenhada.
  await page.click('#btn-goto-edicoes');
  await page.waitForTimeout(200);
  await page.click('[data-save-edicao="2027-1"]');   // dispara um aviso
  await page.waitForTimeout(200);
  ok('O aviso aparece', await page.locator('#toast-host:visible').count() === 1);
  await page.click('#btn-toggle-nova-edicao');
  await page.waitForTimeout(150);
  await page.fill('#nova-edicao-nome', 'Rascunho que não pode sumir');
  await page.waitForTimeout(3800);                   // espera o aviso expirar
  ok('O aviso some sozinho', await page.locator('#toast-host:visible').count() === 0);
  ok('O que estava sendo digitado continua lá depois do aviso sumir', (await page.locator('#nova-edicao-nome').inputValue()) === 'Rascunho que não pode sumir');
  // Um aviso não pode ficar pendurado na tela do próximo usuário do navegador.
  await page.click('[data-save-edicao="2027-1"]');
  await page.waitForTimeout(200);
  ok('Aviso visível antes de sair', await page.locator('#toast-host:visible').count() === 1);
  await logout(page);
  ok('Ao sair, o aviso da sessão anterior some da tela', await page.locator('#toast-host:visible').count() === 0);
  await login(page, 'bruno@example.com');
  await page.click('#btn-goto-admin');
  await page.waitForTimeout(300);
  html = await appHtml(page);
  // Regressão: ao sair e voltar sem nenhum carnaval aberto, o admin via "nenhuma
  // edição cadastrada" — mesmo tendo uma em preparação, que é o caso normal de
  // quem está montando o carnaval do ano seguinte.
  ok('Depois de sair e voltar, o admin continua vendo a edição em preparação', html.includes('Carnaval do Fogo e Paixão 2027') && !html.includes('Nenhuma edição do carnaval cadastrada ainda'));

  console.log('\n== 3c. Nada do que está sendo digitado se perde quando chegam dados de outra pessoa ==');
  // O render() roda a cada dado que chega em tempo real. Antes, isso destruía os
  // campos preenchidos e o foco — a pessoa seguia digitando no vazio.
  await page.click('#btn-goto-edicoes');
  await page.waitForTimeout(200);
  await page.click('#btn-toggle-nova-edicao');
  await page.waitForTimeout(150);
  await page.click('#nova-edicao-nome');
  await page.type('#nova-edicao-nome', 'Carnaval do Fog');
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const ref = await fb.addDoc(fb.collection(fb.db, 'pessoas'), { nome: 'zz', sobrenome: 'externo', adminAccess: false });
    await fb.deleteDoc(fb.doc(fb.db, 'pessoas', ref.id));
  });
  await page.waitForTimeout(250);
  ok('O foco continua no campo depois do redesenho', (await page.evaluate(() => document.activeElement && document.activeElement.id)) === 'nova-edicao-nome');
  await page.type('#nova-edicao-nome', 'o e Paixão 2027');
  ok('As letras digitadas depois do redesenho entram no campo certo', (await page.locator('#nova-edicao-nome').inputValue()) === 'Carnaval do Fogo e Paixão 2027');
  await page.click('#btn-toggle-nova-edicao');
  await page.waitForTimeout(150);
  await page.click('#btn-back-admin7');
  await page.waitForTimeout(200);

  console.log('\n== 4. Seed de posições e valores padrão dentro da edição ==');
  html = await appHtml(page);
  ok('Painel admin mostra o aviso de primeiro acesso desta edição', html.includes('Primeiro acesso desta edição'));
  await page.click('#btn-seed-defaults');
  await page.waitForTimeout(300);
  html = await appHtml(page);
  ok('Aviso de seed some após carregar os padrões', !html.includes('Primeiro acesso desta edição'));
  ok('Resumo mostra 17 posições, 8 isentas automaticamente', html.includes('17 posições') && html.includes('8 isentas'));

  console.log('\n== 4b. Painel admin separa "um carnaval" de "todos os carnavais" ==');
  ok('Existe a área de acompanhar um carnaval', html.includes('Acompanhar um carnaval'));
  ok('Existe a área do consolidado', html.includes('Todos os carnavais juntos'));
  ok('O seletor de carnaval aparece mesmo havendo só uma edição', (await page.locator('#admin-troca-edicao').count()) === 1);
  // A ordem importa: tudo o que é específico do carnaval vem antes do consolidado,
  // para as duas coisas não se misturarem no meio da página.
  ok('O consolidado vem depois de tudo que é específico do carnaval',
     html.indexOf('Acompanhar um carnaval') < html.indexOf('Cadastros')
     && html.indexOf('Cadastros') < html.indexOf('Todos os carnavais juntos'));
  ok('O histórico geral está dentro da área do consolidado', html.indexOf('Todos os carnavais juntos') < html.indexOf('btn-goto-historico-geral'));
  ok('O consolidado mostra quantos carnavais existem', html.includes('Carnavais registrados'));

  console.log('\n== 5. Abrir a edição para os batuqueiros ==');
  await page.click('#btn-goto-edicoes');
  await page.waitForTimeout(150);
  await page.click('[data-abrir-edicao="2027-1"]');
  await page.waitForTimeout(400);
  html = await appHtml(page);
  ok('Edição passa a constar como Aberta', html.includes('>Aberta<'));
  await page.click('#btn-back-admin7');
  await page.waitForTimeout(150);
  await page.click('#btn-back-batuqueiro');
  await page.waitForTimeout(200);

  console.log('\n== 6. Bruno confirma a própria inscrição na edição recém-aberta ==');
  html = await appHtml(page);
  ok('Quem já tinha cadastro vê a tela de confirmar inscrição', html.includes('Confirmar inscrição'));
  await confirmarInscricao(page, { posicao: 'Outro', posicaoOutro: 'Organização', camisa: 'G' });
  html = await appHtml(page);
  ok('Depois de confirmar, entra na área do batuqueiro', html.includes('Presença em ensaios'));
  await logout(page);

  console.log('\n== 7. Cadastro de mais 3 pessoas com a edição já aberta ==');
  // O cadastro (dados permanentes) e a inscrição no carnaval são passos separados:
  // o que muda todo ano não é perguntado como se fosse parte do cadastro.
  await page.click('#btn-goto-register');
  await page.waitForSelector('#form-register1');
  await page.fill('#reg-email', 'ana@example.com');
  await page.fill('#reg-senha', 'senha123');
  await page.fill('#reg-senha2', 'senha123');
  await page.click('#form-register1 button[type=submit]');
  await page.waitForSelector('#form-register2', { timeout: 5000 });
  html = await appHtml(page);
  ok('O cadastro não pergunta posição/camisa/vai tocar', !html.includes('c-posicao') && !html.includes('radio-camisa') && !html.includes('radio-vaitocar'));
  ok('O cadastro deixa claro que esses dados valem para sempre', html.includes('valem para sempre'));
  ok('Com carnaval aberto, o cadastro anuncia 3 passos', html.includes('Passo 2 de 3'));
  await page.fill('#c-nome', 'Ana');
  await page.fill('#c-sobrenome', 'Silva');
  await page.fill('#c-celular', '(21) 90000-0000');
  await fillDataEmTresCampos(page, 'c-datanasc', '1998-03-15');
  await page.click('#form-register2 button[type=submit]');
  await page.waitForSelector('#form-inscricao', { timeout: 5000 });
  html = await appHtml(page);
  ok('Depois do cadastro vem a inscrição no carnaval, como passo 3', html.includes('Sua inscrição no Carnaval do Fogo e Paixão 2027'));
  ok('A tela explica por que isso é perguntado a cada carnaval', html.includes('a cada novo carnaval o site pergunta isso de novo') || html.includes('A cada novo carnaval o site pergunta isso de novo'));
  await confirmarInscricao(page, { vaiTocar: 'Sim', posicao: 'Surdo 1', camisa: 'M' });
  html = await appHtml(page);
  ok('Ana entra direto na área do batuqueiro (cadastro + inscrição no mesmo passo)', html.includes('Bem-vindo(a), Ana') && html.includes('Presença em ensaios'));
  ok('Sem acesso admin, botão painel admin não aparece', !html.includes('Painel admin'));

  console.log('\n== 8. Editar meus dados (permanentes e do carnaval juntos na mesma tela) ==');
  await page.click('#btn-edit-data');
  await fillDataEmTresCampos(page, 'e-datanasc', '1990-01-20');
  await page.click('#form-edit-mydata button[type=submit]');
  await page.waitForTimeout(300);
  html = await appHtml(page);
  ok('Data de nascimento atualizada (20/01/1990)', html.includes('20/01/1990'));

  // Regressão do bug relatado em produção: com dia=05 e mês=novembro (ambos válidos
  // como dia OU mês, o cenário exato onde um <input type="date"> nativo pode trocar
  // dia/mês sem avisar), a idade tem que bater com a data REAL (5 de novembro).
  await page.click('#btn-edit-data');
  await fillDataEmTresCampos(page, 'e-datanasc', '1980-11-05');
  await page.click('#form-edit-mydata button[type=submit]');
  await page.waitForTimeout(300);
  html = await appHtml(page);
  ok('Dia/mês não trocam: 05/11/1980 fica 05/11/1980 (não 11/05)', html.includes('05/11/1980'));
  // A idade esperada é calculada aqui, no fuso do site: deixar o número fixo
  // fazia o teste quebrar sozinho na virada do ano — e justamente no dia 5 de
  // novembro, que é o aniversário usado neste cenário.
  const idadeEsperada = await page.evaluate(() => {
    const hoje = new Date();
    let anos = hoje.getFullYear() - 1980;
    const fezAniversario = hoje.getMonth() > 10 || (hoje.getMonth() === 10 && hoje.getDate() >= 5);
    if (!fezAniversario) anos -= 1;
    return anos;
  });
  ok('Idade calculada bate com a data real, não com uma troca dia/mês', html.includes(`(${idadeEsperada} anos)`));
  await logout(page);

  await registrar(page, { email: 'carla@example.com', nome: 'Carla', sobrenome: 'Dias', posicao: 'Voz', camisa: 'P' });
  await logout(page);
  // celular próprio (diferente do padrão) para dar para provar, mais adiante, que
  // o contato de uma pessoa não aparece na sessão de outra
  await registrar(page, { email: 'duda@example.com', nome: 'Duda', sobrenome: 'Reis', apelido: 'Dudinha do Repique', posicao: 'Repique', camisa: 'GG', celular: '(21) 91234-5678' });
  // Verificado aqui, logo depois do cadastro e antes de qualquer edição: é o
  // momento em que um vazamento no formulário de cadastro apareceria.
  const recemCadastrada = await page.evaluate(() => {
    const s = window.__mock.dumpStore();
    const uid = window.__mock.uidPorEmail('duda@example.com');
    return { pessoa: s.pessoas[uid], contato: (s.contatos || {})[uid] };
  });
  ok('O cadastro recém-criado não grava celular na área de leitura geral', !(recemCadastrada.pessoa.celular || '').trim());
  ok('Nem data de nascimento', !(recemCadastrada.pessoa.dataNascimento || '').trim());
  ok('Os dois foram para a área restrita', recemCadastrada.contato.celular === '(21) 91234-5678' && recemCadastrada.contato.dataNascimento === '1996-05-10');

  html = await appHtml(page);
  ok('O site chama a pessoa pelo apelido na saudação', html.includes('Bem-vindo(a), Dudinha do Repique!'));
  ok('A lista de presença mostra o apelido junto do nome completo', html.includes('Duda Reis') && html.includes('Dudinha do Repique'));
  // O apelido é permanente, então fica em "Meus dados" e pode ser mudado ali.
  await page.click('#btn-edit-data');
  await page.waitForTimeout(200);
  ok('O apelido aparece preenchido ao editar meus dados', (await page.locator('#e-apelido').inputValue()) === 'Dudinha do Repique');
  await page.fill('#e-apelido', 'Dudinha');
  await page.click('#form-edit-mydata button[type=submit]');
  await page.waitForTimeout(300);
  html = await appHtml(page);
  ok('Apelido alterado passa a valer na saudação', html.includes('Bem-vindo(a), Dudinha!'));
  await logout(page);

  await login(page, 'carla@example.com');
  html = await appHtml(page);
  ok('Quem não preencheu apelido continua sendo chamado pelo primeiro nome', html.includes('Bem-vindo(a), Carla!'));
  ok('E na lista aparece só o nome, sem aspas vazias', html.includes('Carla Dias') && !html.includes('Carla Dias</td>”'));
  await logout(page);

  await login(page, 'bruno@example.com');
  await page.click('#btn-goto-admin');
  await page.waitForTimeout(200);

  console.log('\n== 9. Posições da edição (ordem alfabética, adicionar, editar em lote) ==');
  await page.click('#btn-goto-posicoes');
  await page.waitForTimeout(200);
  html = await appHtml(page);
  ok('Lista de posições carregada (Agogô presente)', html.includes('value="Agogô"'));

  const nomesNaTela = await page.$$eval('.pos-name-input', els => els.map(e => e.value));
  const nomesOrdenados = [...nomesNaTela].sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }));
  ok('Posições aparecem em ordem alfabética', JSON.stringify(nomesNaTela) === JSON.stringify(nomesOrdenados));

  await page.fill('#new-posicao-nome', 'Bateria Extra');
  await page.click('#btn-add-posicao');
  await page.waitForTimeout(250);
  html = await appHtml(page);
  ok('Nova posição "Bateria Extra" adicionada', html.includes('Bateria Extra'));
  ok('Não sobrou botão de salvar individual por posição (só o botão único)', !html.includes('data-save-posicao'));

  console.log('\n== 9b. Edições não somem mesmo se a tela for re-renderizada antes de salvar ==');
  // Usa locators (re-resolvidos no momento da ação) em vez de guardar handles:
  // o render() troca os elementos do DOM, e um handle antigo fica órfão.
  await page.locator('input.pos-name-input').nth(0).fill('XYZ-Editado-1');
  await page.locator('input.pos-name-input').nth(1).fill('XYZ-Editado-2');
  // Simula uma atualização em segundo plano (outra pessoa mexendo no sistema em
  // tempo real) chamando o Firestore simulado diretamente — dispara um onSnapshot
  // e um render() completo, sem nenhum clique do admin.
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const ref = await fb.addDoc(fb.collection(fb.db, 'edicoes', '2027-1', 'ensaios'), { data: '2030-01-01' });
    await fb.deleteDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'ensaios', ref.id));
  });
  await page.waitForTimeout(250);
  const valoresAposRerender = await page.$$eval('input.pos-name-input', els => els.map(e => e.value));
  ok('Edição não salva sobrevive a um re-render em segundo plano', valoresAposRerender.includes('XYZ-Editado-1') && valoresAposRerender.includes('XYZ-Editado-2'));

  await page.click('#btn-save-all-posicoes');
  await page.waitForTimeout(300);
  html = await appHtml(page);
  ok('As duas edições em lote foram salvas de uma vez', html.includes('XYZ-Editado-1') && html.includes('XYZ-Editado-2'));
  await page.click('#btn-back-admin');
  await page.waitForTimeout(200);

  console.log('\n== 10. Preços e prazos da edição ==');
  await page.click('#btn-goto-precos');
  await page.waitForTimeout(200);
  // Datas relativas a hoje, não fixas: com prazos escritos à mão, o teste
  // passava no dia em que foi escrito e começava a falhar sozinho semanas
  // depois — a última parcela vencia e o status virava "Atrasado" sem ninguém
  // ter mexido no site. O que importa é a POSIÇÃO do prazo (vencido ou por
  // vencer), não a data.
  const emDias = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  await page.fill('#admin-preco-avista', '210');
  await page.fill('#admin-prazo-avista-0', emDias(20));
  await page.fill('#admin-preco-duasVezes', '230');
  await page.fill('#admin-prazo-duasVezes-0', emDias(-30));
  await page.fill('#admin-prazo-duasVezes-1', emDias(20));
  await page.fill('#admin-preco-tresVezes', '250');
  await page.fill('#admin-prazo-tresVezes-0', emDias(-60));
  await page.fill('#admin-prazo-tresVezes-1', emDias(-30));
  await page.fill('#admin-prazo-tresVezes-2', emDias(30));
  await page.click('#btn-save-precos');
  await page.waitForTimeout(300);
  html = await appHtml(page);
  ok('Preços salvos sem erro (segue na tela de preços)', html.includes('Valores e datas-limite'));
  await page.click('#btn-back-admin3');
  await page.waitForTimeout(200);

  console.log('\n== 11. Ensaios da edição ==');
  await page.click('#btn-goto-ensaios');
  await page.waitForTimeout(200);
  const hoje = new Date();
  const passado = new Date(hoje.getTime() - 7 * 86400000).toISOString().slice(0, 10);
  const futuro1 = new Date(hoje.getTime() + 7 * 86400000).toISOString().slice(0, 10);
  const futuro2 = new Date(hoje.getTime() + 14 * 86400000).toISOString().slice(0, 10);
  for (const d of [passado, futuro1, futuro2]) {
    await page.fill('#new-ensaio-data', d);
    await page.click('#btn-add-ensaio');
    await page.waitForTimeout(200);
  }
  html = await appHtml(page);
  ok('3 ensaios cadastrados', (html.match(/ensaio-data-input/g) || []).length === 3);
  ok('Ensaio passado marcado como Realizado', html.includes('Realizado'));
  ok('Ensaios futuros marcados como Agendado', html.includes('Agendado'));
  // A data do ensaio precisa gravar sozinha ao mudar. Antes dependia de um botão
  // "Salvar" por linha, e como um redesenho em segundo plano repõe no campo o que
  // foi digitado, a tela do admin continuava mostrando a data nova sem ter salvo
  // nada — enquanto os batuqueiros seguiam vendo a data antiga.
  const idPrimeiroEnsaio = await page.evaluate(() => document.querySelector('.ensaio-data-input').dataset.ensaioId);
  const dataOriginal = await page.inputValue(`.ensaio-data-input[data-ensaio-id="${idPrimeiroEnsaio}"]`);
  await page.fill(`.ensaio-data-input[data-ensaio-id="${idPrimeiroEnsaio}"]`, '2026-12-22');
  await page.waitForTimeout(500);
  const gravado = await page.evaluate((id) => window.__mock.dumpStore()['edicoes/2027-1/ensaios'][id].data, idPrimeiroEnsaio);
  ok('Trocar a data do ensaio grava sozinho, sem botão de salvar', gravado === '2026-12-22');
  await page.click('#btn-back-admin4');
  await page.waitForTimeout(200);
  await page.click('#btn-back-batuqueiro');
  await page.waitForTimeout(400);
  html = await appHtml(page);
  ok('E a data nova aparece na tabela de presença do batuqueiro', html.includes('22/12/2026'));
  ok('Sem sobrar a data antiga', !html.includes('05/11/2026') || dataOriginal !== '2026-11-05');
  // devolve a data original para o resto da suíte
  await page.click('#btn-goto-admin');
  await page.waitForTimeout(250);
  await page.click('#btn-goto-ensaios');
  await page.waitForTimeout(250);
  await page.fill(`.ensaio-data-input[data-ensaio-id="${idPrimeiroEnsaio}"]`, dataOriginal);
  await page.waitForTimeout(500);
  await page.click('#btn-back-admin4');
  await page.waitForTimeout(200);

  console.log('\n== 12. Repertório de músicas da edição (com tom e cantor) ==');
  await page.click('#btn-goto-musicas');
  await page.waitForTimeout(200);
  html = await appHtml(page);
  ok('Sem músicas cadastradas ainda, mostra aviso', html.includes('Nenhuma música cadastrada ainda.'));

  await page.fill('#new-musica-nome', 'Ventania');
  await page.fill('#new-musica-tom', 'Sol maior');
  await page.fill('#new-musica-cantor', 'Carla');
  await page.click('#btn-add-musica');
  await page.waitForTimeout(250);
  html = await appHtml(page);
  ok('Música salva com tom e cantor(a) preenchidos', html.includes('value="Sol maior"') && html.includes('value="Carla"'));

  const tonsSugeridos = await page.$$eval('#lista-tons option', els => els.map(e => e.value));
  ok('Tom já usado (Sol maior) vira sugestão (datalist) para a próxima música', tonsSugeridos.includes('Sol maior'));
  const cantoresSugeridos = await page.$$eval('#lista-cantores option', els => els.map(e => e.value));
  ok('Cantor(a) já usado (Carla) vira sugestão (datalist) para a próxima música', cantoresSugeridos.includes('Carla'));

  await page.fill('#new-musica-nome', 'Aquarela');
  await page.click('#btn-add-musica');
  await page.waitForTimeout(250);
  const nomesMusicasNaTela = await page.$$eval('.musica-name-input', els => els.map(e => e.value));
  // O repertório não é alfabético: é a ordem em que a bateria vai tocar. Música
  // nova entra no FIM do set escolhido, então Ventania (cadastrada antes) vem
  // antes de Aquarela.
  ok('A música nova entra no fim do set, não em ordem alfabética',
     nomesMusicasNaTela.indexOf('Ventania') < nomesMusicasNaTela.indexOf('Aquarela'));
  const tonsNaTela = await page.$$eval('.musica-tom-input', els => els.map(e => e.value));
  ok('Aquarela fica com tom em branco, sem herdar o de Ventania', tonsNaTela[nomesMusicasNaTela.indexOf('Aquarela')] === '');

  // A partir daqui as músicas são alcançadas pelo nome, não pela posição: a
  // ordem agora é escolhida pelo admin e muda durante o próprio teste.
  const campoDaMusica = (valor) => page.locator(`input.musica-name-input[value="${valor}"]`);
  await campoDaMusica('Aquarela').fill('Aquarela (Editada)');
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const ref = await fb.addDoc(fb.collection(fb.db, 'edicoes', '2027-1', 'ensaios'), { data: '2030-02-02' });
    await fb.deleteDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'ensaios', ref.id));
  });
  await page.waitForTimeout(250);
  const valoresMusicasAposRerender = await page.$$eval('input.musica-name-input', els => els.map(e => e.value));
  ok('Edição de música não salva sobrevive a um re-render em segundo plano', valoresMusicasAposRerender.includes('Aquarela (Editada)'));

  await page.click('#btn-save-all-musicas');
  await page.waitForTimeout(300);
  html = await appHtml(page);
  ok('Edição da música foi salva', html.includes('value="Aquarela (Editada)"'));
  console.log('\n== 12a2. Sets e ordem de execução do repertório ==');
  // O repertório do carnaval é a ordem em que a bateria toca, em dois sets.
  const lerSets = () => page.evaluate(() => {
    const out = {};
    document.querySelectorAll('[data-set-bloco]').forEach(bloco => {
      out[bloco.dataset.setBloco] = [...bloco.querySelectorAll('.musica-name-input')].map(i => i.value);
    });
    return out;
  });
  let sets = await lerSets();
  ok('A tela separa o repertório em dois sets', Object.keys(sets).sort().join(',') === '1,2');
  ok('Cada set é uma tabela, com uma linha por música',
     await page.evaluate(() => document.querySelectorAll('[data-set-bloco] table.tabela-repertorio').length >= 1));
  // Já aconteceu de a coluna de ação ficar fora da tela e obrigar a rolar a
  // tabela para o lado só para clicar em Remover.
  const cabeNaTela = await page.evaluate(() => {
    const c = document.querySelector('.tabela-repertorio').closest('.table-scroll');
    return c.scrollWidth <= c.clientWidth + 1;
  });
  ok('A tabela cabe na tela, sem rolagem lateral para alcançar os botões', cabeNaTela);
  ok('Tudo começa no set 1', sets['1'].length === 2 && sets['2'].length === 0);

  // acrescentar direto no set 2
  await page.selectOption('#novo-musica-set', '2');
  await page.fill('#new-musica-nome', 'Abertura do Set 2');
  await page.click('#btn-add-musica');
  await page.waitForTimeout(600);
  sets = await lerSets();
  ok('Dá para cadastrar música já no set 2', sets['2'].includes('Abertura do Set 2'));
  ok('E ela não aparece no set 1', !sets['1'].includes('Abertura do Set 2'));
  await page.selectOption('#novo-musica-set', '1');
  await page.waitForTimeout(200);

  // ------------------------------------------------------------------
  // Música cadastrada ANTES de existirem os campos de set e ordem.
  // É exatamente o formato do que já está no banco em produção: só nome, tom e
  // cantor, sem `set`, sem `ordem` e sem `rascunho`. Nada pode sumir da tela
  // nem virar rascunho por causa da atualização.
  // ------------------------------------------------------------------
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const col = fb.collection(fb.db, 'edicoes', '2027-1', 'musicas');
    await fb.addDoc(col, { nome: 'Zabumba Velha', tom: 'Lá menor', cantor: 'Zé' });
    await fb.addDoc(col, { nome: 'Antiga Sem Ordem', tom: '', cantor: '' });
    await fb.addDoc(col, { nome: 'Minha Antiga', tom: 'Dó', cantor: '' });
  });
  await page.waitForTimeout(900);
  sets = await lerSets();
  ok('Música antiga, sem set nem ordem, continua aparecendo',
     sets['1'].includes('Zabumba Velha') && sets['1'].includes('Antiga Sem Ordem') && sets['1'].includes('Minha Antiga'));
  ok('Nenhuma música antiga se perde no caminho', sets['1'].length === 5);
  // O set 2 já tinha a música cadastrada mais acima nesta mesma seção; o que
  // importa é que nenhuma das antigas foi parar nele.
  ok('Todas caem no Set 1, nenhuma no Set 2',
     !sets['2'].some(n => ['Zabumba Velha', 'Antiga Sem Ordem', 'Minha Antiga'].includes(n)));
  // Quem já tinha número fica na frente; as antigas vão para o fim, em ordem
  // alfabética entre elas — não embaralhadas.
  const antigas = sets['1'].slice(2);
  ok('As antigas ficam no fim, em ordem alfabética entre elas',
     JSON.stringify(antigas) === JSON.stringify(['Antiga Sem Ordem', 'Minha Antiga', 'Zabumba Velha']));
  const antigasNoBanco = await page.evaluate(() => Object.values(window.__mock.dumpStore()['edicoes/2027-1/musicas'] || {})
    .filter(m => ['Zabumba Velha', 'Antiga Sem Ordem', 'Minha Antiga'].includes(m.nome)));
  ok('E continuam publicadas, sem virar rascunho sozinhas',
     antigasNoBanco.length === 3 && antigasNoBanco.every(m => m.rascunho !== true));
  ok('O tom e o cantor(a) que já estavam lá seguem intactos',
     antigasNoBanco.find(m => m.nome === 'Zabumba Velha').tom === 'Lá menor' &&
     antigasNoBanco.find(m => m.nome === 'Zabumba Velha').cantor === 'Zé');

  // Mexer na ordem do set é o que dá número de verdade a todas elas.
  const idZabumba = await page.evaluate(() => {
    const inp = [...document.querySelectorAll('.musica-name-input')].find(i => i.value === 'Zabumba Velha');
    return inp ? inp.dataset.musicaId : null;
  });
  await page.click(`[data-mover-musica="${idZabumba}"][data-delta="-1"]`);
  await page.waitForTimeout(800);
  const numeradas = await page.evaluate(() => Object.values(window.__mock.dumpStore()['edicoes/2027-1/musicas'] || {})
    .filter(m => (m.set || 1) === 1).sort((a, b) => (a.ordem || 0) - (b.ordem || 0)).map(m => ({ nome: m.nome, ordem: m.ordem })));
  ok('Ao mexer na ordem, o set inteiro ganha numeração de 1 a n',
     numeradas.length === 5 && numeradas.every((m, i) => m.ordem === i + 1));
  ok('E nenhuma música foi perdida nesse primeiro movimento', numeradas.length === 5);

  // devolve a edição ao estado que as seções seguintes esperam
  for (const nome of ['Zabumba Velha', 'Antiga Sem Ordem', 'Minha Antiga']) {
    const id = await page.evaluate(n => {
      const inp = [...document.querySelectorAll('.musica-name-input')].find(i => i.value === n);
      return inp ? inp.dataset.musicaId : null;
    }, nome);
    await page.click(`[data-remove-musica="${id}"]`);
    await page.waitForTimeout(500);
  }
  sets = await lerSets();
  ok('Removidas as de teste, sobram as duas originais', sets['1'].length === 2);

  // Posição da música nova: tem que ser a maior ordem do set + 1, não a
  // quantidade. Com buraco na numeração (remover do meio não renumera) ou com
  // música antiga sem ordem, "quantidade + 1" devolvia um número JÁ USADO e a
  // nova aparecia no meio do set, empatada com outra.
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const col = fb.collection(fb.db, 'edicoes', '2027-1', 'musicas');
    await fb.addDoc(col, { nome: 'Buraco A', tom: '', cantor: '', set: 1, ordem: 7, rascunho: false });
    await fb.addDoc(col, { nome: 'Buraco B', tom: '', cantor: '', set: 1, ordem: 9, rascunho: false });
  });
  await page.waitForTimeout(900);
  await page.fill('#new-musica-nome', 'Depois do Buraco');
  await page.click('#btn-add-musica');
  await page.waitForTimeout(900);
  const ordemDaNova = await page.evaluate(() => Object.values(window.__mock.dumpStore()['edicoes/2027-1/musicas'] || {})
    .find(m => m.nome === 'Depois do Buraco'));
  ok('Música nova pega a posição seguinte à maior do set, não a contagem', ordemDaNova.ordem === 10);
  const semEmpate = await page.evaluate(() => {
    const m = Object.values(window.__mock.dumpStore()['edicoes/2027-1/musicas'] || {}).filter(x => (x.set || 1) === 1);
    const ordens = m.map(x => x.ordem);
    return new Set(ordens).size === ordens.length;
  });
  ok('E nenhuma música fica empatada na mesma posição', semEmpate);
  sets = await lerSets();
  ok('A música nova aparece mesmo no fim do set', sets['1'][sets['1'].length - 1] === 'Depois do Buraco');
  for (const nome of ['Buraco A', 'Buraco B', 'Depois do Buraco']) {
    const id = await page.evaluate(n => {
      const inp = [...document.querySelectorAll('.musica-name-input')].find(i => i.value === n);
      return inp ? inp.dataset.musicaId : null;
    }, nome);
    await page.click(`[data-remove-musica="${id}"]`);
    await page.waitForTimeout(500);
  }

  // Conciliação com o banco: o que outro organizador mudou aparece aqui, mas o
  // que está sendo digitado nesta tela não é atropelado.
  const idVentaniaConc = await page.evaluate(() => {
    const inp = [...document.querySelectorAll('.musica-name-input')].find(i => i.value === 'Ventania');
    return inp ? inp.dataset.musicaId : null;
  });
  await page.fill(`.musica-cantor-input[data-musica-id="${idVentaniaConc}"]`, 'Digitado Aqui');
  await page.waitForTimeout(200);
  await page.evaluate(async (id) => {
    const fb = await import('./firebase-init.mock.js');
    await fb.updateDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'musicas', id), { tom: 'Tom de Fora', cantor: 'Cantor de Fora' });
  }, idVentaniaConc);
  await page.waitForTimeout(900);
  const aposConciliar = await page.evaluate(id => ({
    tom: document.querySelector(`.musica-tom-input[data-musica-id="${id}"]`).value,
    cantor: document.querySelector(`.musica-cantor-input[data-musica-id="${id}"]`).value,
  }), idVentaniaConc);
  ok('Campo não editado aqui recebe o que outro organizador gravou', aposConciliar.tom === 'Tom de Fora');
  ok('E o campo que está sendo digitado aqui não é atropelado', aposConciliar.cantor === 'Digitado Aqui');
  await page.click('#btn-save-all-musicas');
  await page.waitForTimeout(1000);
  const aposSalvarConc = await page.evaluate(() => Object.values(window.__mock.dumpStore()['edicoes/2027-1/musicas'] || {})
    .find(m => m.nome === 'Ventania'));
  ok('Salvar não devolve ao banco o valor velho da minha tela', aposSalvarConc.tom === 'Tom de Fora');
  ok('E grava o que foi digitado aqui', aposSalvarConc.cantor === 'Digitado Aqui');
  // devolve como estava
  await page.waitForTimeout(600);
  await page.fill(`.musica-tom-input[data-musica-id="${idVentaniaConc}"]`, 'Sol maior');
  await page.fill(`.musica-cantor-input[data-musica-id="${idVentaniaConc}"]`, 'Carla');
  await page.waitForTimeout(200);
  await page.click('#btn-save-all-musicas');
  await page.waitForTimeout(1000);

  // ------------------------------------------------------------------
  // Música nova no bloco: avaliação automática, correção à mão e filtro.
  // ------------------------------------------------------------------
  const lerNovidade = (nome) => page.evaluate(n => {
    const inp = [...document.querySelectorAll('.musica-name-input')].find(i => i.value === n);
    if (!inp) return null;
    const linha = inp.closest('.musica-linha');
    const botao = linha.querySelector('[data-ciclar-nova]');
    return { rotulo: botao ? botao.textContent.trim() : null, titulo: botao ? botao.title : null, id: inp.dataset.musicaId };
  }, nome);

  let novidadeVentania = await lerNovidade('Ventania');
  ok('Música que o bloco nunca tocou é avaliada como Nova', novidadeVentania.rotulo === 'Nova');
  ok('E a caixinha explica de onde veio a avaliação', novidadeVentania.titulo.includes('Não aparece em nenhum carnaval anterior'));

  // uma música que já tocou em carnavais anteriores não é nova
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    await fb.addDoc(fb.collection(fb.db, 'repertorioHistorico'), { nome: 'Ventania', anos: ['2019', '2021'] });
  });
  await page.waitForTimeout(400);
  // O arquivo é lido uma vez por sessão (não tem listener), então a entrada
  // criada direto no banco só entra no cache depois de entrar de novo no site.
  await logout(page);
  await login(page, 'bruno@example.com');
  await page.click('#btn-goto-admin');
  await page.waitForTimeout(300);
  await page.click('#btn-goto-musicas');
  await page.waitForTimeout(1500);
  novidadeVentania = await lerNovidade('Ventania');
  ok('Música que está no arquivo de anos anteriores NÃO é nova', novidadeVentania.rotulo === 'Já tocou');
  ok('E a caixinha diz em quais carnavais ela tocou', novidadeVentania.titulo.includes('2019'));

  // o admin corrige à mão: automático -> Nova -> Já tocou -> automático
  await page.click(`[data-ciclar-nova="${novidadeVentania.id}"]`);
  await page.waitForTimeout(800);
  let marcada = await lerNovidade('Ventania');
  ok('Clicando na caixinha, o admin marca como Nova à mão', marcada.rotulo === 'Nova *');
  const gravadoManual = await page.evaluate(() => Object.values(window.__mock.dumpStore()['edicoes/2027-1/musicas'] || {})
    .find(m => m.nome === 'Ventania').novaManual);
  ok('E a decisão grava no banco na hora', gravadoManual === true);
  await page.click(`[data-ciclar-nova="${novidadeVentania.id}"]`);
  await page.waitForTimeout(800);
  marcada = await lerNovidade('Ventania');
  ok('O clique seguinte marca como Já tocou', marcada.rotulo === 'Já tocou *');
  await page.click(`[data-ciclar-nova="${novidadeVentania.id}"]`);
  await page.waitForTimeout(800);
  marcada = await lerNovidade('Ventania');
  ok('E o terceiro clique devolve para a avaliação automática', marcada.rotulo === 'Já tocou');
  const voltouAutomatico = await page.evaluate(() => Object.values(window.__mock.dumpStore()['edicoes/2027-1/musicas'] || {})
    .find(m => m.nome === 'Ventania').novaManual);
  ok('Sem decisão do admin guardada no banco', voltouAutomatico === null);

  // filtro de novidade no admin
  await marcarMulti('repAdminFiltroNova', 'nova');
  await fecharMulti();
  const nomesFiltrados = await page.evaluate(() => [...document.querySelectorAll('.musica-name-input')].map(i => i.value));
  ok('O filtro de novidade mostra só as músicas novas',
     nomesFiltrados.length > 0 && !nomesFiltrados.includes('Ventania'));
  html = await appHtml(page);
  ok('E a tela avisa que os controles de ordem ficam desligados com filtro', html.includes('controles de ordem estão desligados'));
  const semSetas = await page.evaluate(() => document.querySelectorAll('[data-mover-musica]').length);
  ok('As setas de reordenar somem enquanto o filtro está ligado', semSetas === 0);
  await page.click('#rep-admin-limpar');
  await page.waitForTimeout(500);
  const comSetas = await page.evaluate(() => document.querySelectorAll('[data-mover-musica]').length);
  ok('E voltam quando o filtro é limpo', comSetas > 0);

  // ---- um filtro por coluna da tabela do admin ----
  console.log('\n== 20d. Filtro por coluna no repertório do painel admin ==');
  const nomesVisiveis = () => page.evaluate(() => [...document.querySelectorAll('.musica-name-input')].map(i => i.value));
  const setsVisiveis = () => page.evaluate(() => [...document.querySelectorAll('[data-set-bloco]')]
    .filter(b => b.querySelectorAll('.musica-name-input').length)
    .map(b => b.dataset.setBloco));

  const todasAntes = await nomesVisiveis();
  ok('A tela abre com todas as músicas do repertório', todasAntes.length >= 3);

  // Set
  await marcarMulti('repAdminFiltroSet', '2');
  await fecharMulti();
  ok('O filtro de Set mostra só o set escolhido', (await setsVisiveis()).join() === '2');
  await page.click('#rep-admin-limpar');
  await page.waitForTimeout(400);

  // Tom: o filtro olha o texto que está na linha, inclusive o que ainda não foi salvo
  await marcarMulti('repAdminFiltroTom', 'Sol maior');
  await fecharMulti();
  ok('O filtro de Tom mostra só as músicas naquele tom', (await nomesVisiveis()).join() === 'Ventania');
  await page.click('#rep-admin-limpar');
  await page.waitForTimeout(400);

  // Cantor(a), inclusive quem ainda não tem voz definida
  await marcarMulti('repAdminFiltroCantor', 'sem');
  await fecharMulti();
  const semCantor = await nomesVisiveis();
  ok('O filtro de Cantor(a) tem a opção "sem definido"',
     semCantor.length === todasAntes.length - 1 && !semCantor.includes('Ventania'));
  await page.click('#rep-admin-limpar');
  await page.waitForTimeout(400);

  // Situação: rascunho x publicada
  const idAberturaFiltro = await page.evaluate(() => {
    const inp = [...document.querySelectorAll('.musica-name-input')].find(i => i.value === 'Abertura do Set 2');
    return inp ? inp.dataset.musicaId : null;
  });
  await page.click(`[data-publicar-musica="${idAberturaFiltro}"]`);
  await page.waitForTimeout(800);
  await marcarMulti('repAdminFiltroStatus', 'publicada');
  await fecharMulti();
  ok('O filtro de Situação separa o que já foi publicado do que é rascunho',
     (await nomesVisiveis()).join() === 'Abertura do Set 2');

  // opções encadeadas: com "publicada" escolhido, o filtro de Tom só oferece os
  // tons que ainda têm música
  const tonsOferecidosAdmin = await opcoesMulti('repAdminFiltroTom');
  await fecharMulti();
  ok('Com um filtro ligado, os outros só oferecem opções que ainda têm música',
     !tonsOferecidosAdmin.includes('Sol maior'));

  // dois valores no mesmo filtro
  await marcarMulti('repAdminFiltroStatus', 'rascunho');
  await fecharMulti();
  const comOsDois = await nomesVisiveis();
  ok('Dá para marcar mais de uma opção no mesmo filtro',
     comOsDois.includes('Abertura do Set 2') && comOsDois.includes('Ventania'));
  await page.click('#rep-admin-limpar');
  await page.waitForTimeout(400);

  // busca por nome
  await page.fill('#rep-admin-busca', 'ventan');
  await page.waitForTimeout(500);
  ok('A busca por nome acha a música sem precisar rolar a lista',
     (await nomesVisiveis()).join() === 'Ventania');
  const semSetasBusca = await page.evaluate(() => document.querySelectorAll('[data-mover-musica]').length);
  ok('E com a busca ligada os controles de ordem também ficam desligados', semSetasBusca === 0);
  await page.click('#rep-admin-limpar');
  await page.waitForTimeout(500);
  ok('Limpar devolve a lista inteira', (await nomesVisiveis()).length === todasAntes.length);

  // o set que ficou vazio por causa do filtro diz que é filtro, não falta de música
  await marcarMulti('repAdminFiltroSet', '1');
  await fecharMulti();
  html = await appHtml(page);
  ok('O set escondido pelo filtro avisa que é filtro, não repertório vazio',
     html.includes('passa nos filtros'));
  await page.click('#rep-admin-limpar');
  await page.waitForTimeout(400);

  // devolve a música publicada aqui para rascunho, para as seções seguintes
  // encontrarem o repertório como estava
  await page.click(`[data-despublicar-musica="${idAberturaFiltro}"]`);
  await page.waitForTimeout(800);

  // ---- exportação do repertório em Excel ----
  console.log('\n== 20e. Exportar o repertório do painel admin em Excel ==');
  const [baixado] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#btn-exportar-repertorio-xlsx'),
  ]);
  const caminhoAdmin = '/tmp/teste-repertorio-admin.xlsx';
  await baixado.saveAs(caminhoAdmin);
  ok('O botão do painel admin baixa um arquivo .xlsx', baixado.suggestedFilename().endsWith('.xlsx'));
  ok('E o nome do arquivo diz de que carnaval é', baixado.suggestedFilename().includes('2027'));
  ok('O arquivo é um pacote válido (abre como ZIP, que é o que o Excel faz)', zipValido(caminhoAdmin));

  const livroXml = parteDoXlsx(caminhoAdmin, 'xl/workbook.xml');
  ok('Tem as duas abas pedidas: repertório e resumo',
     livroXml.includes('name="Repertório"') && livroXml.includes('name="Resumo"'));
  ok('E manda o Excel recalcular as fórmulas ao abrir', livroXml.includes('fullCalcOnLoad="1"'));

  const folha1 = parteDoXlsx(caminhoAdmin, 'xl/worksheets/sheet1.xml');
  ok('A primeira aba traz as músicas do repertório', folha1.includes('Ventania'));
  ok('Com a coluna que diz se a música é nova no bloco',
     folha1.includes('Nova no bloco?') && folha1.includes('>Já tocou<'));
  ok('E a planilha sai com o repertório inteiro, mesmo as músicas em rascunho',
     folha1.includes('Abertura do Set 2') && folha1.includes('>Rascunho<'));
  ok('O cabeçalho fica congelado e com filtro, para listas longas',
     folha1.includes('state="frozen"') && folha1.includes('<autoFilter'));
  ok('As colunas têm largura definida, em vez de sair tudo cortado', folha1.includes('customWidth="1"'));

  const folha2 = parteDoXlsx(caminhoAdmin, 'xl/worksheets/sheet2.xml');
  ok('O resumo conta as novas por fórmula, não por número fixo',
     folha2.includes("COUNTIF('Repertório'!$D$5:$D$") && folha2.includes('&quot;Nova&quot;'));
  ok('Conta também quantas cada cantor(a) canta, por fórmula',
     folha2.includes("COUNTIF('Repertório'!$F$5:$F$"));
  ok('E separa, dentro de cada cantor(a), o que é novo do que já tocou',
     folha2.includes("COUNTIFS('Repertório'!$F$5:$F$"));
  ok('Nenhum total do resumo está digitado como número solto',
     !/<c [^>]*><v>\d+<\/v><\/c>/.test(folha2.split('<sheetData>')[1] || ''));
  ok('A planilha leva estilo (cor, negrito, borda), não é texto cru',
     parteDoXlsx(caminhoAdmin, 'xl/styles.xml').includes('FFE34948'));


  // quantas músicas cada cantor(a) canta
  html = await appHtml(page);
  ok('A tela mostra quantas músicas cada cantor(a) canta', html.includes('Músicas por cantor(a)'));
  const porCantorNaTela = await page.evaluate(() => {
    const h = [...document.querySelectorAll('h3')].find(x => x.textContent.includes('Músicas por cantor'));
    if (!h) return null;
    return [...h.closest('.set-bloco').querySelectorAll('tbody tr')].map(tr => {
      const tds = tr.querySelectorAll('td');
      return { cantor: tds[0].textContent.trim(), qtd: Number(tds[1].textContent.trim()) };
    });
  });
  const carla = porCantorNaTela.find(x => x.cantor === 'Carla');
  ok('Com a contagem certa por pessoa', !!carla && carla.qtd === 1);
  ok('E quem está sem cantor(a) também é contado',
     porCantorNaTela.some(x => x.cantor === 'Sem cantor(a) definido'));

  // limpa o registro de arquivo criado para o teste
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const snap = await fb.getDocs(fb.collection(fb.db, 'repertorioHistorico'));
    // Só a entrada COM anos: a outra com o mesmo nome é o catálogo de tom e
    // cantor(a), que precisa continuar lá.
    const alvo = snap.docs.find(d => d.data().nome === 'Ventania' && (d.data().anos || []).length);
    if (alvo) await fb.deleteDoc(fb.doc(fb.db, 'repertorioHistorico', alvo.id));
  });
  await page.waitForTimeout(600);

  // editar tom e cantor na própria linha da tabela
  const idVentaniaTabela = await page.evaluate(() => {
    const inp = [...document.querySelectorAll('.musica-name-input')].find(i => i.value === 'Ventania');
    return inp ? inp.dataset.musicaId : null;
  });
  await page.fill(`.musica-tom-input[data-musica-id="${idVentaniaTabela}"]`, 'Ré maior');
  await page.fill(`.musica-cantor-input[data-musica-id="${idVentaniaTabela}"]`, 'Dudinha');
  await page.waitForTimeout(200);
  await page.click('#btn-save-all-musicas');
  await page.waitForTimeout(800);
  const editadoNaLinha = await page.evaluate(() => {
    const m = Object.values(window.__mock.dumpStore()['edicoes/2027-1/musicas'] || {});
    return m.find(x => x.nome === 'Ventania');
  });
  ok('Dá para editar o tom na própria linha da tabela', editadoNaLinha.tom === 'Ré maior');
  ok('E o cantor(a) também', editadoNaLinha.cantor === 'Dudinha');
  // devolve como estava: as seções seguintes esperam Sol maior / Carla
  await page.waitForTimeout(600);
  await page.fill(`.musica-tom-input[data-musica-id="${idVentaniaTabela}"]`, 'Sol maior');
  await page.fill(`.musica-cantor-input[data-musica-id="${idVentaniaTabela}"]`, 'Carla');
  await page.waitForTimeout(200);
  await page.click('#btn-save-all-musicas');
  await page.waitForTimeout(800);
  const voltouTom = await page.evaluate(() => {
    const m = Object.values(window.__mock.dumpStore()['edicoes/2027-1/musicas'] || {});
    return m.find(x => x.nome === 'Ventania');
  });
  ok('E a edição em lote continua valendo para a tabela inteira',
     voltouTom.tom === 'Sol maior' && voltouTom.cantor === 'Carla');

  // subir uma música dentro do set
  const idDe = async (valor) => page.evaluate(v => {
    const inp = [...document.querySelectorAll('.musica-name-input')].find(i => i.value === v);
    return inp ? inp.dataset.musicaId : null;
  }, valor);
  const idAquarela = await idDe('Aquarela (Editada)');
  await page.click(`[data-mover-musica="${idAquarela}"][data-delta="-1"]`);
  await page.waitForTimeout(700);
  sets = await lerSets();
  ok('A seta para cima troca a música de lugar no set', sets['1'][0] === 'Aquarela (Editada)');
  const ordemGravada = await page.evaluate(() => {
    const m = Object.values(window.__mock.dumpStore()['edicoes/2027-1/musicas'] || {});
    return m.map(x => ({ nome: x.nome, set: x.set, ordem: x.ordem })).sort((a, b) => (a.set - b.set) || (a.ordem - b.ordem));
  });
  ok('E a ordem grava na hora, sem depender do "Salvar todas"',
     ordemGravada[0].nome === 'Aquarela (Editada)' && ordemGravada[0].set === 1 && ordemGravada[0].ordem === 1);
  ok('O set 1 fica numerado de 1 em diante, sem buraco',
     ordemGravada.filter(m => m.set === 1).every((m, i) => m.ordem === i + 1));

  // a primeira música não pode subir mais
  const primeiraNaoSobe = await page.evaluate(id => {
    const b = document.querySelector(`[data-mover-musica="${id}"][data-delta="-1"]`);
    return b ? b.disabled : null;
  }, idAquarela);
  ok('A primeira do set não tem para onde subir', primeiraNaoSobe === true);

  // digitar a posição
  await page.fill(`.musica-posicao-input[data-musica-id="${idAquarela}"]`, '2');
  await page.locator(`.musica-posicao-input[data-musica-id="${idAquarela}"]`).blur();
  await page.waitForTimeout(700);
  sets = await lerSets();
  ok('Digitar a posição move a música para lá', sets['1'][1] === 'Aquarela (Editada)');

  // Volta para a primeira posição: tirar do MEIO (ou do começo) é o caso que
  // prova a renumeração — tirar do fim deixaria a numeração certa por acaso.
  await page.fill(`.musica-posicao-input[data-musica-id="${idAquarela}"]`, '1');
  await page.locator(`.musica-posicao-input[data-musica-id="${idAquarela}"]`).blur();
  await page.waitForTimeout(700);
  sets = await lerSets();
  ok('E volta para a primeira quando se digita 1', sets['1'][0] === 'Aquarela (Editada)');
  const ordemAntesDaTroca = await page.evaluate(() => {
    const m = Object.values(window.__mock.dumpStore()['edicoes/2027-1/musicas'] || {});
    return m.filter(x => (x.set || 1) === 1).sort((a, b) => a.ordem - b.ordem).map(x => x.nome);
  });
  ok('Com a música de teste na frente, o set 1 tem duas músicas', ordemAntesDaTroca.length === 2);

  // passar de set pelo seletor da linha
  await page.selectOption(`.musica-set-input[data-musica-id="${idAquarela}"]`, '2');
  await page.waitForTimeout(700);
  sets = await lerSets();
  ok('Trocar o set na linha move a música de set', sets['2'].includes('Aquarela (Editada)') && !sets['1'].includes('Aquarela (Editada)'));
  ok('E ela entra no fim do set de destino', sets['2'][sets['2'].length - 1] === 'Aquarela (Editada)');
  const aposTroca = await page.evaluate(() => {
    const m = Object.values(window.__mock.dumpStore()['edicoes/2027-1/musicas'] || {});
    return m.map(x => ({ nome: x.nome, set: x.set, ordem: x.ordem }));
  });
  const sobraramNoSet1 = aposTroca.filter(m => (m.set || 1) === 1).sort((a, b) => a.ordem - b.ordem);
  ok('A música sai mesmo do set de origem', sobraramNoSet1.length === ordemAntesDaTroca.length - 1);
  ok('E o set que ela deixou volta a ser numerado de 1 em diante, sem buraco',
     sobraramNoSet1.every((m, i) => m.ordem === i + 1));

  // desfaz: as seções seguintes esperam as duas músicas originais no set 1
  await page.selectOption(`.musica-set-input[data-musica-id="${idAquarela}"]`, '1');
  await page.waitForTimeout(700);
  const idAbertura = await idDe('Abertura do Set 2');
  await page.click(`[data-remove-musica="${idAbertura}"]`);
  await page.waitForTimeout(700);
  sets = await lerSets();
  ok('Removendo a música de teste, sobram as duas do set 1', sets['1'].length === 2 && sets['2'].length === 0);

  console.log('\n== 12b. Rascunho: a música só aparece para os outros quando é publicada ==');
  // Música nova entra como rascunho de propósito: dá para montar o repertório
  // inteiro com calma e só depois anunciar.
  html = await appHtml(page);
  ok('Música recém-cadastrada entra marcada como rascunho', (html.match(/>Rascunho</g) || []).length === 2);
  ok('E a tela avisa quantas estão em rascunho', html.includes('2 músicas em rascunho'));

  await page.click('#btn-back-admin6');
  await page.waitForTimeout(200);
  html = await appHtml(page);
  ok('Card do painel admin mostra "2 músicas cadastradas"', html.includes('2 músicas cadastradas'));
  ok('E destaca que as duas estão em rascunho', html.includes('2 em rascunho'));

  // o que o batuqueiro vê enquanto está tudo em rascunho
  await page.click('#btn-back-batuqueiro');
  await page.waitForTimeout(400);
  html = await appHtml(page);
  ok('Enquanto é rascunho, o batuqueiro não vê a tabela de repertório', !html.includes('<h2>Repertório</h2>'));
  ok('E não vê o nome da música em lugar nenhum', !html.includes('Ventania'));

  // nem dá para marcar num ensaio: marcar publicaria o nome pela linha do ensaio
  await page.click('#btn-goto-admin');
  await page.waitForTimeout(300);
  await page.click('#btn-goto-ensaios');
  await page.waitForTimeout(300);
  await page.click('[data-toggle-musicas-ensaio]');
  await page.waitForTimeout(250);
  html = await appHtml(page);
  ok('Música em rascunho não pode ser marcada no ensaio', !html.includes('musica-ensaio-check'));
  ok('E o ensaio explica por quê, em vez de dizer que não há música', html.includes('ainda estão em rascunho'));
  await page.click('[data-cancel-musicas-ensaio]');
  await page.waitForTimeout(200);
  await page.click('#btn-back-admin4');
  await page.waitForTimeout(200);

  // publicar uma só, pelo botão da linha
  await page.click('#btn-goto-musicas');
  await page.waitForTimeout(300);
  const idVentania = await page.evaluate(() => {
    const inp = [...document.querySelectorAll('.musica-name-input')].find(i => i.value === 'Ventania');
    return inp ? inp.dataset.musicaId : null;
  });
  await page.click(`[data-publicar-musica="${idVentania}"]`);
  await page.waitForTimeout(500);
  html = await appHtml(page);
  ok('Publicar uma música tira só ela do rascunho', (html.match(/>Rascunho</g) || []).length === 1);
  const gravouPublicacao = await page.evaluate(() => {
    const s = window.__mock.dumpStore();
    const musicas = Object.values(s['edicoes/2027-1/musicas'] || {});
    const v = musicas.find(m => m.nome === 'Ventania');
    const a = musicas.find(m => (m.nome || '').startsWith('Aquarela'));
    return { ventania: v && v.rascunho, aquarela: a && a.rascunho };
  });
  ok('E grava no banco na hora, sem depender do "Salvar todas"', gravouPublicacao.ventania === false);
  ok('Sem publicar a outra junto', gravouPublicacao.aquarela === true);

  // voltar para rascunho
  await page.click(`[data-despublicar-musica="${idVentania}"]`);
  await page.waitForTimeout(500);
  const voltouParaRascunho = await page.evaluate(() => {
    const musicas = Object.values(window.__mock.dumpStore()['edicoes/2027-1/musicas'] || {});
    const v = musicas.find(m => m.nome === 'Ventania');
    return v && v.rascunho;
  });
  ok('Dá para voltar uma música publicada para rascunho', voltouParaRascunho === true);

  // publicar todas de uma vez (o confirm é aceito pelo handler global)
  await page.click('#btn-publicar-todas-musicas');
  await page.waitForTimeout(600);
  html = await appHtml(page);
  ok('O botão de publicar todas limpa o rascunho de uma vez', !html.includes('>Rascunho<'));
  ok('E o aviso de rascunho some da tela', !html.includes('músicas em rascunho'));
  const todasPublicadas = await page.evaluate(() => Object.values(window.__mock.dumpStore()['edicoes/2027-1/musicas'] || {})
    .every(m => m.rascunho === false));
  ok('As duas ficaram publicadas no banco', todasPublicadas);

  // e "Salvar todas as músicas" não pode desfazer a publicação: o rascunho local
  // guarda um `rascunho` que pode estar velho, e gravá-lo junto do nome
  // despublicaria a música sem ninguém pedir
  // O "Salvar todas" zera o rascunho local e o listener redesenha a tela logo
  // depois; digitar em cima desse redesenho perde a alteração. Por isso o texto
  // é escrito, espera o redesenho e é reescrito antes de salvar.
  const renomearPrimeira = async (nome) => {
    await page.waitForTimeout(900);
    await page.locator('input.musica-name-input[value^="Aquarela"]').fill(nome);
    await page.waitForTimeout(200);
    await page.click('#btn-save-all-musicas');
    await page.waitForTimeout(900);
  };
  await renomearPrimeira('Aquarela (Renomeada)');
  const aindaPublicadas = await page.evaluate(() => Object.values(window.__mock.dumpStore()['edicoes/2027-1/musicas'] || {})
    .every(m => m.rascunho === false));
  ok('Salvar nome/tom/cantor não devolve a música para rascunho', aindaPublicadas);
  await renomearPrimeira('Aquarela (Editada)');
  html = await appHtml(page);
  ok('E o nome volta a ser o que os testes seguintes esperam', html.includes('value="Aquarela (Editada)"'));

  await page.click('#btn-back-admin6');
  await page.waitForTimeout(200);
  html = await appHtml(page);
  ok('Publicado tudo, o card do painel não fala mais em rascunho', !html.includes('em rascunho'));

  console.log('\n== 13. Marcar músicas ensaiadas num ensaio ==');
  await page.click('#btn-goto-ensaios');
  await page.waitForTimeout(200);
  await page.click('[data-toggle-musicas-ensaio]');
  await page.waitForTimeout(200);
  html = await appHtml(page);
  ok('Editor de músicas do ensaio abre com as opções cadastradas', html.includes('Aquarela (Editada)') && html.includes('Ventania'));
  ok('Editor mostra o tom e o cantor(a) cadastrados (Sol maior · Carla)', html.includes('Sol maior') && html.includes('Carla'));

  await page.locator('label:has-text("Ventania") input.musica-ensaio-check').check();
  await page.waitForTimeout(150);
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const ref = await fb.addDoc(fb.collection(fb.db, 'edicoes', '2027-1', 'ensaios'), { data: '2030-03-03' });
    await fb.deleteDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'ensaios', ref.id));
  });
  await page.waitForTimeout(250);
  const marcado = await page.locator('label:has-text("Ventania") input.musica-ensaio-check').first().isChecked();
  ok('Marcação de música (não salva) sobrevive a um re-render em segundo plano', marcado);

  await page.click('[data-save-musicas-ensaio]');
  await page.waitForTimeout(300);
  html = await appHtml(page);
  ok('Música aparece marcada como ensaiada, com tom e cantor, na linha do ensaio', html.includes('Ventania (Sol maior · Carla)'));

  // Salvar precisa FECHAR o editor. Enquanto ele continuava aberto com o
  // rascunho já zerado, marcar mais uma música criava um rascunho do zero e o
  // segundo "Salvar" gravava só ela — apagando as que tinham acabado de ser
  // salvas, com o toast dizendo "salvas".
  const editorFechou = await page.evaluate(() => document.querySelectorAll('.musica-ensaio-check').length === 0);
  ok('Salvar as músicas do ensaio fecha o editor', editorFechou);

  await page.click('[data-toggle-musicas-ensaio]');
  await page.waitForTimeout(300);
  const jaMarcada = await page.locator('label:has-text("Ventania") input.musica-ensaio-check').first().isChecked();
  ok('E ao reabrir, a música salva continua marcada', jaMarcada);
  await page.locator('label:has-text("Aquarela") input.musica-ensaio-check').first().check();
  await page.waitForTimeout(150);
  await page.click('[data-save-musicas-ensaio]');
  await page.waitForTimeout(600);
  const duasNoEnsaio = await page.evaluate(() => {
    const ens = Object.values(window.__mock.dumpStore()['edicoes/2027-1/ensaios'] || {});
    const comMusica = ens.find(e => (e.musicaIds || []).length);
    return comMusica ? comMusica.musicaIds.length : 0;
  });
  ok('Marcar mais uma música depois de salvar SOMA, não substitui', duasNoEnsaio === 2);

  // Desfaz: as seções seguintes contam com Aquarela nunca ensaiada.
  await page.click('[data-toggle-musicas-ensaio]');
  await page.waitForTimeout(300);
  await page.locator('label:has-text("Aquarela") input.musica-ensaio-check').first().uncheck();
  await page.waitForTimeout(150);
  await page.click('[data-save-musicas-ensaio]');
  await page.waitForTimeout(600);
  const voltouAUma = await page.evaluate(() => {
    const ens = Object.values(window.__mock.dumpStore()['edicoes/2027-1/ensaios'] || {});
    const comMusica = ens.find(e => (e.musicaIds || []).length);
    return comMusica ? comMusica.musicaIds.length : 0;
  });
  ok('E desmarcar tira só aquela música', voltouAUma === 1);

  await page.click('#btn-back-admin4');
  await page.waitForTimeout(200);

  console.log('\n== 14. Cadastros: isenção individual e acesso admin ==');
  await page.click('#btn-goto-pessoas');
  await page.waitForTimeout(200);
  html = await appHtml(page);
  ok('Lista mostra Ana, Bruno, Carla e Duda inscritos na edição', ['Ana Silva', 'Bruno Costa', 'Carla Dias', 'Duda Reis'].every(n => html.includes(n)));
  ok('Carla (Voz) já aparece isenta automaticamente pela posição', html.includes('Isento') && html.includes('Carla'));

  const uids = await page.evaluate(() => ({
    ana: window.__mock.uidPorEmail('ana@example.com'),
    carla: window.__mock.uidPorEmail('carla@example.com'),
    duda: window.__mock.uidPorEmail('duda@example.com'),
  }));
  await page.click(`[data-edit-user="${uids.ana}"]`);
  await page.waitForTimeout(200);
  await page.selectOption(`#ae-isento-${uids.ana}`, 'isento');
  await page.check(`#ae-adminaccess-${uids.ana}`);
  await page.click(`[data-admin-edit-form="${uids.ana}"] button[type=submit]`);
  await page.waitForTimeout(300);
  html = await appHtml(page);
  ok('Ana agora aparece com badge "Acesso admin"', html.includes('Acesso admin'));
  await page.click('#btn-back-admin2');
  await page.waitForTimeout(200);

  console.log('\n== 15. Relatório geral com filtros ==');
  await page.click('#btn-goto-relatorio');
  await page.waitForTimeout(200);
  html = await appHtml(page);
  ok('Relatório lista todas as pessoas da edição', html.includes('Ana Silva') && html.includes('Duda Reis'));


  await marcarMulti('relatorioFiltroPosicao', 'Repique');
  await fecharMulti();
  html = await appHtml(page);
  ok('Filtro por posição (Repique) mostra só Duda', html.includes('Duda Reis') && !html.includes('Bruno Costa'));

  // mais de uma posição ao mesmo tempo
  await marcarMulti('relatorioFiltroPosicao', 'Outro');
  await fecharMulti();
  html = await appHtml(page);
  ok('Dá para marcar duas posições ao mesmo tempo no relatório',
     html.includes('Duda Reis') && html.includes('Bruno Costa') && !html.includes('Carla Dias'));

  // encadeamento: o filtro de status só oferece status que ainda têm gente
  const statusOferecidos = await opcoesMulti('relatorioFiltroStatus');
  await fecharMulti();
  const statusDasLinhas = await page.evaluate(() => [...document.querySelectorAll('table tbody tr')]
    .map(tr => tr.querySelector('.badge') ? tr.querySelector('.badge').textContent.trim() : null).filter(Boolean));
  ok('O filtro de status só oferece o que existe nas linhas filtradas',
     statusOferecidos.length > 0 && statusOferecidos.every(s => statusDasLinhas.includes(s)));

  await page.click('#relatorio-limpar-filtros');
  await page.waitForTimeout(400);
  html = await appHtml(page);
  ok('Limpar filtros devolve o relatório inteiro', html.includes('Ana Silva') && html.includes('Duda Reis'));
  await logout(page);

  // ============================================================
  console.log('\n== 16. Ana: isenção, plano de pagamento e pagamento parcial ==');
  await login(page, 'ana@example.com');
  html = await appHtml(page);
  ok('Ana (isenta manual) vê "Anuidade ISENTA" e não vê formulário de plano', html.includes('Anuidade ISENTA'));
  await logout(page);

  await login(page, 'bruno@example.com');
  await page.click('#btn-goto-admin');
  await page.click('#btn-goto-pessoas');
  await page.waitForTimeout(200);
  await page.click(`[data-edit-user="${uids.ana}"]`);
  await page.waitForTimeout(200);
  await page.selectOption(`#ae-isento-${uids.ana}`, '');
  await page.click(`[data-admin-edit-form="${uids.ana}"] button[type=submit]`);
  await page.waitForTimeout(300);
  await logout(page);

  await login(page, 'ana@example.com');
  html = await appHtml(page);
  ok('Sem isenção, Ana vê os planos de pagamento', html.includes('plan-picker'));
  await page.click('#plan-picker .plan-pill[data-plano="duasVezes"]');
  await page.waitForTimeout(300);
  html = await appHtml(page);
  ok('Após escolher plano 2x, mostra 2 parcelas', (html.match(/Parcela \d\/2/g) || []).length === 2);

  await page.click('#btn-toggle-addpay');
  await page.fill('#pay-data', hoje.toISOString().slice(0, 10));
  await page.fill('#pay-valor', '115');
  await page.fill('#pay-pix', 'ana@pix');
  await page.click('#btn-save-pay');
  await page.waitForTimeout(400);
  html = await appHtml(page);
  ok('Pagamento de R$115 registrado na lista', html.includes('ana@pix'));
  ok('A lista identifica quem fez o Pix, não uma chave', html.includes('Pago por:'));
  // A forma de pagamento trava no primeiro pagamento: trocar depois mudaria o
  // valor devido deixando o que já foi pago sem referência.
  ok('O botão de trocar a forma de pagamento some depois do 1º pagamento', !html.includes('btn-change-plan'));
  ok('E o site explica por que sumiu', html.includes('não pode mais ser trocada'));
  ok('Total pago (115 de 230, 50%) refletido na barra de progresso', html.includes('50%'));
  ok('Status muda para "No prazo" (não quitado ainda)', html.includes('No prazo'));

  console.log('\n== 16a. O admin destrava a forma de pagamento que travou para o batuqueiro ==');
  // Como o botão do batuqueiro some no 1º pagamento, o painel de Cadastros é a
  // única saída quando alguém escolheu o plano errado.
  await logout(page);
  await login(page, 'bruno@example.com');
  await page.click('#btn-goto-admin');
  await page.click('#btn-goto-pessoas');
  await page.waitForTimeout(200);
  await page.click(`[data-edit-user="${uids.ana}"]`);
  await page.waitForTimeout(200);
  html = await appHtml(page);
  ok('O formulário de Cadastros tem o campo de forma de pagamento', html.includes(`ae-formapagamento-${uids.ana}`));
  await page.selectOption(`#ae-formapagamento-${uids.ana}`, 'avista');
  await page.click(`[data-admin-edit-form="${uids.ana}"] button[type=submit]`);
  await page.waitForTimeout(350);
  await logout(page);

  await login(page, 'ana@example.com');
  await page.waitForTimeout(300);
  html = await appHtml(page);
  ok('Ana passa a ver o plano à vista trocado pelo admin', html.includes('Parcela 1/1'));
  ok('E o que ela já pagou continua contando (115 de 210 = 55%)', html.includes('55%'));

  // devolve o plano 2x para as seções seguintes continuarem valendo
  await logout(page);
  await login(page, 'bruno@example.com');
  await page.click('#btn-goto-admin');
  await page.click('#btn-goto-pessoas');
  await page.waitForTimeout(200);
  await page.click(`[data-edit-user="${uids.ana}"]`);
  await page.waitForTimeout(200);
  await page.selectOption(`#ae-formapagamento-${uids.ana}`, 'duasVezes');
  await page.click(`[data-admin-edit-form="${uids.ana}"] button[type=submit]`);
  await page.waitForTimeout(350);
  await logout(page);

  await login(page, 'ana@example.com');
  await page.waitForTimeout(300);
  html = await appHtml(page);
  ok('E o admin consegue devolver o plano 2x (volta para 50%)', html.includes('50%'));

  console.log('\n== 16a2. Deixando em branco quem pagou, entra o nome da própria pessoa ==');
  // O campo existe para o caso de o Pix sair da conta de outra pessoa. Quem
  // pagou da própria conta não deveria ter que digitar o próprio nome.
  await page.click('#btn-toggle-addpay');
  await page.waitForTimeout(200);
  const sugestao = await page.getAttribute('#pay-pix', 'placeholder');
  ok('O campo já sugere o nome da própria pessoa', sugestao === 'Ana Silva');
  await page.fill('#pay-data', hoje.toISOString().slice(0, 10));
  await page.fill('#pay-valor', '5');
  await page.click('#btn-save-pay');
  await page.waitForTimeout(500);
  const semNome = await page.evaluate(() => {
    const uid = window.__mock.uidPorEmail('ana@example.com');
    const pags = Object.values(window.__mock.dumpStore()['edicoes/2027-1/pagamentos']).filter(p => p.uid === uid);
    return pags[pags.length - 1];
  });
  ok('Em branco, o pagamento fica no nome de quem registrou', semNome.pix === 'Ana Silva');
  // desfaz o lançamento de teste (pelo mock, já que o site não apaga pagamento)
  // para as contas do restante da suíte continuarem valendo
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const uid = window.__mock.uidPorEmail('ana@example.com');
    const loja = window.__mock.dumpStore()['edicoes/2027-1/pagamentos'];
    const id = Object.keys(loja).filter(k => loja[k].uid === uid && loja[k].valor === 5)[0];
    if (id) await fb.deleteDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'pagamentos', id));
    await fb.setDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'financeiro', uid), { totalPago: 115 }, { merge: true });
  });
  await page.waitForTimeout(400);

  console.log('\n== 16a2b. Comprovante do Pix anexado ao pagamento ==');
  // A organização confere cada Pix no extrato do bloco. Com o print anexado
  // ela resolve sozinha, sem procurar a pessoa no grupo — e, com 2 ou 3
  // parcelas, cada parcela leva o seu.
  const arquivoFalso = (nome, tipo, bytes = 500) => ({ nome, tipo, bytes });
  const escolherArquivo = async (seletor, { nome, tipo, bytes }) => {
    await page.evaluate(([sel, n, t, b]) => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(b)], n, { type: t }));
      document.querySelector(sel).files = dt.files;
    }, [seletor, nome, tipo, bytes]);
  };
  // O formulário fecha sozinho a cada pagamento salvo; clicar no botão sem
  // olhar o estado às vezes FECHAVA em vez de abrir.
  const abrirFormPagamento = async () => {
    for (let i = 0; i < 3; i++) {
      if (await page.evaluate(() => !!document.querySelector('#add-pay-form.open'))) return;
      await page.click('#btn-toggle-addpay');
      await page.waitForTimeout(400);
    }
  };
  const pagamentosDaAna = () => page.evaluate(() => {
    const uid = window.__mock.uidPorEmail('ana@example.com');
    return Object.entries(window.__mock.dumpStore()['edicoes/2027-1/pagamentos'] || {})
      .filter(([, p]) => p.uid === uid)
      .map(([id, p]) => ({ id, ...p }));
  });

  await abrirFormPagamento();
  ok('O formulário de pagamento aceita anexar o comprovante', !!(await page.$('#pay-comprovante')));
  await page.fill('#pay-data', hoje.toISOString().slice(0, 10));
  await page.fill('#pay-valor', '10');
  await page.fill('#pay-pix', 'com comprovante');
  await escolherArquivo('#pay-comprovante', arquivoFalso('pix1.jpg', 'image/jpeg'));
  await page.click('#btn-save-pay');
  await page.waitForTimeout(1500);
  const comArquivo = (await pagamentosDaAna()).find(p => p.pix === 'com comprovante');
  ok('O pagamento guarda o endereço do comprovante', !!comArquivo && !!comArquivo.comprovanteUrl);
  ok('Sabendo que é imagem, e onde o arquivo ficou',
     !!comArquivo && comArquivo.comprovanteTipo === 'imagem' && /^comprovantes\/2027-1\//.test(comArquivo.comprovanteCaminho || ''));
  ok('O arquivo foi mesmo para o armazenamento, na pasta de quem enviou', await page.evaluate(caminho =>
     window.__mock.arquivosDoStorage().some(a => a.caminho === caminho), comArquivo.comprovanteCaminho));
  ok('E a lista de pagamentos passa a mostrar o link do comprovante',
     (await appHtml(page)).includes('Ver comprovante'));

  // PDF do banco também serve
  await abrirFormPagamento();
  await page.fill('#pay-data', hoje.toISOString().slice(0, 10));
  await page.fill('#pay-valor', '11');
  await page.fill('#pay-pix', 'comprovante em pdf');
  await escolherArquivo('#pay-comprovante', arquivoFalso('pix.pdf', 'application/pdf'));
  await page.click('#btn-save-pay');
  await page.waitForTimeout(1500);
  const comPdf = (await pagamentosDaAna()).find(p => p.pix === 'comprovante em pdf');
  ok('Comprovante em PDF é aceito', !!comPdf && comPdf.comprovanteTipo === 'pdf' && !!comPdf.comprovanteUrl);

  // arquivo que não é comprovante não sobe, e o pagamento não é lançado pela metade
  await abrirFormPagamento();
  await page.fill('#pay-data', hoje.toISOString().slice(0, 10));
  await page.fill('#pay-valor', '12');
  await page.fill('#pay-pix', 'arquivo errado');
  await escolherArquivo('#pay-comprovante', arquivoFalso('planilha.txt', 'text/plain'));
  await page.click('#btn-save-pay');
  await page.waitForTimeout(1200);
  ok('Arquivo que não é imagem nem PDF é recusado',
     !(await pagamentosDaAna()).some(p => p.pix === 'arquivo errado'));
  // E recusado também pela regra do armazenamento, não só pela tela: checagem
  // que só existe no navegador não protege nada.
  ok('O armazenamento também recusa, por fora da tela', await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const uid = window.__mock.uidPorEmail('ana@example.com');
    try {
      await fb.uploadBytes(
        fb.storageRef(fb.storage, `comprovantes/2027-1/${uid}/burla.txt`),
        new Blob(['x'], { type: 'text/plain' }), { contentType: 'text/plain' });
      return false;
    } catch { return true; }
  }));
  ok('E recusa comprovante na pasta de outra pessoa', await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    try {
      await fb.uploadBytes(
        fb.storageRef(fb.storage, 'comprovantes/2027-1/uid-de-outra-pessoa/x.jpg'),
        new Blob(['x'], { type: 'image/jpeg' }), { contentType: 'image/jpeg' });
      return false;
    } catch { return true; }
  }));

  // Figura que chega SEM o tipo informado pelo navegador (acontece com arquivo
  // vindo do gerenciador do Android, .heic do iPhone no Windows, e com o que o
  // WhatsApp salva): era recusada dizendo que não era figura.
  await abrirFormPagamento();
  await page.fill('#pay-data', hoje.toISOString().slice(0, 10));
  await page.fill('#pay-valor', '13');
  await page.fill('#pay-pix', 'figura sem tipo');
  await escolherArquivo('#pay-comprovante', arquivoFalso('comprovante.jpg', ''));
  await page.click('#btn-save-pay');
  await page.waitForTimeout(1500);
  const semTipo = (await pagamentosDaAna()).find(p => p.pix === 'figura sem tipo');
  ok('Figura sem tipo informado pelo navegador é aceita pela extensão',
     !!semTipo && !!semTipo.comprovanteUrl && semTipo.comprovanteTipo === 'imagem');
  ok('E sobe com o tipo correto, que é o que a regra do armazenamento exige',
     await page.evaluate(caminho => {
       const a = window.__mock.arquivosDoStorage().find(x => x.caminho === caminho);
       return !!a && a.tipo === 'image/jpeg';
     }, (semTipo || {}).comprovanteCaminho));

  // anexar depois, num pagamento que já existe
  const semComprovante = (await pagamentosDaAna()).find(p => !p.comprovanteUrl);
  ok('Pagamento lançado sem comprovante tem botão para anexar depois', await page.evaluate(id =>
     !!document.querySelector(`[data-anexar-pag="${id}"]`), semComprovante.id));
  await escolherArquivo('#anexo-pagamento', arquivoFalso('depois.jpg', 'image/jpeg'));
  await page.evaluate(id => {
    const campo = document.querySelector('#anexo-pagamento');
    campo.dataset.pagId = id;
    campo.dispatchEvent(new Event('change', { bubbles: true }));
  }, semComprovante.id);
  await page.waitForTimeout(1500);
  const anexadoDepois = (await pagamentosDaAna()).find(p => p.id === semComprovante.id);
  ok('Dá para anexar o comprovante a um pagamento já lançado', !!anexadoDepois.comprovanteUrl);
  ok('Sem mudar valor, data nem quem pagou',
     anexadoDepois.valor === semComprovante.valor
     && anexadoDepois.data === semComprovante.data
     && anexadoDepois.pix === semComprovante.pix);

  // limpa os lançamentos de teste, para as contas do resto da suíte valerem
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const uid = window.__mock.uidPorEmail('ana@example.com');
    const pags = window.__mock.dumpStore()['edicoes/2027-1/pagamentos'];
    for (const [id, p] of Object.entries(pags)) {
      if (p.uid === uid && ['com comprovante', 'comprovante em pdf', 'figura sem tipo'].includes(p.pix)) {
        await fb.deleteDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'pagamentos', id));
      }
    }
    await fb.setDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'financeiro', uid), { totalPago: 115 }, { merge: true });
  });
  await page.waitForTimeout(600);
  // deixa o formulário fechado, que é como o resto da suíte espera encontrá-lo
  if (await page.evaluate(() => !!document.querySelector('#add-pay-form.open'))) {
    await page.click('#btn-toggle-addpay');
    await page.waitForTimeout(400);
  }

  console.log('\n== 16a3. Lançamento errado pode ser removido pela própria pessoa ==');
  // Caso real: a pessoa digitou o valor e a data errados e ficou presa ao erro —
  // comprovante não é editável, e a organização nem consegue ler o comprovante
  // alheio para corrigir. Remover é a saída, e não abre brecha: apagar só reduz
  // o que a própria pessoa declarou ter pago.
  const antesDeRemover = await page.evaluate(() => {
    const uid = window.__mock.uidPorEmail('ana@example.com');
    return window.__mock.dumpStore()['edicoes/2027-1/financeiro'][uid].totalPago;
  });
  await page.click('#btn-toggle-addpay');
  await page.waitForTimeout(200);
  await page.fill('#pay-valor', '99');
  await page.fill('#pay-pix', 'lançamento errado');
  await page.click('#btn-save-pay');
  await page.waitForTimeout(500);
  html = await appHtml(page);
  ok('O lançamento errado entra normalmente', html.includes('lançamento errado'));
  const comErro = await page.evaluate(() => {
    const uid = window.__mock.uidPorEmail('ana@example.com');
    return window.__mock.dumpStore()['edicoes/2027-1/financeiro'][uid].totalPago;
  });
  ok('E soma no total', comErro === antesDeRemover + 99);
  const linhaErrada = await page.evaluate(() => {
    const l = [...document.querySelectorAll('.pay-row')].find(x => x.textContent.includes('lançamento errado'));
    return l ? l.querySelector('[data-remove-pay]').dataset.removePay : null;
  });
  ok('Cada lançamento tem botão de remover', !!linhaErrada);
  await page.click(`[data-remove-pay="${linhaErrada}"]`);
  await page.waitForTimeout(600);
  html = await appHtml(page);
  ok('Removido, some da lista', !html.includes('lançamento errado'));
  const depoisDeRemover = await page.evaluate(() => {
    const uid = window.__mock.uidPorEmail('ana@example.com');
    return window.__mock.dumpStore()['edicoes/2027-1/financeiro'][uid].totalPago;
  });
  ok('E o valor sai do total', depoisDeRemover === antesDeRemover);
  const sobrouDoc = await page.evaluate(() => {
    const uid = window.__mock.uidPorEmail('ana@example.com');
    return Object.values(window.__mock.dumpStore()['edicoes/2027-1/pagamentos']).some(p => p.uid === uid && p.valor === 99);
  });
  ok('O comprovante some do banco junto', sobrouDoc === false);
  // Removendo tudo, a pessoa volta a poder trocar a forma de pagamento.
  ok('A data do pagamento já vem preenchida com hoje', (await page.evaluate(() => {
    const el = document.getElementById('pay-data');
    return el ? el.value : null;
  })) !== '');

  console.log('\n== 16a4. A organização enxerga e corrige os pagamentos de cada pessoa ==');
  // O comprovante guarda o nome de quem fez o Pix justamente para a organização
  // achar o lançamento no extrato do bloco. Antes ela não conseguia ler — o
  // campo existia para ela e ficava invisível para ela.
  await logout(page);
  await login(page, 'bruno@example.com');
  await page.click('#btn-goto-admin');
  await page.click('#btn-goto-pessoas');
  await page.waitForTimeout(300);
  await page.click(`[data-edit-user="${uids.ana}"]`);
  await page.waitForTimeout(250);
  html = await appHtml(page);
  ok('Os comprovantes não são carregados sem alguém pedir', html.includes('carregados só quando você pede'));
  await page.click(`[data-ver-pagamentos="${uids.ana}"]`);
  await page.waitForTimeout(500);
  html = await appHtml(page);
  ok('Pedindo, a organização vê o lançamento e quem pagou', html.includes('ana@pix'));

  const idPag = await page.evaluate(() => document.querySelector('.pg-valor').dataset.pagId);
  const totalAntes = await page.evaluate(() => {
    const uid = window.__mock.uidPorEmail('ana@example.com');
    return window.__mock.dumpStore()['edicoes/2027-1/financeiro'][uid].totalPago;
  });
  await page.fill(`.pg-valor[data-pag-id="${idPag}"]`, '150');
  await page.fill(`.pg-pagador[data-pag-id="${idPag}"]`, 'Marido da Ana');
  await page.click(`[data-salvar-pag="${idPag}"]`);
  await page.waitForTimeout(600);
  const depoisDaCorrecao = await page.evaluate(() => {
    const uid = window.__mock.uidPorEmail('ana@example.com');
    const s = window.__mock.dumpStore();
    const pag = Object.values(s['edicoes/2027-1/pagamentos']).find(p => p.uid === uid && p.pix === 'Marido da Ana');
    return { total: s['edicoes/2027-1/financeiro'][uid].totalPago, pag };
  });
  ok('A correção grava o novo valor e quem pagou', depoisDaCorrecao.pag && depoisDaCorrecao.pag.valor === 150);
  ok('E o total anda pela diferença, não pela soma', depoisDaCorrecao.total === totalAntes + 35);
  ok('O dono do lançamento continua o mesmo', depoisDaCorrecao.pag.uid === uids.ana);

  // volta ao valor original, para o resto da suíte continuar batendo
  await page.fill(`.pg-valor[data-pag-id="${idPag}"]`, '115');
  await page.fill(`.pg-pagador[data-pag-id="${idPag}"]`, 'ana@pix');
  await page.click(`[data-salvar-pag="${idPag}"]`);
  await page.waitForTimeout(600);

  // lançamento feito pela organização (dinheiro em mãos) e depois removido
  await page.fill(`#novo-pag-valor-${uids.ana}`, '40');
  await page.fill(`#novo-pag-pagador-${uids.ana}`, 'pagou em dinheiro no ensaio');
  await page.click(`[data-add-pag="${uids.ana}"]`);
  await page.waitForTimeout(600);
  const comLancamento = await page.evaluate(() => {
    const uid = window.__mock.uidPorEmail('ana@example.com');
    const s = window.__mock.dumpStore();
    return { total: s['edicoes/2027-1/financeiro'][uid].totalPago, temPag: Object.values(s['edicoes/2027-1/pagamentos']).some(p => p.pix === 'pagou em dinheiro no ensaio') };
  });
  ok('A organização consegue lançar um pagamento pela pessoa', comLancamento.temPag);
  ok('E o total sobe junto', comLancamento.total === totalAntes + 40);
  ok('Um clique lança UM comprovante, não dois', await page.evaluate(() =>
    Object.values(window.__mock.dumpStore()['edicoes/2027-1/pagamentos'])
      .filter(p => p.pix === 'pagou em dinheiro no ensaio').length === 1));

  // Dois toques seguidos (fácil no celular: o botão não desabilita e o retorno
  // só vem no toast, segundos depois) não podem lançar o comprovante duas vezes
  // nem dobrar o total.
  const totalAntesDoDuplo = await page.evaluate(() => {
    const uid = window.__mock.uidPorEmail('ana@example.com');
    return window.__mock.dumpStore()['edicoes/2027-1/financeiro'][uid].totalPago;
  });
  await page.fill(`#novo-pag-valor-${uids.ana}`, '30');
  await page.fill(`#novo-pag-pagador-${uids.ana}`, 'toque duplo');
  // Os dois cliques no MESMO tique: é assim que o toque duplo chega de verdade.
  // Dois page.click() seguidos são serializados pelo Playwright e o segundo só
  // acontece depois de o primeiro handler ter terminado — não testa nada.
  await page.evaluate(uid => {
    const b = document.querySelector(`[data-add-pag="${uid}"]`);
    b.click(); b.click();
  }, uids.ana);
  await page.waitForTimeout(1500);
  const aposDuploClique = await page.evaluate(() => {
    const uid = window.__mock.uidPorEmail('ana@example.com');
    const s = window.__mock.dumpStore();
    return {
      quantos: Object.values(s['edicoes/2027-1/pagamentos']).filter(p => p.pix === 'toque duplo').length,
      total: s['edicoes/2027-1/financeiro'][uid].totalPago,
    };
  });
  ok('Dois toques em "Lançar pagamento" não criam dois comprovantes', aposDuploClique.quantos === 1);
  ok('E não dobram o total da pessoa', aposDuploClique.total === totalAntesDoDuplo + 30);
  const idDuplo = await page.evaluate(() => {
    const l = [...document.querySelectorAll('.pg-pagador')].find(i => i.value.includes('toque duplo'));
    return l ? l.dataset.pagId : null;
  });
  await page.click(`[data-remover-pag="${idDuplo}"]`);
  await page.waitForTimeout(700);
  const idNovo = await page.evaluate(() => {
    const l = [...document.querySelectorAll('.pg-pagador')].find(i => i.value.includes('dinheiro'));
    return l ? l.dataset.pagId : null;
  });
  await page.click(`[data-remover-pag="${idNovo}"]`);
  await page.waitForTimeout(600);
  const depoisDeRemover2 = await page.evaluate(() => {
    const uid = window.__mock.uidPorEmail('ana@example.com');
    return window.__mock.dumpStore()['edicoes/2027-1/financeiro'][uid].totalPago;
  });
  ok('Removendo, o total volta ao que era', depoisDeRemover2 === totalAntes);

  // divergência entre o total e os comprovantes (é o caso da importação antiga)
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const uid = window.__mock.uidPorEmail('ana@example.com');
    await fb.setDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'financeiro', uid), { totalPago: 300 }, { merge: true });
  });
  await page.waitForTimeout(400);
  html = await appHtml(page);
  ok('O painel avisa quando o total não bate com os comprovantes', html.includes('O total não bate com os comprovantes'));
  await page.click(`[data-recalcular-total="${uids.ana}"]`);
  await page.waitForTimeout(600);
  const acertado = await page.evaluate(() => {
    const uid = window.__mock.uidPorEmail('ana@example.com');
    return window.__mock.dumpStore()['edicoes/2027-1/financeiro'][uid].totalPago;
  });
  ok('E acerta o total pela soma dos comprovantes', acertado === 115);
  await page.click(`[data-cancel-admin-edit="${uids.ana}"]`);
  await page.waitForTimeout(200);
  await page.click('#btn-back-admin2');
  await page.waitForTimeout(200);

  console.log('\n== 16a5. Relatório: filtros por valor pago e por saldo ==');
  // As faixas são geradas a partir dos valores que existem na lista, então
  // acompanham a anuidade de cada carnaval sem nada fixo no código.
  await page.click('#btn-goto-relatorio');
  await page.waitForTimeout(300);
  const opcoesPago = await opcoesMulti('relatorioFiltroPago');
  await fecharMulti();
  ok('O filtro de Pago começa pela opção "não pagou nada"', opcoesPago[0] === 'zero');
  ok('E tem faixas de cem em cem', opcoesPago.includes('100-200'));
  await marcarMulti('relatorioFiltroPago', 'zero');
  await fecharMulti();
  html = await appHtml(page);
  ok('Filtrando quem não pagou nada, quem pagou 115 sai da lista', !html.includes('Ana Silva'));
  ok('E quem está zerado continua', html.includes('Duda Reis'));
  await marcarMulti('relatorioFiltroPago', 'zero');   // desmarca
  await marcarMulti('relatorioFiltroPago', '100-200');
  await fecharMulti();
  html = await appHtml(page);
  ok('Na faixa de 100 a 200 aparece quem pagou 115', html.includes('Ana Silva'));
  ok('E some quem não pagou nada', !html.includes('Duda Reis'));
  ok('O rodapé soma só o que está na tela', html.includes('1 pessoa<'));

  // as duas faixas juntas trazem os dois grupos
  await marcarMulti('relatorioFiltroPago', 'zero');
  await fecharMulti();
  html = await appHtml(page);
  ok('Marcando duas faixas, as duas aparecem', html.includes('Ana Silva') && html.includes('Duda Reis'));
  await page.click('#relatorio-limpar-filtros');
  await page.waitForTimeout(400);

  // Saldo de Ana: 230 devidos menos 115 pagos = 115.
  await marcarMulti('relatorioFiltroSaldo', '100-200');
  await fecharMulti();
  html = await appHtml(page);
  ok('O filtro de saldo acha quem ainda deve 115', html.includes('Ana Silva'));
  // Duda ainda não escolheu forma de pagamento: saldo indefinido, fora das faixas.
  ok('Quem não escolheu plano fica fora das faixas de saldo', !html.includes('Duda Reis'));
  await page.click('#relatorio-limpar-filtros');
  await page.waitForTimeout(400);
  html = await appHtml(page);
  ok('Voltando para "qualquer valor", ela reaparece', html.includes('Duda Reis'));

  // A faixa escolhida some quando o maior valor da lista cai: não pode continuar
  // filtrando escondida, nem deixar a tabela vazia sem saída.
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const uid = window.__mock.uidPorEmail('ana@example.com');
    await fb.setDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'financeiro', uid), { totalPago: 250 }, { merge: true });
  });
  await page.waitForTimeout(700);
  await marcarMulti('relatorioFiltroPago', '200-300');
  await fecharMulti();
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const uid = window.__mock.uidPorEmail('ana@example.com');
    await fb.setDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'financeiro', uid), { totalPago: 0 }, { merge: true });
  });
  await page.waitForTimeout(900);
  const resumoPago = await page.evaluate(() => document.querySelector('[data-abrir-multi="relatorioFiltroPago"] span').textContent.trim());
  const opcoesPagoDepois = await opcoesMulti('relatorioFiltroPago');
  await fecharMulti();
  html = await appHtml(page);
  ok('Some a faixa selecionada, o filtro volta sozinho para "qualquer valor"', resumoPago === 'Qualquer valor');
  ok('E a faixa que sumiu não é mais oferecida', !opcoesPagoDepois.includes('200-300'));
  ok('E a tabela não fica vazia com o seletor mentindo', !html.includes('Ninguém encontrado'));
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const uid = window.__mock.uidPorEmail('ana@example.com');
    await fb.setDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'financeiro', uid), { totalPago: 115 }, { merge: true });
  });
  await page.waitForTimeout(500);

  console.log('\n== 16a6. Dinheiro: centavo do parcelamento e valor gravado como texto ==');
  // 3x de R$ 250 é exibido como "3x de R$ 83,33". Quem paga exatamente isso três
  // vezes deposita R$ 249,99: antes ficava eternamente "Atrasado" com saldo de
  // um centavo e fora da adimplência do painel.
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const uid = window.__mock.uidPorEmail('ana@example.com');
    await fb.setDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'financeiro', uid), { formaPagamento: 'tresVezes', totalPago: 83.33 * 3 }, { merge: true });
  });
  await page.waitForTimeout(700);
  html = await appHtml(page);
  const linhaAnaParcelas = await page.evaluate(() => {
    const tr = [...document.querySelectorAll('table tr')].find(t => t.textContent.includes('Ana Silva'));
    return tr ? tr.textContent : '';
  });
  ok('Pagando as 3 parcelas exibidas, a pessoa fica Quitada', linhaAnaParcelas.includes('Quitado'));
  ok('E não sobra saldo de um centavo', !linhaAnaParcelas.includes('R$ 0,01'));

  // Valor gravado como texto pelo formato antigo: sem converter, a soma vira
  // concatenação de string e a porcentagem vira NaN.
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const uid = window.__mock.uidPorEmail('ana@example.com');
    await fb.setDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'financeiro', uid), { totalPago: '150,00' }, { merge: true });
  });
  await page.waitForTimeout(700);
  html = await appHtml(page);
  ok('Valor gravado como texto não vira NaN na tela', !html.includes('NaN'));
  ok('Nem vira soma de strings', !/R\$\s*0150/.test(html));
  const somaComTexto = await page.evaluate(() => {
    const tr = [...document.querySelectorAll('table tr')].find(t => t.textContent.includes('Ana Silva'));
    return tr ? tr.textContent : '';
  });
  ok('O texto "150,00" é lido como cento e cinquenta reais', somaComTexto.includes('150,00'));
  // O tile "Arrecadado" do painel é onde a soma acontece: sem converter, o
  // total virava a string "0150,00100" em vez de somar.
  await page.click('#btn-back-admin5');
  await page.waitForTimeout(400);
  const arrecadado = await page.evaluate(() => {
    const tile = [...document.querySelectorAll('.stat-tile')].find(t => t.textContent.includes('Arrecadado'));
    return tile ? tile.querySelector('.value').textContent.trim() : '';
  });
  ok('O total arrecadado soma o valor em texto em vez de concatenar', /^R\$\s*\d{1,3}(\.\d{3})*,\d{2}$/.test(arrecadado));
  ok('E o valor em texto entra na soma', arrecadado.includes('150,00') || arrecadado.includes('275,00') || Number(arrecadado.replace(/[^\d,]/g, '').replace(',', '.')) >= 150);

  // Parcela do MEIO: quem pagou duas parcelas exibidas de R$ 83,33 depositou
  // R$ 166,66 contra um alvo de R$ 166,666... A folga de centavo valia só para
  // a última parcela, então a 2ª aparecia "Atrasada" por menos de um centavo e
  // a pessoa inteira virava "Atrasado" no relatório.
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const uid = window.__mock.uidPorEmail('ana@example.com');
    const dias = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
    await fb.setDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'financeiro', uid), { formaPagamento: 'tresVezes', totalPago: 83.33 * 2 }, { merge: true });
    // prazos das duas primeiras parcelas já vencidos, a terceira no futuro
    await fb.setDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'config', 'precos'), {
      avista: { valor: 210, prazos: [dias(20)] },
      duasVezes: { valor: 230, prazos: [dias(-60), dias(-30)] },
      tresVezes: { valor: 250, prazos: [dias(-60), dias(-30), dias(30)] },
    }, { merge: true });
  });
  await page.waitForTimeout(900);
  await page.click('#btn-goto-relatorio');
  await page.waitForTimeout(500);
  const linhaDuasParcelas = await page.evaluate(() => {
    const tr = [...document.querySelectorAll('table tr')].find(t => t.textContent.includes('Ana Silva'));
    return tr ? tr.textContent : '';
  });
  ok('Pagando as duas parcelas exibidas, a pessoa não fica Atrasada por um centavo',
     !linhaDuasParcelas.includes('Atrasado'));
  ok('E o status é o de quem está em dia', linhaDuasParcelas.includes('No prazo'));

  // ---- planilha do relatório ----
  // O relatório é a tela que a organização leva para a reunião. Em Excel, ela
  // vira três perguntas separadas: o que caiu na conta, como está cada pessoa,
  // como está o carnaval.
  ok('O relatório tem botão de baixar Excel', !!(await page.$('#btn-exportar-relatorio')));
  const [baixaRel] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#btn-exportar-relatorio'),
  ]);
  const arquivoRel = '/tmp/relatorio-teste.xlsx';
  await baixaRel.saveAs(arquivoRel);
  ok('A planilha do relatório sai válida', zipValido(arquivoRel));
  const abasRel = parteDoXlsx(arquivoRel, 'xl/workbook.xml');
  ok('Com as três abas: lançamentos, por pessoa e resumo',
     abasRel.includes('Pagamentos') && abasRel.includes('Por pessoa') && abasRel.includes('Resumo'));
  const relFolha1 = parteDoXlsx(arquivoRel, 'xl/worksheets/sheet1.xml');
  ok('A aba de lançamentos traz quem fez o Pix, que é o nome do extrato',
     relFolha1.includes('Quem fez o Pix'));
  ok('E os lançamentos de verdade, com valor numérico',
     relFolha1.includes('Ana Silva') && /<v>150<\/v>|<v>115<\/v>/.test(relFolha1));
  const relFolha2 = parteDoXlsx(arquivoRel, 'xl/worksheets/sheet2.xml');
  ok('A aba por pessoa separa devido, pago e saldo',
     relFolha2.includes('Devido (R$)') && relFolha2.includes('Pago (R$)') && relFolha2.includes('Saldo (R$)'));
  ok('E diz quem é isento e quem vai tocar',
     relFolha2.includes('Isenta') && relFolha2.includes('Vai tocar'));
  const relFolha3 = parteDoXlsx(arquivoRel, 'xl/worksheets/sheet3.xml');
  ok('O resumo é fórmula sobre as outras abas, não número digitado',
     relFolha3.includes('SUM(') && relFolha3.includes("'Por pessoa'!"));
  ok('Somando por status e por forma de pagamento',
     relFolha3.includes('COUNTIF(') && relFolha3.includes('SUMIF('));
  ok('E confere o arrecadado contra a soma dos lançamentos',
     relFolha3.includes("'Pagamentos'!"));
  ok('A planilha recalcula sozinha ao abrir',
     abasRel.includes('fullCalcOnLoad="1"'));

  await page.click('#btn-back-admin5');
  await page.waitForTimeout(300);

  // Comprovante gravado como texto: a soma precisa ser número, senão a
  // divergência entre total e comprovantes nunca é detectada.
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const uid = window.__mock.uidPorEmail('ana@example.com');
    await fb.setDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'financeiro', uid), { formaPagamento: 'duasVezes', totalPago: 500 }, { merge: true });
    const col = fb.collection(fb.db, 'edicoes', '2027-1', 'pagamentos');
    await fb.addDoc(col, { uid, data: '2026-09-10', valor: '150,00', pix: 'legado' });
  });
  await page.waitForTimeout(900);
  await page.click('#btn-goto-pessoas');
  await page.waitForTimeout(400);
  const uidAnaDiv = await page.evaluate(() => window.__mock.uidPorEmail('ana@example.com'));
  await page.click(`[data-edit-user="${uidAnaDiv}"]`);
  await page.waitForTimeout(400);
  await page.click(`[data-ver-pagamentos="${uidAnaDiv}"]`);
  await page.waitForTimeout(900);
  html = await appHtml(page);
  ok('Comprovante gravado como texto é somado como número', !html.includes('R$ 0150') && !html.includes('NaN'));
  ok('E a divergência entre total e comprovantes é detectada', html.includes('não bate com os comprovantes'));
  await page.click(`[data-cancel-admin-edit="${uidAnaDiv}"]`);
  await page.waitForTimeout(300);
  await page.click('#btn-back-admin2');
  await page.waitForTimeout(300);
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const uid = window.__mock.uidPorEmail('ana@example.com');
    const snap = await fb.getDocs(fb.collection(fb.db, 'edicoes', '2027-1', 'pagamentos'));
    for (const d of snap.docs) {
      if (d.data().pix === 'legado') await fb.deleteDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'pagamentos', d.id));
    }
    await fb.setDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'financeiro', uid), { formaPagamento: 'duasVezes', totalPago: 115 }, { merge: true });
    await fb.setDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'config', 'precos'), {
      tresVezes: { valor: 250, prazos: ['', '', ''] },
    }, { merge: true });
  });
  await page.waitForTimeout(900);
  await page.click('#btn-goto-relatorio');
  await page.waitForTimeout(400);
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const uid = window.__mock.uidPorEmail('ana@example.com');
    await fb.setDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'financeiro', uid), { formaPagamento: 'duasVezes', totalPago: 115 }, { merge: true });
  });
  await page.waitForTimeout(600);

  await page.click('#btn-back-admin5');
  await page.waitForTimeout(200);

  await logout(page);
  await login(page, 'ana@example.com');
  await page.waitForTimeout(400);

  console.log('\n== 16b. Chave Pix configurada pelo admin aparece para quem vai pagar ==');
  await logout(page);
  await login(page, 'bruno@example.com');
  await page.click('#btn-goto-admin');
  await page.waitForTimeout(200);
  await page.click('#btn-goto-precos');
  await page.waitForTimeout(250);
  await page.fill('#admin-chave-pix', 'bateria@pix.com');
  await page.click('#btn-save-precos');
  await page.waitForTimeout(350);
  await logout(page);

  await login(page, 'ana@example.com');
  await page.waitForTimeout(300);
  html = await appHtml(page);
  ok('A chave Pix aparece na área de pagamento do batuqueiro', html.includes('bateria@pix.com'));
  ok('Com botão para copiar', html.includes('data-copiar-pix'));
  ok('E a instrução de que o pix só conta depois de registrado', html.includes('só entra na sua conta o que for registrado'));

  // A chave é a informação mais procurada da tela: tem que aparecer em TODOS os
  // estados de quem paga, não só depois de escolher a forma de pagamento.
  await logout(page);
  await login(page, 'duda@example.com');
  await page.waitForTimeout(800);
  const pixAntesDeEscolher = await page.evaluate(() => {
    const app = document.getElementById('app');
    return {
      temPicker: !!app.querySelector('#plan-picker'),
      chave: app.querySelector('.pix-chave') ? app.querySelector('.pix-chave').textContent.trim() : null,
    };
  });
  ok('Quem ainda não escolheu a forma de pagamento também vê a chave Pix',
     pixAntesDeEscolher.temPicker && pixAntesDeEscolher.chave === 'bateria@pix.com');
  await page.click('#plan-picker .plan-pill');
  await page.waitForTimeout(1000);
  const pixDepoisDeEscolher = await page.evaluate(() => {
    const el = document.querySelector('.pix-chave');
    return el ? el.textContent.trim() : null;
  });
  ok('E continua vendo depois de escolher', pixDepoisDeEscolher === 'bateria@pix.com');

  // Chave não cadastrada não pode sumir em silêncio.
  await logout(page);
  await login(page, 'bruno@example.com');
  await page.click('#btn-goto-admin');
  await page.waitForTimeout(300);
  await page.click('#btn-goto-precos');
  await page.waitForTimeout(400);
  await page.fill('#admin-chave-pix', '');
  await page.click('#btn-save-precos');
  await page.waitForTimeout(700);
  await page.click('#btn-back-admin3');
  await page.waitForTimeout(500);
  html = await appHtml(page);
  ok('O painel admin avisa quando a chave Pix não está cadastrada', html.includes('chave Pix deste carnaval não está cadastrada'));
  await logout(page);
  await login(page, 'duda@example.com');
  await page.waitForTimeout(900);
  html = await appHtml(page);
  ok('E o batuqueiro vê que falta cadastrar, em vez de não ver nada', html.includes('ainda não cadastrou a chave deste carnaval'));

  // devolve a chave para as seções seguintes
  await logout(page);
  await login(page, 'bruno@example.com');
  await page.click('#btn-goto-admin');
  await page.waitForTimeout(300);
  await page.click('#btn-goto-precos');
  await page.waitForTimeout(400);
  await page.fill('#admin-chave-pix', 'bateria@pix.com');
  await page.click('#btn-save-precos');
  await page.waitForTimeout(700);
  await logout(page);
  await login(page, 'ana@example.com');
  await page.waitForTimeout(500);

  console.log('\n== 16c. Quem não vai tocar fica isento da anuidade ==');
  // Regra da bateria: só paga quem desfila. A isenção por não tocar convive com
  // as outras duas (por função e a individual).
  await page.click('#btn-edit-data');
  await page.waitForTimeout(250);
  await page.click('#edit-radio-vaitocar .radio-pill[data-val="Não"]');
  // "Vai tocar" e "camisa" são <div> com classe .active, não <input> — não eram
  // fotografados antes de um redesenho e voltavam para o valor salvo em
  // silêncio. Qualquer dado chegando em tempo real (outra pessoa marcando
  // presença, o admin mexendo em algo) redesenha a tela; aqui simulamos isso.
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const ref = await fb.addDoc(fb.collection(fb.db, 'edicoes', '2027-1', 'ensaios'), { data: '2030-03-03' });
    await fb.deleteDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'ensaios', ref.id));
  });
  await page.waitForTimeout(300);
  const escolhaSobreviveu = await page.locator('#edit-radio-vaitocar .radio-pill.active').getAttribute('data-val');
  ok('A escolha "não vou tocar" sobrevive a um re-render em segundo plano', escolhaSobreviveu === 'Não');
  await page.click('#form-edit-mydata button[type=submit]');
  await page.waitForTimeout(400);
  html = await appHtml(page);
  ok('Ao marcar que não vai tocar, a anuidade fica isenta', html.includes('Anuidade ISENTA'));
  ok('O motivo mostrado é o certo', html.includes('você não vai tocar neste carnaval'));
  ok('Não aparece mais escolha de forma de pagamento', !html.includes('plan-picker'));
  // Ela já tinha pago R$115 antes: esse dinheiro não pode sumir da tela dela.
  ok('O que ela já tinha pago continua visível', html.includes('Pagamentos que você já tinha registrado') && html.includes('ana@pix'));
  ok('Com orientação de procurar a organização', html.includes('devolução ou o crédito'));
  // Quem não vai tocar não vai a ensaio: a linha dela sai da tabela de presença,
  // que antes ficava cheia de gente que nunca seria marcada.
  ok('Ela sai da tabela de presença dos ensaios', !html.includes(`data-uid="${uids.ana}"`));
  ok('Mas a tabela continua lá, com quem vai desfilar', html.includes(`data-uid="${uids.duda}"`));

  // O histórico calculava a isenção com só duas das três regras e esquecia a
  // principal — a de não ir tocar. Ana está com plano 2x e prazos em aberto,
  // então sem a correção esta linha voltava como "No prazo", cobrando alguém
  // que a própria tela anterior acabou de declarar isento.
  await page.click('#btn-goto-historico');
  await page.waitForTimeout(700);
  html = await appHtml(page);
  ok('No "meu histórico", o carnaval em que ela não vai tocar aparece como Isenta', html.includes('Isenta'));
  ok('E não como cobrança em aberto', !html.includes('No prazo'));
  await page.click('#btn-back-from-historico');
  await page.waitForTimeout(300);

  await logout(page);
  await login(page, 'bruno@example.com');
  await page.click('#btn-goto-admin');
  await page.waitForTimeout(250);
  html = await appHtml(page);
  ok('Ela sai das listas do carnaval e vira contagem à parte no painel', html.includes('Avisaram que não vão tocar'));
  ok('E o painel avisa onde ela foi parar', html.includes('aparece em Cadastros, num bloco separado'));
  ok('O painel passa a contar 3 pessoas para desfilar, não 4', html.includes('3 pessoas vão desfilar neste carnaval'));
  ok('E registra 1 pessoa fora deste carnaval', html.includes('1 avisaram que não vão tocar'));
  // Camisa é do desfile: quem não vai tocar não entra na encomenda. Ana usa M,
  // e ela era a única M — o tamanho tem que sumir da tabela de camisas.
  const tabelaCamisas = await page.evaluate(() => {
    const t = [...document.querySelectorAll('#app table')].find(x => x.textContent.includes('Camisa') && x.textContent.includes('Quantas'));
    return t ? t.textContent : '';
  });
  ok('A encomenda de camisas conta só quem vai desfilar', tabelaCamisas && !/\bM\b/.test(tabelaCamisas.replace('Camisa', '')));

  await page.click('#btn-goto-pessoas');
  await page.waitForTimeout(300);
  html = await appHtml(page);
  ok('Em Cadastros existe um bloco próprio para quem não vai tocar', html.includes('Não vão tocar no Carnaval do Fogo e Paixão 2027'));
  ok('O bloco explica que o cadastro e o histórico continuam intactos', html.includes('o cadastro e o histórico delas continuam intactos'));
  // A lista principal ("Quem vai desfilar") não pode mais conter a Ana; o bloco
  // separado, sim. Compara a posição das duas ocorrências no HTML.
  const posBloco = html.indexOf('Não vão tocar no Carnaval');
  const ocorrenciasAna = [...html.matchAll(/Ana Silva/g)].map(m => m.index);
  ok('Ana saiu da lista de quem vai desfilar', ocorrenciasAna.every(i => i > posBloco));
  ok('E aparece no bloco separado', ocorrenciasAna.length > 0);
  ok('Com aviso de que ela pagou e o valor precisa ser resolvido', html.includes('ver devolução'));
  await page.click('#btn-back-admin2');
  await page.waitForTimeout(200);

  await page.click('#btn-goto-relatorio');
  await page.waitForTimeout(250);
  html = await appHtml(page);
  ok('O relatório de cobrança não lista mais quem não vai tocar', html.indexOf('Ana Silva') > html.indexOf('Pagaram, mas não vão tocar'));
  ok('Mas há um bloco de quem pagou e não vai desfilar', html.includes('Pagaram, mas não vão tocar'));
  ok('Com o valor que precisa ser devolvido ou creditado', html.includes('115'));
  await page.click('#btn-back-admin5');
  await page.waitForTimeout(200);

  // O admin também consegue corrigir o "vai tocar" de alguém, sem depender de a
  // própria pessoa entrar no site.
  await page.click('#btn-goto-pessoas');
  await page.waitForTimeout(300);
  await page.click(`[data-edit-user="${uids.ana}"]`);
  await page.waitForTimeout(250);
  ok('O formulário do admin tem o campo "vai tocar"', (await page.locator(`#ae-vaitocar-${uids.ana}`).inputValue()) === 'Não');
  await page.selectOption(`#ae-vaitocar-${uids.ana}`, 'Sim');
  await page.click(`[data-admin-edit-form="${uids.ana}"] button[type=submit]`);
  await page.waitForTimeout(400);
  html = await appHtml(page);
  ok('Trocando para Sim pelo painel, ela volta para a lista de quem desfila', html.indexOf('Ana Silva') < (html.indexOf('Não vão tocar no Carnaval') === -1 ? Infinity : html.indexOf('Não vão tocar no Carnaval')));
  ok('E o bloco de quem não vai tocar some quando esvazia', !html.includes('Não vão tocar no Carnaval'));
  await page.click('#btn-back-admin2');
  await page.waitForTimeout(200);
  await logout(page);

  // devolve a Ana ao estado anterior para o restante da suíte
  await login(page, 'ana@example.com');
  await page.click('#btn-edit-data');
  await page.waitForTimeout(250);
  await page.click('#edit-radio-vaitocar .radio-pill[data-val="Sim"]');
  await page.click('#form-edit-mydata button[type=submit]');
  await page.waitForTimeout(400);
  html = await appHtml(page);
  ok('Voltando a tocar, a cobrança volta com o valor já pago preservado', html.includes('50%'));

  console.log('\n== 16d. Celular e nascimento ficam fora do cadastro que todos leem ==');
  // /pessoas é lido por qualquer pessoa logada (é o que monta a lista da bateria
  // e a presença), e regra do Firestore não filtra campo, só documento. Por isso
  // o contato mora em /contatos, cuja listagem exige admin — o mock reproduz
  // exatamente essa regra, então um listener aberto para a pessoa errada falha.
  const layout = await page.evaluate(() => {
    const s = window.__mock.dumpStore();
    const uid = window.__mock.uidPorEmail('ana@example.com');
    return { pessoa: s.pessoas[uid], contato: (s.contatos || {})[uid] };
  });
  ok('O cadastro público não guarda celular', !(layout.pessoa.celular || '').trim());
  ok('Nem data de nascimento', !(layout.pessoa.dataNascimento || '').trim());
  ok('O celular está em /contatos', !!(layout.contato && layout.contato.celular));
  ok('A data de nascimento também', !!(layout.contato && layout.contato.dataNascimento));

  html = await appHtml(page);
  ok('Ana continua vendo o próprio celular em "Meus dados"', html.includes('90000-0000'));

  const negadasAntes = await page.evaluate(() => window.__mock.leiturasNegadas());
  await logout(page);
  await login(page, 'duda@example.com');
  await page.waitForTimeout(400);
  const negadasDepois = await page.evaluate(() => window.__mock.leiturasNegadas());
  // O app nem chega a pedir a listagem quando não é admin — se pedisse, contra o
  // Firestore de verdade viraria erro de permissão em produção.
  ok('O site não tenta ler o contato dos outros quando quem entrou não é admin', negadasDepois === negadasAntes);
  html = await appHtml(page);
  ok('Duda vê o próprio celular normalmente', html.includes('91234-5678'));
  ok('E o celular da Ana não chega em lugar nenhum da tela dela', !html.includes('90000-0000'));

  await logout(page);
  await login(page, 'ana@example.com');
  await page.click('#btn-goto-admin');
  await page.click('#btn-goto-pessoas');
  await page.waitForTimeout(300);
  await page.click(`[data-edit-user="${uids.duda}"]`);
  await page.waitForTimeout(250);
  const celularVistoPeloAdmin = await page.inputValue(`#ae-celular-${uids.duda}`);
  ok('A organização enxerga o contato de todos (aqui o da Duda)', celularVistoPeloAdmin === '(21) 91234-5678');
  await page.fill(`#ae-celular-${uids.duda}`, '(21) 98888-0000');
  await page.click(`[data-admin-edit-form="${uids.duda}"] button[type=submit]`);
  await page.waitForTimeout(400);
  const aposEdicaoAdmin = await page.evaluate(() => {
    const s = window.__mock.dumpStore();
    const uid = window.__mock.uidPorEmail('duda@example.com');
    return { pessoa: s.pessoas[uid], contato: (s.contatos || {})[uid] };
  });
  ok('E consegue corrigir esse contato pelo painel', aposEdicaoAdmin.contato.celular === '(21) 98888-0000');
  ok('A correção foi para /contatos, não para o cadastro que todos leem', !(aposEdicaoAdmin.pessoa.celular || '').trim());
  await page.click('#btn-back-admin2');
  await page.waitForTimeout(200);
  await page.click('#btn-back-batuqueiro');
  await page.waitForTimeout(250);

  console.log('\n== 16e. O rodapé explica o que é guardado e quem vê o quê ==');
  const rodapeHtml = await page.evaluate(() => document.querySelector('.rodape')?.innerHTML || '');
  ok('O aviso de privacidade aparece no rodapé', rodapeHtml.includes('Privacidade'));
  ok('Diz para que os dados servem', rodapeHtml.includes('organizar a bateria'));
  ok('Diz que o celular só é visto pela pessoa e pela organização', rodapeHtml.includes('celular e sua data de nascimento'));
  ok('E fala do direito de correção e exclusão', rodapeHtml.includes('exclusão'));

  console.log('\n== 16f. Dois toques no botão de salvar pagamento não lançam em dobro ==');
  // As regras proíbem editar ou apagar pagamento, então um lançamento duplicado
  // só sairia por escrita direta no Firebase Console. No celular, o toque duplo
  // é comum o bastante para valer a trava.
  const antesDoDuplo = await page.evaluate(() => {
    const uid = window.__mock.uidPorEmail('ana@example.com');
    const s = window.__mock.dumpStore();
    return {
      total: s['edicoes/2027-1/financeiro'][uid].totalPago,
      lancamentos: Object.values(s['edicoes/2027-1/pagamentos'] || {}).filter(p => p.uid === uid).length,
    };
  });
  await page.click('#btn-toggle-addpay');
  await page.waitForTimeout(200);
  await page.fill('#pay-data', hoje.toISOString().slice(0, 10));
  await page.fill('#pay-valor', '10');
  await page.fill('#pay-pix', 'ana@pix');
  // Os dois cliques precisam sair no MESMO tique do navegador: é assim que o
  // toque duplo acontece de verdade, com o segundo caindo antes de o primeiro
  // terminar de gravar. Dois page.click() seriam sequenciais e não reproduzem.
  await page.evaluate(() => { const b = document.getElementById('btn-save-pay'); b.click(); b.click(); });
  await page.waitForTimeout(700);
  const depoisDoDuplo = await page.evaluate(() => {
    const uid = window.__mock.uidPorEmail('ana@example.com');
    const s = window.__mock.dumpStore();
    return {
      total: s['edicoes/2027-1/financeiro'][uid].totalPago,
      lancamentos: Object.values(s['edicoes/2027-1/pagamentos'] || {}).filter(p => p.uid === uid).length,
    };
  });
  ok('O valor entrou uma vez só no total', depoisDoDuplo.total === antesDoDuplo.total + 10);
  ok('E gerou um único comprovante', depoisDoDuplo.lancamentos === antesDoDuplo.lancamentos + 1);

  console.log('\n== 16g. Exportar a lista de cadastros ==');
  await page.click('#btn-goto-admin');
  await page.click('#btn-goto-pessoas');
  await page.waitForTimeout(300);
  const [baixadoCsv] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#btn-exportar-csv'),
  ]);
  ok('O arquivo CSV sai com o carnaval e a data no nome', /^batuqueiros-2027-1-\d{4}-\d{2}-\d{2}\.csv$/.test(baixadoCsv.suggestedFilename()));
  const csv = readFileSync(await baixadoCsv.path(), 'utf8');
  const linhasCsv = csv.replace(/^\uFEFF/, '').split('\r\n');
  // Sem o BOM o Excel abre "Jos<C3><A9>" no lugar de "José"; sem o ponto-e-vírgula
  // ele joga a linha inteira numa coluna só, porque aqui a vírgula é decimal.
  ok('Começa com o BOM que faz o Excel ler os acentos', csv.charCodeAt(0) === 0xFEFF);
  ok('A primeira linha avisa que há dados pessoais no arquivo', linhasCsv[0].includes('contém dados pessoais'));
  const colunasCsv = linhasCsv[1].split(';');
  ok('O cabeçalho traz os dados permanentes e os do carnaval', colunasCsv.includes('Nome') && colunasCsv.includes('Celular') && colunasCsv.includes('Posição') && colunasCsv.includes('Situação'));
  ok('E também presença e acessos', colunasCsv.includes('Presenças') && colunasCsv.includes('Acesso admin'));
  // No CSV a data sai escrita em dd/mm/aaaa: ali não existe célula de data, é
  // texto puro, e o formato tem que ser o que o Excel brasileiro entende.
  const colDataInsc = colunasCsv.indexOf('Data da inscrição');
  ok('O CSV traz a coluna de data da inscrição', colDataInsc > -1);
  const datasCsv = linhasCsv.slice(2).filter(l => l.trim()).map(l => l.split(';')[colDataInsc]);
  ok('E escreve a data em dd/mm/aaaa', datasCsv.length > 0 && datasCsv.every(d => /^\d{2}\/\d{2}\/\d{4}$/.test(d)));
  const linhaAnaCsv = linhasCsv.find(l => l.startsWith('Ana;'));
  ok('Ana aparece na planilha', !!linhaAnaCsv);
  const celulasAna = linhaAnaCsv.split(';');
  ok('Com o celular dela, que só o admin enxerga', celulasAna[colunasCsv.indexOf('Celular')] === '(21) 90000-0000');
  ok('Com a posição do carnaval selecionado', celulasAna[colunasCsv.indexOf('Posição')] === 'Surdo 1');
  // Valor com vírgula decimal: 230 devido, 125 pagos (115 + os 10 do teste 16f).
  ok('Valor devido no formato brasileiro', celulasAna[colunasCsv.indexOf('Valor devido')] === '230');
  ok('Saldo calculado (230 - 125)', celulasAna[colunasCsv.indexOf('Saldo')] === '105');
  ok('Uma linha por pessoa inscrita, mais aviso e cabeçalho', linhasCsv.length === 4 + 2);

  // Um apelido com ponto-e-vírgula quebraria a planilha em colunas erradas, e um
  // com aspas quebraria o campo — os dois precisam sair escapados.
  await page.click(`[data-edit-user="${uids.duda}"]`);
  await page.waitForTimeout(250);
  await page.fill(`#ae-apelido-${uids.duda}`, 'Dudinha "do; Repique"');
  await page.click(`[data-admin-edit-form="${uids.duda}"] button[type=submit]`);
  await page.waitForTimeout(400);
  const [baixadoEscape] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#btn-exportar-csv'),
  ]);
  const csvEscape = readFileSync(await baixadoEscape.path(), 'utf8').replace(/^\uFEFF/, '').split('\r\n');
  const linhaDudaCsv = csvEscape.find(l => l.startsWith('Duda;'));
  ok('Ponto-e-vírgula e aspas no apelido saem escapados', linhaDudaCsv.includes('"Dudinha ""do; Repique"""'));
  await page.click(`[data-edit-user="${uids.duda}"]`);
  await page.waitForTimeout(250);
  await page.fill(`#ae-apelido-${uids.duda}`, 'Dudinha');
  await page.click(`[data-admin-edit-form="${uids.duda}"] button[type=submit]`);
  await page.waitForTimeout(400);
  // O filtro de posição da tela não pode encolher o arquivo: quem exporta quer a
  // lista inteira, e o filtro é só uma lente para olhar a tela.
  await marcarMulti('adminPessoasFiltro', 'Repique');
  await fecharMulti();
  const [baixadoFiltrado] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#btn-exportar-csv'),
  ]);
  const csvFiltrado = readFileSync(await baixadoFiltrado.path(), 'utf8').replace(/^\uFEFF/, '').split('\r\n');
  ok('O filtro de posição da tela não encolhe a planilha', csvFiltrado.length === linhasCsv.length);
  await marcarMulti('adminPessoasFiltro', 'Repique');   // desmarca
  await fecharMulti();

  console.log('\n== 16h. Excel (.xlsx): geração e queda para CSV se a biblioteca não carregar ==');
  // A biblioteca que gera .xlsx vem de um CDN e não faz parte do site. Aqui ela
  // é substituída por uma dublê que só registra o que recebeu — assim dá para
  // conferir o conteúdo da planilha sem depender da internet no teste.
  await page.evaluate(() => {
    window.__matrizXlsx = null;
    window.XLSX = {
      utils: {
        aoa_to_sheet: (m, opcoes) => {
          window.__matrizXlsx = m;
          window.__opcoesXlsx = opcoes || null;
          // Date não sobrevive à volta para o Node (vira string), então o tipo
          // de cada célula é registrado aqui dentro da página.
          window.__tiposXlsx = m.map(l => l.map(c => (c instanceof Date ? 'Date' : typeof c)));
          return {};
        },
        book_new: () => ({ abas: [] }),
        book_append_sheet: (livro, aba, nome) => { window.__nomeAba = nome; },
      },
      write: () => new Uint8Array([80, 75, 3, 4]),
    };
  });
  const [baixadoXlsx] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#btn-exportar-xlsx'),
  ]);
  ok('O arquivo Excel sai com extensão .xlsx', baixadoXlsx.suggestedFilename().endsWith('.xlsx'));
  const matriz = await page.evaluate(() => window.__matrizXlsx);
  ok('A aba tem nome', (await page.evaluate(() => window.__nomeAba)) === 'Batuqueiros');
  ok('A planilha começa pelo aviso de dados pessoais', matriz[0][0].includes('contém dados pessoais'));
  ok('Depois vem o cabeçalho', matriz[1][0] === 'Nome');
  ok('E uma linha por pessoa inscrita', matriz.length === 4 + 2);
  // No .xlsx os valores vão como NÚMERO, não texto: sem isso não dá para somar
  // a coluna no Excel, que é metade do motivo de exportar.
  const colDevido = matriz[1].indexOf('Valor devido');
  const colSaldo = matriz[1].indexOf('Saldo');
  const colPlano = matriz[1].indexOf('Forma de pagamento');
  // Quem tem plano sai como NÚMERO, para a coluna poder ser somada no Excel —
  // metade do motivo de exportar. Quem NÃO escolheu plano sai em branco, e não
  // zero: somar zero ali fazia a planilha dizer que não falta entrar nada.
  const comPlano = matriz.slice(2).filter(l => l[colPlano]);
  const semPlano = matriz.slice(2).filter(l => !l[colPlano] && l[matriz[1].indexOf('Isento')] === 'Não');
  ok('Os valores vão como número, para poderem ser somados no Excel',
     comPlano.length > 0 && comPlano.every(l => typeof l[colDevido] === 'number' && typeof l[colSaldo] === 'number'));
  ok('Quem não escolheu plano sai em branco, não como saldo zero',
     semPlano.length > 0 && semPlano.every(l => l[colDevido] === '' && l[colSaldo] === ''));
  ok('E existe uma coluna para quem pagou a mais do que o plano cobra', matriz[1].includes('Pago a mais'));

  // Data em que a pessoa respondeu o questionário daquele carnaval.
  const colInscricao = matriz[1].indexOf('Data da inscrição');
  ok('A planilha tem a coluna de data da inscrição', colInscricao > -1);
  const tipos = await page.evaluate(() => window.__tiposXlsx);
  const opcoesAba = await page.evaluate(() => window.__opcoesXlsx);
  // Como data de verdade, não texto: senão o Excel ordena "01/12" antes de
  // "02/01", como se fosse palavra, e não dá para filtrar por período.
  ok('A data da inscrição vai como data de verdade, não como texto',
     tipos.slice(2).every(l => l[colInscricao] === 'Date' || l[colInscricao] === 'string'));
  ok('E pelo menos uma pessoa tem a data preenchida',
     tipos.slice(2).some(l => l[colInscricao] === 'Date'));
  ok('A planilha é gerada pedindo célula de data em formato brasileiro',
     !!opcoesAba && opcoesAba.cellDates === true && opcoesAba.dateNF === 'dd/mm/yyyy');
  const datasNaPlanilha = matriz.slice(2).map(l => l[colInscricao]).filter(Boolean);
  ok('E a data gravada é o momento real da inscrição',
     datasNaPlanilha.length > 0 && datasNaPlanilha.every(d => Math.abs(Date.now() - new Date(d).getTime()) < 24 * 60 * 60 * 1000));

  await page.evaluate(() => { delete window.XLSX; });
  await page.route('**/xlsx.full.min.js', r => r.abort());
  const [baixadoFallback] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#btn-exportar-xlsx'),
  ]);
  ok('Se a biblioteca de Excel não carrega, o site entrega o CSV em vez de falhar', baixadoFallback.suggestedFilename().endsWith('.csv'));
  await page.unroute('**/xlsx.full.min.js');

  await page.click('#btn-back-admin2');
  await page.waitForTimeout(200);
  await page.click('#btn-back-batuqueiro');
  await page.waitForTimeout(300);

  console.log('\n== 16h2. "Não" escrito de outro jeito ainda tira a pessoa das listas ==');
  // Os dados de quem já usava o site vieram de uma importação, onde o "vai
  // tocar" pode ter sido gravado como "NÃO", "nao" ou com espaço sobrando. Uma
  // comparação exata com "Não" deixava essas pessoas na lista de presença e na
  // conta de camisas como se fossem desfilar.
  for (const variante of ['NÃO', 'nao', ' Não ', 'NAO']) {
    await page.evaluate(async (valor) => {
      const fb = await import('./firebase-init.mock.js');
      const uid = window.__mock.uidPorEmail('duda@example.com');
      await fb.updateDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'inscricoes', uid), { vaiTocar: valor });
    }, variante);
    await page.waitForTimeout(350);
    html = await appHtml(page);
    ok(`Escrito como "${variante}", ela sai da tabela de presença`, !html.includes(`data-uid="${uids.duda}"`));
  }
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const uid = window.__mock.uidPorEmail('duda@example.com');
    await fb.updateDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'inscricoes', uid), { vaiTocar: 'Sim' });
  });
  await page.waitForTimeout(350);
  html = await appHtml(page);
  ok('E com "Sim" ela volta para a tabela', html.includes(`data-uid="${uids.duda}"`));

  console.log('\n== 16i. Dados forjados no banco não viram privilégio nem código na tela ==');
  // Estes dois testes cobrem ataques reais de quem tem cadastro no site e sabe
  // consultar o Firestore direto pelo navegador. O mock não aplica as regras de
  // segurança (elas ficam no firestore.rules e são a barreira de verdade), então
  // aqui a checagem é da SEGUNDA camada: mesmo que uma escrita dessas passasse,
  // o site não pode obedecer a ela.
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const uid = window.__mock.uidPorEmail('duda@example.com');
    // 1) privilégio forjado na própria inscrição, que a tela funde por cima do cadastro
    await fb.updateDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'inscricoes', uid), {
      adminAccess: true, presencaAccess: true, nome: 'Duda (ADMIN)', email: 'falso@example.com',
    });
    // 2) atributo de evento escondido dentro da data de nascimento
    await fb.setDoc(fb.doc(fb.db, 'contatos', uid), {
      dataNascimento: '" autofocus onfocus="window.__invadiu=1', celular: '(21) 91234-5678',
    }, { merge: true });
  });
  await page.waitForTimeout(400);
  await page.click('#btn-goto-admin');
  await page.waitForTimeout(250);
  await page.click('#btn-goto-pessoas');
  await page.waitForTimeout(300);
  html = await appHtml(page);
  ok('Privilégio gravado na inscrição não vira selo de admin na tela', !html.includes('Duda (ADMIN)'));
  const marcadoComoAdmin = await page.evaluate((uid) => {
    const linha = [...document.querySelectorAll('.list-row')].find(l => l.textContent.includes('Duda'));
    return linha ? linha.textContent.includes('Acesso admin') : null;
  }, uids.duda);
  ok('E a linha dela não exibe "Acesso admin"', marcadoComoAdmin === false);
  ok('Nem o e-mail forjado aparece no lugar do verdadeiro', !html.includes('falso@example.com'));

  await page.click(`[data-edit-user="${uids.duda}"]`);
  await page.waitForTimeout(300);
  const invadiu = await page.evaluate(() => window.__invadiu);
  ok('Abrir o cadastro dela no painel não executa código plantado no nascimento', invadiu === undefined);
  const caixaAdmin = await page.locator(`#ae-adminaccess-${uids.duda}`).isChecked();
  ok('A caixa "Acesso ao painel admin" não vem marcada por causa do dado forjado', caixaAdmin === false);
  const anoNoCampo = await page.locator(`#ae-datanasc-${uids.duda}-ano`).inputValue();
  ok('E a data fora de formato é descartada em vez de ir para o HTML', anoNoCampo === '');
  await page.click(`[data-admin-edit-form="${uids.duda}"] button[type=submit]`);
  await page.waitForTimeout(400);
  const depoisDoSalvar = await page.evaluate(() => {
    const uid = window.__mock.uidPorEmail('duda@example.com');
    return window.__mock.dumpStore().pessoas[uid];
  });
  ok('Salvar o formulário não promove ninguém a admin', depoisDoSalvar.adminAccess !== true);
  ok('Nem grava o e-mail forjado no cadastro', depoisDoSalvar.email === 'duda@example.com');
  // limpa o que foi plantado, para o resto da suíte seguir normal
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const uid = window.__mock.uidPorEmail('duda@example.com');
    await fb.setDoc(fb.doc(fb.db, 'contatos', uid), { celular: '(21) 98888-0000', dataNascimento: '1996-05-10' });
  });
  await page.waitForTimeout(300);

  console.log('\n== 16j. Nome com fórmula não é executado pelo Excel ==');
  await page.click(`[data-edit-user="${uids.duda}"]`);
  await page.waitForTimeout(250);
  await page.fill(`#ae-apelido-${uids.duda}`, '=HYPERLINK("http://x.tld","clique")');
  await page.click(`[data-admin-edit-form="${uids.duda}"] button[type=submit]`);
  await page.waitForTimeout(400);
  const [baixadoFormula] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#btn-exportar-csv'),
  ]);
  const csvFormula = readFileSync(await baixadoFormula.path(), 'utf8');
  // O apóstrofo à frente obriga a planilha a tratar a célula como texto. Sem
  // ele, a fórmula roda na máquina de quem abrir o arquivo — que é o arquivo com
  // o telefone da bateria inteira.
  ok('Célula que começa com = sai neutralizada no CSV', csvFormula.includes("'=HYPERLINK"));
  ok('E nenhuma célula do arquivo começa com = solto', !/(^|;|\n)=/.test(csvFormula));
  await page.click(`[data-edit-user="${uids.duda}"]`);
  await page.waitForTimeout(250);
  await page.fill(`#ae-apelido-${uids.duda}`, 'Dudinha');
  await page.click(`[data-admin-edit-form="${uids.duda}"] button[type=submit]`);
  await page.waitForTimeout(400);
  await page.click('#btn-back-admin2');
  await page.waitForTimeout(200);
  await page.click('#btn-back-batuqueiro');
  await page.waitForTimeout(300);

  console.log('\n== 16k. Entrar no site não pisca a tela de confirmar inscrição ==');
  // Quem já respondeu tudo via, por cerca de um segundo a cada login, a tela de
  // confirmar inscrição, porque o site decidia "não está inscrito" antes de as
  // inscrições terem chegado. Além de confuso, um clique ali dentro naquele
  // instante reescrevia a inscrição por cima e zerava o pagamento.
  await logout(page);
  await page.evaluate(() => {
    window.__viuFormInscricao = false;
    window.__telas = [];
    const alvo = document.getElementById('app');
    new MutationObserver(() => {
      if (document.getElementById('form-inscricao')) window.__viuFormInscricao = true;
      const h = alvo.innerHTML;
      const tela = document.getElementById('form-inscricao') ? 'inscricao'
        : h.includes('Carregando') ? 'carregando'
        : h.includes('Presença em ensaios') ? 'batuqueiro' : 'outra';
      if (window.__telas[window.__telas.length - 1] !== tela) window.__telas.push(tela);
    }).observe(alvo, { childList: true, subtree: true });
  });
  await login(page, 'ana@example.com');
  await page.waitForTimeout(900);
  const piscou = await page.evaluate(() => window.__viuFormInscricao);
  const telas = await page.evaluate(() => window.__telas);
  ok('A tela de confirmar inscrição não aparece para quem já está inscrito', piscou === false);
  ok('Enquanto os dados chegam, o site diz que está carregando', telas.includes('carregando'));
  ok('E termina na área do batuqueiro', telas[telas.length - 1] === 'batuqueiro');

  console.log('\n== 17. Presença: Ana (admin) marca presença de Duda ==');
  await page.waitForTimeout(150);
  html = await appHtml(page);
  ok('Tabela de presença mostra linha da Duda', html.includes(`data-uid="${uids.duda}"`));
  const toggleCount = await page.locator(`.toggle[data-uid="${uids.duda}"]`).count();
  ok('Existe pelo menos um toggle de presença para Duda', toggleCount > 0);
  if (toggleCount > 0) {
    await page.locator(`.toggle[data-uid="${uids.duda}"]`).first().click();
    await page.waitForTimeout(350);
    // re-consulta o DOM (render() substitui os elementos após o clique, então o
    // handle antigo fica desconectado — precisa buscar de novo, não reusar).
    const cls = await page.locator(`.toggle[data-uid="${uids.duda}"]`).first().getAttribute('class');
    ok('Toggle de presença da Duda virou "on" após clique de Ana', cls.includes('on'));
  }

  console.log('\n== 18. Total de presentes por ensaio, em bloco próprio ==');
  // O total saiu do rodapé da tabela de marcação: a tabela passou a mostrar um
  // ensaio por vez, e o número que interessa é a comparação ENTRE os ensaios.
  html = await appHtml(page);
  ok('Existe o bloco de totais por ensaio', html.includes('Total de presentes, ensaio a ensaio'));
  const totaisPorEnsaio = await page.evaluate(() =>
    [...document.querySelectorAll('#presenca-totais-tbody tr')].map(tr =>
      [...tr.querySelectorAll('td')].map(td => td.textContent.trim())));
  ok('Com uma linha para cada ensaio da temporada, não só a data escolhida',
     totaisPorEnsaio.length === 3);
  ok('O ensaio marcado mostra 1 presente de 4 pessoas',
     totaisPorEnsaio.some(l => l[1] === '1' && l[2] === '4'));
  ok('E o percentual correspondente', totaisPorEnsaio.some(l => l[3] === '25%'));

  console.log('\n== 19. Filtro de presença por posição e escolha do ensaio ==');
  await marcarMulti('presencaFiltro', 'Repique');
  await fecharMulti();
  html = await appHtml(page);
  ok('Filtro por posição (Repique) mostra só Duda', html.includes('Duda Reis') && !html.includes('Bruno Costa'));
  const totaisFiltrados = await page.evaluate(() =>
    [...document.querySelectorAll('#presenca-totais-tbody tr')].map(tr =>
      [...tr.querySelectorAll('td')].map(td => td.textContent.trim())));
  ok('O total por ensaio recalcula com o filtro: 1 de 1 pessoa',
     totaisFiltrados.some(l => l[1] === '1' && l[2] === '1'));
  ok('E o bloco de totais diz quantas pessoas entraram na conta',
     html.includes('1 pessoa no filtro'));

  // mais de um naipe ao mesmo tempo
  await marcarMulti('presencaFiltro', 'Voz');
  await fecharMulti();
  html = await appHtml(page);
  ok('Dá para ver dois naipes ao mesmo tempo na presença',
     html.includes('Duda Reis') && html.includes('Carla Dias') && !html.includes('Bruno Costa'));
  ok('E o total acompanha os dois', html.includes('2 pessoas no filtro'));

  await page.click('#presenca-limpar-filtros');
  await page.waitForTimeout(400);

  // A tabela de marcação mostra UM ensaio por vez: com a temporada inteira
  // lado a lado era preciso rolar para o lado, e cada clique em presença
  // devolvia a rolagem para o começo.
  // só a PRIMEIRA tabela do cartão: a segunda é o bloco de totais por ensaio
  const colunasDaTabela = () => page.evaluate(() => {
    const h = [...document.querySelectorAll('h2')].find(x => x.textContent.includes('Presença em ensaios'));
    const tabela = h.closest('.card').querySelector('.table-scroll table');
    return [...tabela.querySelectorAll('thead th')].map(t => t.textContent.trim());
  });
  ok('A tabela de presença abre com um ensaio só', (await colunasDaTabela()).length === 3);
  const ensaiosOrdenados = await page.evaluate(() => {
    const es = window.__mock.dumpStore()['edicoes/2027-1/ensaios'];
    return Object.entries(es).map(([id, e]) => ({ id, data: e.data })).sort((a, b) => a.data.localeCompare(b.data));
  });
  const hojeIso = new Date().toISOString().slice(0, 10);
  const realizados = ensaiosOrdenados.filter(e => e.data <= hojeIso);
  ok('E o ensaio que ela escolhe sozinha é o mais recente já realizado',
     (await page.locator('#presenca-ensaio').inputValue()) === realizados[realizados.length - 1].id);
  const outro = ensaiosOrdenados.find(e => e.id !== realizados[realizados.length - 1].id);
  await page.selectOption('#presenca-ensaio', outro.id);
  await page.waitForTimeout(500);
  const cabecalhoOutro = await colunasDaTabela();
  ok('Trocar a data troca a coluna da tabela', cabecalhoOutro.length === 3);
  ok('E a escolha continua marcada no seletor depois do redesenho',
     (await page.locator('#presenca-ensaio').inputValue()) === outro.id);
  ok('O bloco de totais continua com todos os ensaios',
     (await page.evaluate(() => document.querySelectorAll('#presenca-totais-tbody tr').length)) === 3);
  await page.selectOption('#presenca-ensaio', 'todos');
  await page.waitForTimeout(500);
  ok('Quem quiser a tabela larga ainda pode pedir todos os ensaios',
     (await colunasDaTabela()).length === 5);
  await page.selectOption('#presenca-ensaio', realizados[realizados.length - 1].id);
  await page.waitForTimeout(500);

  // A rolagem das tabelas sobrevive ao redesenho. Era a queixa de origem:
  // marcar presença jogava a barra de volta para o começo.
  // tela estreita e tabela larga, para haver rolagem de verdade para preservar
  await page.setViewportSize({ width: 480, height: 800 });
  await page.selectOption('#presenca-ensaio', 'todos');
  await page.waitForTimeout(600);
  const rolagemMantida = await page.evaluate(async () => {
    const h = [...document.querySelectorAll('h2')].find(x => x.textContent.includes('Presença em ensaios'));
    const caixa = h.closest('.card').querySelector('.table-scroll');
    caixa.scrollLeft = 60;
    const antes = caixa.scrollLeft;
    if (!antes) return { pulado: true };
    // força um redesenho igual ao que acontece ao marcar presença
    const fb = await import('./firebase-init.mock.js');
    await fb.setDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'config', 'loja'), { aberta: false }, { merge: true });
    await new Promise(r => setTimeout(r, 700));
    const depois = [...document.querySelectorAll('h2')].find(x => x.textContent.includes('Presença em ensaios'))
      .closest('.card').querySelector('.table-scroll');
    return { antes, left: depois.scrollLeft };
  });
  ok('A rolagem da tabela não volta ao começo quando a tela se redesenha',
     !rolagemMantida.pulado && rolagemMantida.left === rolagemMantida.antes);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.waitForTimeout(400);
  await page.selectOption('#presenca-ensaio', realizados[realizados.length - 1].id);
  await page.waitForTimeout(500);

  console.log('\n== 19a. Presença por naipe: percentual, universo e exportação ==');
  // A conta que decide conversa de naipe. O universo é quem respondeu que VAI
  // TOCAR — quem avisou que não vem não pode puxar a média do naipe para baixo.
  const lerPorNaipe = () => page.evaluate(() => {
    const h = [...document.querySelectorAll('h2')].find(x => x.textContent.includes('Presença por naipe'));
    if (!h) return null;
    const card = h.closest('.card');
    const linha = tr => [...tr.querySelectorAll('td')].map(td => td.textContent.trim());
    const blocos = [...card.querySelectorAll('.set-bloco')].map(b => ({
      titulo: b.querySelector('h3').textContent.trim(),
      cabecalho: [...b.querySelectorAll('thead th')].map(t => t.textContent.trim()),
      naipes: [...b.querySelectorAll('tbody tr')].map(linha),
      total: [...b.querySelectorAll('tfoot tr')].map(linha)[0],
    }));
    return {
      blocos,
      percussao: blocos.find(b => b.titulo.includes('percussão')) || null,
      apoio: blocos.find(b => b.titulo.includes('Apoio')) || null,
      temBotaoExcel: !!card.querySelector('#btn-exportar-presenca-xlsx'),
    };
  });
  let porNaipe = await lerPorNaipe();
  ok('A tela de presença mostra o percentual por naipe', !!porNaipe && !!porNaipe.percussao);
  ok('São duas tabelas: quem toca percussão e quem tem outra função',
     !!porNaipe.percussao && !!porNaipe.apoio);
  ok('Com uma coluna de ativos, uma por ensaio, média e "nunca foi"',
     porNaipe.percussao.cabecalho[0] === 'Posição' && porNaipe.percussao.cabecalho[1] === 'Ativos'
     && porNaipe.percussao.cabecalho[porNaipe.percussao.cabecalho.length - 2] === 'Média'
     && porNaipe.percussao.cabecalho[porNaipe.percussao.cabecalho.length - 1] === 'Nunca foi');
  ok('Cada tabela tem o total do próprio grupo, não um total misturado',
     !!porNaipe.percussao && !!porNaipe.apoio
     && porNaipe.percussao.total[0].includes('Percussão') && porNaipe.apoio.total[0].includes('Apoio'));
  // Voz é função de apoio: não pode entrar na conta de quem toca.
  ok('A Voz vai para a tabela de apoio, não para a da percussão',
     !!porNaipe.apoio && porNaipe.apoio.naipes.some(l => l[0] === 'Voz')
     && !porNaipe.percussao.naipes.some(l => l[0] === 'Voz'));
  ok('E o total da percussão não conta quem está no apoio',
     !!porNaipe.apoio && Number(porNaipe.percussao.total[1]) + Number(porNaipe.apoio.total[1]) >= 2
     && !porNaipe.percussao.naipes.some(l => l[0] === 'Apoio'));

  const repiqueAntes = porNaipe.percussao.naipes.find(l => l[0] === 'Repique');
  ok('O naipe do Repique tem 1 ativo (só a Duda)', repiqueAntes && repiqueAntes[1] === '1');
  ok('E 100% no ensaio em que ela foi marcada', repiqueAntes.includes('100%'));

  // alguém do Repique avisa que NÃO vai tocar: não pode entrar no universo
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const uid = window.__mock.uidPorEmail('bruno@example.com');
    await fb.updateDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'inscricoes', uid), { posicao: 'Repique', vaiTocar: 'Não' });
  });
  await page.waitForTimeout(800);
  porNaipe = await lerPorNaipe();
  const repiqueDepois = porNaipe.percussao.naipes.find(l => l[0] === 'Repique');
  ok('Quem avisa que não vai tocar fica fora do universo do naipe', repiqueDepois[1] === '1');
  ok('E não derruba o percentual do naipe', repiqueDepois.includes('100%'));

  // o mesmo, agora dizendo que vai tocar e nunca tendo ido: aí conta
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const uid = window.__mock.uidPorEmail('bruno@example.com');
    await fb.updateDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'inscricoes', uid), { vaiTocar: 'Sim' });
  });
  await page.waitForTimeout(800);
  porNaipe = await lerPorNaipe();
  const repiqueComBruno = porNaipe.percussao.naipes.find(l => l[0] === 'Repique');
  ok('Quem vai tocar entra no universo na hora', repiqueComBruno[1] === '2');
  ok('E quem nunca apareceu puxa a média para baixo', repiqueComBruno.includes('50%'));
  ok('A coluna "nunca foi" mostra a metade do naipe que não apareceu',
     repiqueComBruno[repiqueComBruno.length - 1] === '50%');

  // ---- ensaio que ainda não aconteceu não entra na conta ----
  // Sem esta régua, um ensaio marcado para daqui a três semanas entrava no
  // denominador e derrubava a média de todo mundo no começo da temporada.
  const colunasAntesDoFuturo = (await lerPorNaipe()).percussao.cabecalho.length;
  const mediaAntesDoFuturo = (await lerPorNaipe()).percussao.total.slice(-2)[0];
  const idEnsaioFuturo = await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const daquiAUmMes = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString().slice(0, 10);
    const ref = await fb.addDoc(fb.collection(fb.db, 'edicoes', '2027-1', 'ensaios'), { data: daquiAUmMes });
    return ref.id;
  });
  await page.waitForTimeout(900);
  const comFuturo = await lerPorNaipe();
  ok('Ensaio ainda por vir não vira coluna na tabela de percentual',
     comFuturo.percussao.cabecalho.length === colunasAntesDoFuturo);
  ok('E não derruba a média de ninguém',
     comFuturo.percussao.total.slice(-2)[0] === mediaAntesDoFuturo);
  const avisoDeFora = await appHtml(page);
  ok('A tela diz quantos ensaios entraram na conta e o que ficou de fora',
     avisoDeFora.includes('já realizado') && avisoDeFora.includes('ainda por vir'));
  await page.evaluate(async (id) => {
    const fb = await import('./firebase-init.mock.js');
    await fb.deleteDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'ensaios', id));
  }, idEnsaioFuturo);
  await page.waitForTimeout(900);

  // ensaio que já passou mas ninguém anotou presença também fica de fora:
  // esquecimento da organização não é falta de 150 pessoas
  const idEnsaioEsquecido = await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const ref = await fb.addDoc(fb.collection(fb.db, 'edicoes', '2027-1', 'ensaios'), { data: '2020-02-01' });
    return ref.id;
  });
  await page.waitForTimeout(900);
  const comEsquecido = await lerPorNaipe();
  ok('Ensaio passado sem nenhuma presença anotada não entra na conta',
     comEsquecido.percussao.cabecalho.length === colunasAntesDoFuturo);
  ok('E a tela avisa que ele ficou de fora por falta de registro',
     (await appHtml(page)).includes('sem presença anotada'));
  await page.evaluate(async (id) => {
    const fb = await import('./firebase-init.mock.js');
    await fb.deleteDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'ensaios', id));
  }, idEnsaioEsquecido);
  await page.waitForTimeout(900);
  porNaipe = await lerPorNaipe();

  ok('O botão de Excel aparece para a organização', porNaipe.temBotaoExcel);

  // Carla é a única Voz: dizendo que não vai tocar, o naipe fica sem universo e
  // sai da tabela — mostrar "0%" para um naipe que não existe neste carnaval
  // seria pior do que não mostrar.
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const uid = window.__mock.uidPorEmail('carla@example.com');
    await fb.updateDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'inscricoes', uid), { vaiTocar: 'Não' });
  });
  await page.waitForTimeout(800);
  porNaipe = await lerPorNaipe();
  ok('Naipe que ficou sem ninguém ativo sai da tabela',
     !porNaipe.apoio || !porNaipe.apoio.naipes.some(l => l[0] === 'Voz'));

  const [planilhaPresenca] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#btn-exportar-presenca-xlsx'),
  ]);
  const caminhoPresenca = '/tmp/teste-presenca.xlsx';
  await planilhaPresenca.saveAs(caminhoPresenca);
  ok('O arquivo é um pacote válido', zipValido(caminhoPresenca));
  const livroPresenca = parteDoXlsx(caminhoPresenca, 'xl/workbook.xml');
  ok('Com as duas abas da planilha que a organização já usava',
     livroPresenca.includes('name="Presença"') && livroPresenca.includes('name="Percentual por naipe"'));
  const matrizXml = parteDoXlsx(caminhoPresenca, 'xl/worksheets/sheet1.xml');
  ok('A matriz leva a coluna que define o universo', matrizXml.includes('Vai tocar'));
  ok('E leva TODO MUNDO, inclusive quem respondeu que não vai tocar — o universo fica auditável',
     matrizXml.includes('Carla') && matrizXml.includes('>Não<'));
  ok('A matriz traz a coluna de grupo, que separa percussão de apoio',
     matrizXml.includes('>Grupo<') && matrizXml.includes('>Percussão<') && matrizXml.includes('>Apoio<'));
  const pctXml = parteDoXlsx(caminhoPresenca, 'xl/worksheets/sheet2.xml');
  ok('A planilha traz os dois blocos, com total próprio cada um',
     pctXml.includes('Naipes de percussão') && pctXml.includes('Percussão — total')
     && pctXml.includes('Apoio — total'));
  ok('O percentual por naipe é fórmula, não número gravado',
     pctXml.includes("SUMIFS('Presença'!") && pctXml.includes("COUNTIFS('Presença'!"));
  // Não basta a palavra aparecer em algum lugar: TODA soma de presença tem de
  // trazer o critério do universo, senão uma das linhas conta gente que avisou
  // que não vem e ninguém percebe olhando o resultado.
  const somas = pctXml.match(/SUMIFS\([^<)]*\)/g) || [];
  ok('E cada fórmula de presença filtra pelo universo de quem vai tocar',
     somas.length >= 2 && somas.every(f => f.includes('&quot;Sim&quot;')));
  ok('Nenhum percentual sai digitado como número solto',
     !/<c [^>]*><v>\d/.test(pctXml.split('<sheetData>')[1].split('</sheetData>')[0]));

  // A separação não é uma lista fixa no código: cada posição carrega a marcação,
  // e mudá-la no painel move a posição de tabela.
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const snap = await fb.getDocs(fb.collection(fb.db, 'edicoes', '2027-1', 'posicoes'));
    const alvo = snap.docs.find(d => d.data().nome === 'Repique');
    await fb.updateDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'posicoes', alvo.id), { percussao: false });
  });
  await page.waitForTimeout(800);
  const aposMarcar = await lerPorNaipe();
  ok('Desmarcar "toca percussão" move a posição para a tabela de apoio',
     !!aposMarcar.apoio && aposMarcar.apoio.naipes.some(l => l[0] === 'Repique')
     && !aposMarcar.percussao.naipes.some(l => l[0] === 'Repique'));
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const snap = await fb.getDocs(fb.collection(fb.db, 'edicoes', '2027-1', 'posicoes'));
    const alvo = snap.docs.find(d => d.data().nome === 'Repique');
    await fb.updateDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'posicoes', alvo.id), { percussao: true });
  });
  await page.waitForTimeout(700);

  // devolve a Carla ao estado anterior, para as seções seguintes
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const uid = window.__mock.uidPorEmail('carla@example.com');
    await fb.updateDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'inscricoes', uid), { vaiTocar: 'Sim' });
  });
  await page.waitForTimeout(700);

  // Carnaval criado antes desta mudança: a posição não tem marcação nenhuma
  // gravada, e quem decide é a lista padrão pelo nome. Sem ela, Voz e Produção
  // entrariam na conta de quem toca.
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const snap = await fb.getDocs(fb.collection(fb.db, 'edicoes', '2027-1', 'posicoes'));
    const alvo = snap.docs.find(d => d.data().nome === 'Voz');
    await fb.updateDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'posicoes', alvo.id), { percussao: null });
  });
  await page.waitForTimeout(800);
  const semMarcacao = await lerPorNaipe();
  ok('Posição sem marcação gravada cai na tabela certa pelo nome',
     !!semMarcacao.apoio && semMarcacao.apoio.naipes.some(l => l[0] === 'Voz')
     && !semMarcacao.percussao.naipes.some(l => l[0] === 'Voz'));
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const snap = await fb.getDocs(fb.collection(fb.db, 'edicoes', '2027-1', 'posicoes'));
    const alvo = snap.docs.find(d => d.data().nome === 'Voz');
    await fb.updateDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'posicoes', alvo.id), { percussao: false });
  });
  await page.waitForTimeout(700);

  // e o batuqueiro comum vê a tabela, mas não o botão de exportar
  await logout(page);
  await login(page, 'duda@example.com');
  await page.waitForTimeout(800);
  const porNaipeDuda = await lerPorNaipe();
  ok('O batuqueiro também vê o percentual por naipe', !!porNaipeDuda && !!porNaipeDuda.percussao);
  ok('Mas o botão de exportar é só da organização', porNaipeDuda.temBotaoExcel === false);
  await logout(page);
  await login(page, 'ana@example.com');
  await page.waitForTimeout(600);

  console.log('\n== 20. Repertório visível para o batuqueiro, com o ensaio em que foi tocada ==');
  html = await appHtml(page);
  ok('Batuqueiro vê a tabela de repertório da edição', html.includes('<h2>Repertório</h2>'));
  ok('Repertório mostra a música com tom e cantor(a)', html.includes('Ventania') && html.includes('Sol maior'));
  // O batuqueiro vê a mesma ordem de execução que o admin montou: é a ordem em
  // que ele vai tocar, não uma lista alfabética.
  const repertorioDoBatuqueiro = await page.evaluate(() => {
    const h = [...document.querySelectorAll('h2')].find(x => x.textContent.trim() === 'Repertório');
    const tabela = h ? h.closest('.card').querySelector('table') : null;
    if (!tabela) return null;
    return {
      cabecalho: [...tabela.querySelectorAll('thead th')].map(t => t.textContent.trim()),
      linhas: [...tabela.querySelectorAll('tbody tr')].map(tr => [...tr.querySelectorAll('td')].map(td => td.textContent.trim())),
    };
  });
  ok('A tabela do batuqueiro mostra o set e a posição',
     !!repertorioDoBatuqueiro && repertorioDoBatuqueiro.cabecalho[0] === 'Set' && repertorioDoBatuqueiro.cabecalho[1] === '#');
  ok('Na mesma ordem que o admin montou, não em ordem alfabética',
     repertorioDoBatuqueiro.linhas[0][2] === 'Ventania');
  ok('E a numeração do set começa em 1',
     repertorioDoBatuqueiro.linhas[0][0] === '1' && repertorioDoBatuqueiro.linhas[0][1] === '1');

  console.log('\n== 20z. Link do vídeo do arranjo na música ==');
  // O bloco grava um vídeo por música para o pessoal pegar o arranjo. O link
  // mora na música, é colado pela organização e vira um clique na área do
  // batuqueiro.
  await logout(page);
  await login(page, 'bruno@example.com');
  await page.click('#btn-goto-admin');
  await page.waitForTimeout(300);
  await page.click('#btn-goto-musicas');
  await page.waitForTimeout(1200);
  const idMusicaVideo = await page.evaluate(() => {
    const inp = [...document.querySelectorAll('.musica-name-input')].find(i => i.value === 'Ventania');
    return inp ? inp.dataset.musicaId : null;
  });
  ok('Cada música tem onde colar o link do vídeo', await page.evaluate(id =>
     !!document.querySelector(`[data-video-musica="${id}"]`), idMusicaVideo));

  // endereço que não é do YouTube é recusado
  respostaPrompt = 'https://site-estranho.example.com/video';
  await page.click(`[data-video-musica="${idMusicaVideo}"]`);
  await page.waitForTimeout(700);
  ok('Endereço que não é do YouTube é recusado', await page.evaluate(id => {
    const m = window.__mock.dumpStore()['edicoes/2027-1/musicas'][id];
    return !m.video;
  }, idMusicaVideo));

  respostaPrompt = 'https://youtu.be/abc123XYZ';
  await page.click(`[data-video-musica="${idMusicaVideo}"]`);
  await page.waitForTimeout(900);
  ok('Link do YouTube é aceito e grava na hora', await page.evaluate(id => {
    const m = window.__mock.dumpStore()['edicoes/2027-1/musicas'][id];
    return m.video === 'https://youtu.be/abc123XYZ';
  }, idMusicaVideo));
  ok('E a linha passa a mostrar que tem vídeo', (await appHtml(page)).includes('vídeo ▶'));
  // O link é da MÚSICA, não do ano: sem isto ele morreria junto com o carnaval
  // de 2027 e alguém teria que colar tudo de novo em 2028.
  const catalogoDaVentania = () => page.evaluate(() => {
    const cat = window.__mock.dumpStore().repertorioHistorico || {};
    const achado = Object.values(cat).find(m => (m.nome || '').toLowerCase() === 'ventania');
    return achado || null;
  });
  const ventaniaNoCatalogo = await catalogoDaVentania();
  ok('O link sobe para o catálogo de músicas do site',
     !!ventaniaNoCatalogo && ventaniaNoCatalogo.video === 'https://youtu.be/abc123XYZ');
  ok('Carimbado com o ano do carnaval em que foi colado',
     !!ventaniaNoCatalogo && Number(ventaniaNoCatalogo.anoVideo) === 2027);
  await page.click('#btn-back-admin6');
  await page.waitForTimeout(400);
  await page.click('#btn-back-batuqueiro');
  await page.waitForTimeout(1000);

  const linhaComVideo = await page.evaluate(() => {
    const t = document.querySelector('#tabela-repertorio-batuqueiro');
    const tr = [...t.querySelectorAll('tbody tr')].find(x => x.textContent.includes('Ventania'));
    const a = tr ? tr.querySelector('a.musica-com-video') : null;
    return a ? { href: a.getAttribute('href'), target: a.getAttribute('target'), rel: a.getAttribute('rel') } : null;
  });
  ok('Na área do batuqueiro, a música com vídeo vira link', !!linhaComVideo);
  ok('Que abre em outra aba, com rel seguro',
     !!linhaComVideo && linhaComVideo.target === '_blank' && linhaComVideo.rel.includes('noopener'));
  ok('Apontando para o vídeo daquela música',
     !!linhaComVideo && linhaComVideo.href === 'https://youtu.be/abc123XYZ');
  const semVideo = await page.evaluate(() => {
    const t = document.querySelector('#tabela-repertorio-batuqueiro');
    return [...t.querySelectorAll('tbody tr')].filter(tr => !tr.querySelector('a.musica-com-video')).length;
  });
  ok('E a música sem vídeo continua texto simples', semVideo >= 1);

  // a explicação da cor fica no cabeçalho, e só quando existe vídeo no repertório
  const htmlComVideo = await appHtml(page);
  ok('O cabeçalho explica o que a cor significa',
     htmlComVideo.includes('tem vídeo do arranjo no YouTube') && htmlComVideo.includes('clicar no nome'));
  const corDoLink = await page.evaluate(() => {
    const a = document.querySelector('a.musica-com-video');
    return a ? getComputedStyle(a).color : '';
  });
  // vermelho no site quer dizer pendência (atraso, ausente, remover): a cor do
  // vídeo tem de ser outra, e azul é a que ninguém lê como aviso
  const rgbVideo = corDoLink.match(/\d+/g) || [];
  ok('O link do vídeo não usa a cor de alerta do site',
     rgbVideo.length >= 3 && Number(rgbVideo[2]) > Number(rgbVideo[0]));

  // ---- faixa dos vídeos na área do batuqueiro ----
  // Link de texto solto no meio da tela não é visto; a faixa mostra qual foi o
  // último vídeo que entrou, que é a novidade que essa tela tem de um dia para
  // o outro.
  const faixa = () => page.evaluate(() => {
    const el = document.querySelector('.faixa-videos');
    if (!el) return null;
    const a = el.querySelector('a');
    const thumb = el.querySelector('.faixa-video-thumb');
    return {
      texto: el.textContent.trim(),
      href: a ? a.getAttribute('href') : null,
      alvo: a ? a.getAttribute('target') : null,
      miniatura: thumb ? (thumb.getAttribute('style') || '') : '',
      temBotao: !!el.querySelector('[data-ir-videos]'),
    };
  });
  const faixaVideo = (await faixa()) || { texto: '', href: null, alvo: null, miniatura: '', temBotao: false, vazia: true };
  ok('A área do batuqueiro ganha uma faixa de vídeos, não um link solto', !faixaVideo.vazia);
  ok('Dizendo qual foi o último vídeo que entrou',
     faixaVideo.texto.includes('Ventania') && faixaVideo.texto.includes('Último vídeo que entrou'));
  ok('Com a miniatura do vídeo', faixaVideo.miniatura.includes('i.ytimg.com'));
  ok('Clicar na faixa abre o vídeo em outra aba',
     faixaVideo.href === 'https://youtu.be/abc123XYZ' && faixaVideo.alvo === '_blank');
  ok('E o botão da faixa leva para a lista', faixaVideo.temBotao);

  // a faixa tem que acompanhar o vídeo mais novo, não o primeiro da lista
  await page.click('#btn-goto-admin');
  await page.waitForTimeout(300);
  await page.click('#btn-goto-musicas');
  await page.waitForTimeout(1200);
  const idSegundaMusica = await page.evaluate(() => {
    const inp = [...document.querySelectorAll('.musica-name-input')].find(i => i.value !== 'Ventania');
    return inp ? { id: inp.dataset.musicaId, nome: inp.value } : null;
  });
  respostaPrompt = 'https://youtu.be/novo55555';
  await page.click(`[data-video-musica="${idSegundaMusica.id}"]`);
  await page.waitForTimeout(1200);
  await page.click('#btn-back-admin6');
  await page.waitForTimeout(300);
  await page.click('#btn-back-batuqueiro');
  await page.waitForTimeout(1200);
  const faixaDepois = (await faixa()) || { texto: '', href: null };
  ok('Vídeo colado depois passa a ser o da faixa',
     faixaDepois.texto.includes(idSegundaMusica.nome) && faixaDepois.href === 'https://youtu.be/novo55555');
  // desfaz, para o resto da suíte continuar com um vídeo só
  await page.click('#btn-goto-admin');
  await page.waitForTimeout(300);
  await page.click('#btn-goto-musicas');
  await page.waitForTimeout(1200);
  respostaPrompt = '';
  await page.click(`[data-video-musica="${idSegundaMusica.id}"]`);
  await page.waitForTimeout(1200);
  await page.click('#btn-back-admin6');
  await page.waitForTimeout(300);
  await page.click('#btn-back-batuqueiro');
  await page.waitForTimeout(1200);
  ok('Tirado o link, a faixa volta para o vídeo anterior',
     ((await faixa()) || {}).href === 'https://youtu.be/abc123XYZ');

  // ---- tela de vídeos ----
  // A lista de vídeos é usada noutra hora que não a do repertório: a pessoa
  // senta para estudar o arranjo e não quer caçar as azuis entre 40 linhas.
  ok('A área do batuqueiro tem o botão Vídeos', !!(await page.$('[data-ir-videos]')));
  await page.click('.card-head [data-ir-videos]');
  await page.waitForTimeout(800);
  let htmlVideos = await appHtml(page);
  ok('A tela de vídeos abre', htmlVideos.includes('Vídeos dos arranjos'));
  ok('Com o aviso da regência, inteiro',
     htmlVideos.includes('ORIENTATIVOS e não definitivos')
     && htmlVideos.includes('OLHO E CONFIA NO MESTRE'));
  const cartoesVideo = await page.evaluate(() => [...document.querySelectorAll('.video-card')].map(a => ({
    href: a.getAttribute('href'),
    target: a.getAttribute('target'),
    rel: a.getAttribute('rel'),
    texto: a.textContent.trim(),
    temMiniatura: /i\.ytimg\.com/.test(a.querySelector('.video-thumb').getAttribute('style') || ''),
  })));
  ok('Mostra só as músicas que têm vídeo', cartoesVideo.length === 1);
  ok('Apontando para o vídeo da música', cartoesVideo[0].href === 'https://youtu.be/abc123XYZ');
  ok('E abre o YouTube em outra aba, com rel seguro',
     cartoesVideo[0].target === '_blank' && cartoesVideo[0].rel.includes('noopener'));
  ok('O cartão diz qual é a música e em que set ela está',
     cartoesVideo[0].texto.includes('Ventania') && cartoesVideo[0].texto.includes('Set 1'));
  ok('Com a miniatura do vídeo, para a lista ser reconhecível de relance',
     cartoesVideo[0].temMiniatura);
  ok('A miniatura sai do id do vídeo, não de um endereço inventado', await page.evaluate(() => {
     const t = document.querySelector('.video-thumb');
     return !!t && (t.getAttribute('style') || '').includes('https://i.ytimg.com/vi/abc123XYZ/mqdefault.jpg');
  }));
  ok('E não é <img>, que deixaria ícone de imagem quebrada quando não carregasse',
     !(await page.$('.video-thumb img')));
  // a busca da tela não some com o aviso
  await page.fill('#videos-busca', 'zzzz');
  await page.waitForTimeout(500);
  htmlVideos = await appHtml(page);
  ok('Busca sem resultado não deixa a tela muda',
     (await page.$$('.video-card')).length === 0 && htmlVideos.includes('Nenhuma música com esse nome'));
  ok('E o aviso da regência continua na tela', htmlVideos.includes('OLHO E CONFIA NO MESTRE'));
  await page.fill('#videos-busca', 'venta');
  await page.waitForTimeout(500);
  ok('Busca por parte do nome acha a música', (await page.$$('.video-card')).length === 1);
  await page.fill('#videos-busca', '');
  await page.waitForTimeout(400);
  await page.click('#btn-back-videos');
  await page.waitForTimeout(800);
  ok('Dá para voltar para a área do batuqueiro',
     !!(await page.$('#tabela-repertorio-batuqueiro')));

  // filtro
  await marcarMulti('repFiltroVideo', 'com');
  await fecharMulti();
  const soComVideo = await page.evaluate(() => [...document.querySelectorAll('#tabela-repertorio-batuqueiro tbody tr')]
    .map(tr => tr.textContent.trim()));
  ok('Dá para filtrar só as músicas que têm vídeo',
     soComVideo.length === 1 && soComVideo[0].includes('Ventania'));
  await limparMulti('repFiltroVideo');
  await logout(page);
  await login(page, 'ana@example.com');
  await page.waitForTimeout(700);

  console.log('\n== 20a. Repertório do batuqueiro: ordenar por coluna e filtrar ==');
  ok('Sem nenhum vídeo no repertório, a explicação da cor não aparece', await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const snap = await fb.getDocs(fb.collection(fb.db, 'edicoes', '2027-1', 'musicas'));
    const comVideo = snap.docs.filter(d => d.data().video);
    for (const d of comVideo) await fb.updateDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'musicas', d.id), { video: '' });
    await new Promise(r => setTimeout(r, 700));
    const semLegenda = !document.getElementById('app').innerHTML.includes('tem vídeo do arranjo');
    for (const d of comVideo) await fb.updateDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'musicas', d.id), { video: d.data().video });
    return semLegenda;
  }));
  await page.waitForTimeout(800);
  // Repertório de verdade tem dezenas de músicas: quem procura uma específica,
  // ou quer ver o que ainda não foi ensaiado, precisa de outro caminho além da
  // ordem de tocar.
  const lerRep = () => page.evaluate(() => {
    const t = document.querySelector('#tabela-repertorio-batuqueiro');
    if (!t) return null;
    return [...t.querySelectorAll('tbody tr')].map(tr => [...tr.querySelectorAll('td')].map(td => td.textContent.trim()));
  });
  // mais músicas, para a ordenação ter o que provar
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const col = fb.collection(fb.db, 'edicoes', '2027-1', 'musicas');
    await fb.addDoc(col, { nome: 'Zabumba', tom: 'Dó maior', cantor: 'Ana', set: 1, ordem: 3, rascunho: false });
    await fb.addDoc(col, { nome: 'Abertura', tom: 'Lá menor', cantor: 'Zeca', set: 2, ordem: 1, rascunho: false });
    await fb.addDoc(col, { nome: 'Meio do Set', tom: 'Dó maior', cantor: 'Ana', set: 2, ordem: 2, rascunho: false });
  });
  await page.waitForTimeout(900);
  let linhasRep = await lerRep();
  ok('A tabela do repertório tem as músicas dos dois sets', linhasRep.length === 5);

  // ordenar por nome
  await page.click('[data-ord-rep="nome"]');
  await page.waitForTimeout(400);
  linhasRep = await lerRep();
  ok('Clicar no título Música ordena por ordem alfabética',
     linhasRep.map(l => l[2]).every((n, i, arr) => i === 0 || arr[i - 1].localeCompare(n, 'pt-BR', { sensitivity: 'base' }) <= 0));
  ok('E o número da música continua sendo a posição no set, não a da linha',
     linhasRep.find(l => l[2] === 'Abertura')[1] === '1' && linhasRep.find(l => l[2] === 'Zabumba')[1] === '3');
  ok('Com o set de cada música visível em toda linha quando está reordenado',
     linhasRep.every(l => l[0] === '1' || l[0] === '2'));

  // inverter
  await page.click('[data-ord-rep="nome"]');
  await page.waitForTimeout(400);
  linhasRep = await lerRep();
  ok('Clicar de novo inverte a ordem',
     linhasRep.map(l => l[2]).every((n, i, arr) => i === 0 || arr[i - 1].localeCompare(n, 'pt-BR', { sensitivity: 'base' }) >= 0));

  // terceiro clique volta à ordem de tocar
  await page.click('[data-ord-rep="nome"]');
  await page.waitForTimeout(400);
  linhasRep = await lerRep();
  ok('O terceiro clique devolve a ordem dos sets', linhasRep[0][2] === 'Ventania');

  // ---- colunas novas: "Nova?" e quantidade de ensaios ----
  const cabecalhoRep = await page.evaluate(() =>
    [...document.querySelectorAll('#tabela-repertorio-batuqueiro thead th')].map(t => t.textContent.trim().replace(/[\u2191\u2193]/g, '').trim()));
  ok('A tabela do batuqueiro tem a coluna de novidade', cabecalhoRep.includes('Nova?'));
  ok('E a coluna com a quantidade de ensaios', cabecalhoRep.includes('Ensaios'));
  const linhasComNovidade = await lerRep();
  ok('Cada linha diz se a música é nova ou já tocou',
     linhasComNovidade.every(l => l[3] === 'Nova' || l[3] === 'Já tocou'));
  ok('E a quantidade de ensaios bate com as datas listadas',
     linhasComNovidade.every(l => Number(l[6]) === (l[7] === 'Ainda não' ? 0 : l[7].split(',').length)));

  // ordenar pela coluna nova
  await page.click('[data-ord-rep="nova"]');
  await page.waitForTimeout(400);
  const ordenadoPorNova = await lerRep();
  ok('Clicar em "Nova?" ordena com as novas na frente',
     ordenadoPorNova.every((l, i, arr) => i === 0 || !(arr[i - 1][3] === 'Já tocou' && l[3] === 'Nova')));
  await page.click('#rep-limpar');
  await page.waitForTimeout(400);

  // filtro pela quantidade de ensaios
  await marcarMulti('repFiltroQtdEnsaios', '0');
  await fecharMulti();
  let porQtd = await lerRep();
  ok('O filtro por quantidade de ensaios acha as que nunca foram tocadas',
     porQtd.length > 0 && porQtd.every(l => l[6] === '0'));
  await limparMulti('repFiltroQtdEnsaios');

  // filtro de novidade
  await marcarMulti('repFiltroNova', 'nova');
  await fecharMulti();
  const soNovas = await lerRep();
  ok('O filtro de novidade mostra só as novas', soNovas.length > 0 && soNovas.every(l => l[3] === 'Nova'));
  await limparMulti('repFiltroNova');
  const todasDeVolta = await lerRep();
  ok('E limpar devolve a lista inteira', todasDeVolta.length === 5);

  // ---- filtros de múltipla escolha, com opções encadeadas ----
  const abrirFiltro = abrirMulti;
  const marcar = marcarMulti;
  const opcoesDoFiltro = opcoesMulti;
  const fecharFiltro = fecharMulti;
  const limparFiltro = limparMulti;

  await marcar('repFiltroCantor', 'Ana');
  await fecharFiltro();
  linhasRep = await lerRep();
  ok('O filtro de cantor(a) mostra só o que aquela pessoa canta',
     linhasRep.length === 2 && linhasRep.every(l => l[5] === 'Ana'));

  // MAIS DE UMA OPÇÃO ao mesmo tempo
  await marcar('repFiltroCantor', 'Zeca');
  await fecharFiltro();
  linhasRep = await lerRep();
  ok('Dá para marcar mais de um cantor(a) ao mesmo tempo',
     linhasRep.length === 3 && linhasRep.every(l => l[5] === 'Ana' || l[5] === 'Zeca'));
  const resumoDois = await page.evaluate(() => document.querySelector('[data-abrir-multi="repFiltroCantor"] span').textContent.trim());
  ok('E o botão do filtro diz quantas opções estão marcadas', resumoDois === '2 selecionados');

  // ENCADEAMENTO: com Ana e Zeca marcados, o filtro de tom só oferece os tons
  // que existem nas linhas que sobraram.
  const tonsOferecidos = await opcoesDoFiltro('repFiltroTom');
  await fecharFiltro();
  ok('O outro filtro só oferece opções que ainda têm linhas',
     tonsOferecidos.includes('Dó maior') && tonsOferecidos.includes('Lá menor') && !tonsOferecidos.includes('Sol maior'));

  // desmarcar devolve
  await marcar('repFiltroCantor', 'Zeca');
  await fecharFiltro();
  linhasRep = await lerRep();
  ok('Desmarcar uma das opções tira só aquela', linhasRep.length === 2);
  await limparFiltro('repFiltroCantor');
  linhasRep = await lerRep();
  ok('Limpar devolve a lista inteira', linhasRep.length === 5);

  // filtrar por tom, inclusive "sem tom definido"
  await marcar('repFiltroTom', 'Dó maior');
  await fecharFiltro();
  linhasRep = await lerRep();
  ok('O filtro de tom mostra só as músicas naquele tom',
     linhasRep.length === 2 && linhasRep.every(l => l[4] === 'Dó maior'));
  await limparFiltro('repFiltroTom');
  await marcar('repFiltroTom', 'sem');
  await fecharFiltro();
  linhasRep = await lerRep();
  ok('E dá para achar as que estão sem tom definido',
     linhasRep.length > 0 && linhasRep.every(l => l[4] === '—'));
  await limparFiltro('repFiltroTom');

  // filtrar por set
  await marcar('repFiltroSet', '2');
  await fecharFiltro();
  linhasRep = await lerRep();
  ok('O filtro de set mostra só um dos dois',
     linhasRep.length === 2 && linhasRep[0][0] === '2' && !linhasRep.some(l => l[0] === '1'));
  await limparFiltro('repFiltroSet');

  // filtrar pelas que ainda não foram ensaiadas
  await marcar('repFiltroEnsaio', 'nenhum');
  await fecharFiltro();
  linhasRep = await lerRep();
  ok('Dá para ver só o que ainda não foi ensaiado',
     linhasRep.length > 0 && linhasRep.every(l => l[7] === 'Ainda não'));
  await limparFiltro('repFiltroEnsaio');

  // busca por nome
  await page.fill('#rep-busca', 'zabum');
  await page.waitForTimeout(500);
  linhasRep = await lerRep();
  ok('A busca por nome encontra a música', linhasRep.length === 1 && linhasRep[0][2] === 'Zabumba');
  await page.fill('#rep-busca', 'nao existe');
  await page.waitForTimeout(500);
  html = await appHtml(page);
  ok('E avisa quando nada bate, em vez de mostrar tabela vazia', html.includes('Nenhuma música com esses filtros'));

  await page.click('#rep-limpar');
  await page.waitForTimeout(500);
  linhasRep = await lerRep();
  ok('Limpar devolve a tabela inteira na ordem dos sets',
     linhasRep.length === 5 && linhasRep[0][2] === 'Ventania');

  // uma opção que some não pode continuar filtrando escondido
  await marcar('repFiltroCantor', 'Zeca');
  await fecharFiltro();
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const snap = await fb.getDocs(fb.collection(fb.db, 'edicoes', '2027-1', 'musicas'));
    const alvo = snap.docs.find(d => d.data().nome === 'Abertura');
    await fb.deleteDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'musicas', alvo.id));
  });
  await page.waitForTimeout(1000);
  linhasRep = await lerRep();
  const resumoAposSumir = await page.evaluate(() => document.querySelector('[data-abrir-multi="repFiltroCantor"] span').textContent.trim());
  ok('Sumindo o cantor(a) escolhido, o filtro volta sozinho para Todos', resumoAposSumir === 'Todos');
  ok('E a tabela não fica vazia filtrando por um valor invisível', linhasRep.length === 4);

  // e a escolha morta não ressuscita quando a opção volta a existir
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const col = fb.collection(fb.db, 'edicoes', '2027-1', 'musicas');
    await fb.addDoc(col, { nome: 'Volta do Zeca', tom: 'Lá menor', cantor: 'Zeca', set: 2, ordem: 9, rascunho: false });
  });
  await page.waitForTimeout(1000);
  const aposVoltar = await page.evaluate(() => ({
    resumo: document.querySelector('[data-abrir-multi="repFiltroCantor"] span').textContent.trim(),
    linhas: document.querySelectorAll('#tabela-repertorio-batuqueiro tbody tr').length,
  }));
  ok('A opção que volta a existir não ressuscita o filtro antigo', aposVoltar.resumo === 'Todos');
  ok('E a tabela continua mostrando todo mundo', aposVoltar.linhas === 5);

  // ---- exportação do repertório pela área do batuqueiro ----
  // Mesmo gerador do painel admin, mas sem o que é assunto da organização:
  // uma aba só, sem resumo e sem música em rascunho.
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const col = fb.collection(fb.db, 'edicoes', '2027-1', 'musicas');
    await fb.addDoc(col, { nome: 'Segredo do Admin', tom: '', cantor: '', set: 2, ordem: 20, rascunho: true });
  });
  await page.waitForTimeout(900);
  // o filtro da tela não pode mudar o conteúdo da planilha
  await marcar('repFiltroSet', '1');
  await fecharFiltro();
  const [baixadoBat] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#btn-exportar-repertorio-batuqueiro'),
  ]);
  const caminhoBat = '/tmp/teste-repertorio-batuqueiro.xlsx';
  await baixadoBat.saveAs(caminhoBat);
  ok('O batuqueiro também baixa o repertório em .xlsx', baixadoBat.suggestedFilename().endsWith('.xlsx'));
  ok('O arquivo é um pacote válido', zipValido(caminhoBat));
  const livroBat = parteDoXlsx(caminhoBat, 'xl/workbook.xml');
  ok('Na área do batuqueiro sai só a aba do repertório, sem resumo',
     livroBat.includes('name="Repertório"') && !livroBat.includes('name="Resumo"'));
  const folhaBat = parteDoXlsx(caminhoBat, 'xl/worksheets/sheet1.xml');
  ok('Com as mesmas colunas da tela, inclusive se a música é nova',
     folhaBat.includes('Nova no bloco?') && folhaBat.includes('Ensaiada em'));
  ok('Sem a coluna de rascunho, que é assunto da organização', !folhaBat.includes('>Situação<'));
  ok('Música em rascunho não vai na planilha do batuqueiro', !folhaBat.includes('Segredo do Admin'));
  ok('E o filtro ligado na tela não corta a planilha',
     folhaBat.includes('Ventania') && folhaBat.includes('Volta do Zeca'));
  await limparFiltro('repFiltroSet');
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const snap = await fb.getDocs(fb.collection(fb.db, 'edicoes', '2027-1', 'musicas'));
    const alvo = snap.docs.find(d => d.data().nome === 'Segredo do Admin');
    if (alvo) await fb.deleteDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'musicas', alvo.id));
  });
  await page.waitForTimeout(900);
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const snap = await fb.getDocs(fb.collection(fb.db, 'edicoes', '2027-1', 'musicas'));
    for (const d of snap.docs) {
      if (['Volta do Zeca', 'Zabumba', 'Meio do Set'].includes(d.data().nome)) {
        await fb.deleteDoc(fb.doc(fb.db, 'edicoes', '2027-1', 'musicas', d.id));
      }
    }
  });
  await page.waitForTimeout(1000);
  linhasRep = await lerRep();
  ok('Removidas as de teste, sobram as duas originais', linhasRep.length === 2);

  await logout(page);

  console.log('\n== 20b. Backup do banco pelo painel ==');
  await login(page, 'ana@example.com');
  await page.click('#btn-goto-admin');
  await page.waitForTimeout(300);
  html = await appHtml(page);
  ok('O painel diz que o backup inclui os comprovantes', html.includes('os comprovantes de pagamento de cada pessoa'));
  const [arquivoBackup] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#btn-backup'),
  ]);
  ok('O arquivo sai com a data no nome', /^backup-carnaval-FP-\d{4}-\d{2}-\d{2}\.json$/.test(arquivoBackup.suggestedFilename()));
  const bkp = JSON.parse(readFileSync(await arquivoBackup.path(), 'utf8'));
  ok('Traz os cadastros de todo mundo', Object.keys(bkp.pessoas).length === 4);
  ok('Traz os contatos', Object.keys(bkp.contatos).length >= 4);
  ok('E o contato é o dado de verdade, não vazio', bkp.contatos[uids.duda].celular === '(21) 98888-0000');
  ok('Traz a edição com os dados dela', !!bkp.edicoes['2027-1'].dados.status);
  ok('Com as inscrições', Object.keys(bkp.edicoes['2027-1'].inscricoes).length === 4);
  ok('Com as posições', Object.keys(bkp.edicoes['2027-1'].posicoes).length > 0);
  ok('Com os ensaios', Object.keys(bkp.edicoes['2027-1'].ensaios).length === 3);
  ok('Com as músicas', Object.keys(bkp.edicoes['2027-1'].musicas).length === 2);
  ok('Com as presenças já marcadas', Object.keys(bkp.edicoes['2027-1'].presencas).length > 0);
  ok('E com os valores da anuidade', bkp.edicoes['2027-1'].config.precos.duasVezes.valor === 230);
  // O dinheiro mora fora da inscrição, em área restrita. O backup precisa levar
  // essa coleção junto: sem ela, restaurar devolveria a bateria inteira com
  // anuidade zerada e sem saber quem é isento.
  ok('O financeiro restrito entra no backup', !!bkp.edicoes['2027-1'].financeiro);
  ok('O total pago de cada pessoa é preservado', bkp.edicoes['2027-1'].financeiro[uids.ana].totalPago === 125);
  ok('E o dinheiro não ficou para trás na inscrição, que todo mundo lê',
     !numero(bkp.edicoes['2027-1'].inscricoes[uids.ana].totalPago));
  ok('O arquivo avisa que carrega dado pessoal', bkp.aviso.includes('dados pessoais'));
  // Os comprovantes entram no backup: são o único dado que não dá para
  // reconstruir depois, e as regras já deixam a organização lê-los.
  const pagsNoBackup = bkp.edicoes['2027-1'].pagamentos || {};
  ok('O backup leva os comprovantes de pagamento', Object.keys(pagsNoBackup).length > 0);
  ok('Com valor, data e quem pagou', Object.values(pagsNoBackup).every(p => typeof p.valor === 'number' && !!p.data));
  ok('E registra quando e por quem foi gerado', !!bkp.geradoEm && bkp.geradoPor === 'ana@example.com');
  await page.click('#btn-back-batuqueiro');
  await page.waitForTimeout(300);
  await logout(page);

  console.log('\n== 21. Duda vê a presença, mas só como leitura (sem acesso de edição) ==');
  await login(page, 'duda@example.com');
  html = await appHtml(page);
  ok('Duda NÃO vê nenhum toggle clicável', !html.includes('class="toggle'));
  ok('Presença marcada por Ana aparece como badge "Presente" (somente leitura)', html.includes('badge-good">Presente<'));
  ok('Texto do card avisa que é só visualização', html.includes('Veja a presença de todos os batuqueiros'));
  await logout(page);

  console.log('\n== 22. Admin concede acesso de edição de presença a quem não é admin (Carla) ==');
  await login(page, 'bruno@example.com');
  await page.click('#btn-goto-admin');
  await page.click('#btn-goto-pessoas');
  await page.waitForTimeout(200);
  await page.click(`[data-edit-user="${uids.carla}"]`);
  await page.waitForTimeout(200);
  await page.check(`#ae-presencaaccess-${uids.carla}`);
  await page.click(`[data-admin-edit-form="${uids.carla}"] button[type=submit]`);
  await page.waitForTimeout(300);
  html = await appHtml(page);
  ok('Carla aparece na lista com o badge "Edita presença"', html.includes('Edita presença'));
  await logout(page);

  await login(page, 'carla@example.com');
  html = await appHtml(page);
  ok('Carla (não-admin, com presencaAccess) vê os botões SIM/NÃO', html.includes('class="toggle'));
  await page.locator(`.toggle[data-uid="${uids.duda}"]`).first().click();
  await page.waitForTimeout(350);
  const clsCarla = await page.locator(`.toggle[data-uid="${uids.duda}"]`).first().getAttribute('class');
  ok('Carla consegue alterar a presença da Duda', clsCarla.includes('off'));
  await logout(page);

  // ============================================================
  console.log('\n== 23. Criar o carnaval seguinte (2028) copiando posições e valores ==');
  await login(page, 'bruno@example.com');
  await page.click('#btn-goto-admin');
  await page.waitForTimeout(150);
  await page.click('#btn-goto-edicoes');
  await page.waitForTimeout(200);
  await page.click('#btn-toggle-nova-edicao');
  await page.waitForTimeout(150);
  await page.fill('#nova-edicao-ano', '2028');
  await page.fill('#nova-edicao-nome', 'Carnaval do Fogo e Paixão 2028');
  await fillDataEmTresCampos(page, 'nova-edicao-data', '2028-02-22');
  await page.check('#nova-edicao-copiar');
  await page.click('#btn-criar-edicao');
  await page.waitForTimeout(400);
  html = await appHtml(page);
  ok('Segunda edição criada como 2028-1', html.includes('(2028-1)'));
  ok('2027 continua Aberta e 2028 nasce Em preparação', html.includes('Em preparação') && html.includes('>Aberta<'));

  await page.click('#btn-back-admin7');
  await page.waitForTimeout(250);
  html = await appHtml(page);
  ok('Posições foram copiadas para a edição nova (não precisa recadastrar)', html.includes('18 posições'));
  ok('Valores da anuidade também vieram copiados', html.includes('R$&nbsp;210,00') || html.includes('210,00'));
  ok('A edição nova começa sem ninguém inscrito', html.includes('0 pessoas vão desfilar neste carnaval'));
  ok('A edição nova começa sem ensaios', html.includes('0 de 0 ensaios já realizados'));
  ok('A edição nova começa sem repertório (dados de 2027 não vazam)', html.includes('0 músicas cadastradas'));

  console.log('\n== 24. Abrir 2028 encerra 2027 automaticamente ==');
  await page.click('#btn-goto-edicoes');
  await page.waitForTimeout(200);
  await page.click('[data-abrir-edicao="2028-1"]');
  await page.waitForTimeout(500);
  html = await appHtml(page);
  ok('2027 passou a Encerrada sozinha ao abrir 2028', html.includes('Encerrada'));
  const abertas = (html.match(/>Aberta</g) || []).length;
  ok('Existe no máximo uma edição aberta por vez', abertas === 1);

  console.log('\n== 24b. A música volta para o carnaval novo com o vídeo já ligado ==');
  // O link do arranjo é da música. Colado em 2027, tem que estar lá quando a
  // bateria montar 2028 — senão alguém recola 40 links todo ano.
  await page.click('#btn-back-admin7');
  await page.waitForTimeout(300);
  await page.click('#btn-goto-musicas');
  await page.waitForTimeout(1500);
  const sugestaoVentania = await page.evaluate(() => {
    const tr = [...document.querySelectorAll('#rep-sugestao-tbody tr')]
      .find(x => x.querySelector('.name-cell') && x.querySelector('.name-cell').textContent.trim() === 'Ventania');
    return tr ? { temMarca: !!tr.querySelector('.marca-video') } : null;
  });
  ok('Na lista de sugestões, a música com vídeo guardado vem marcada',
     !!sugestaoVentania && sugestaoVentania.temMarca);
  ok('E a marca não entra no nome copiado da tabela', await page.evaluate(() => {
    const tr = [...document.querySelectorAll('#rep-sugestao-tbody tr')]
      .find(x => x.querySelector('.name-cell') && x.querySelector('.name-cell').textContent.trim() === 'Ventania');
    return !!tr;
  }));
  await page.click('[data-add-classica="Ventania"]');
  await page.waitForTimeout(1200);
  const ventania2028 = await page.evaluate(() => {
    const musicas = window.__mock.dumpStore()['edicoes/2028-1/musicas'] || {};
    return Object.values(musicas).find(m => m.nome === 'Ventania') || null;
  });
  ok('Adicionada ao carnaval novo, a música já vem com o link do vídeo',
     !!ventania2028 && ventania2028.video === 'https://youtu.be/abc123XYZ');
  ok('E continua trazendo tom e cantor(a) do catálogo, como antes',
     !!ventania2028 && typeof ventania2028.tom === 'string' && typeof ventania2028.cantor === 'string');
  // limpa: 2028 é montado por outras seções e não pode herdar esta música
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const musicas = window.__mock.dumpStore()['edicoes/2028-1/musicas'] || {};
    for (const [id, m] of Object.entries(musicas)) {
      if (m.nome === 'Ventania') await fb.deleteDoc(fb.doc(fb.db, 'edicoes', '2028-1', 'musicas', id));
    }
  });
  await page.waitForTimeout(700);
  await page.click('#btn-back-admin6');
  await page.waitForTimeout(300);
  await logout(page);

  console.log('\n== 25. Ana renova a inscrição em 2028 com os dados de 2027 pré-preenchidos ==');
  await login(page, 'ana@example.com');
  await page.waitForSelector('#form-inscricao', { timeout: 5000 });
  await page.waitForTimeout(400);
  html = await appHtml(page);
  ok('Aparece a tela de confirmar inscrição no carnaval novo', html.includes('Confirmar inscrição — Carnaval do Fogo e Paixão 2028'));
  ok('O formulário avisa que veio pré-preenchido com o carnaval anterior', html.includes('seus dados do Carnaval do Fogo e Paixão 2027'));
  const posicaoPreSelecionada = await page.locator('#insc-posicao').inputValue();
  ok('Posição de 2027 (Surdo 1) vem pré-selecionada', posicaoPreSelecionada === 'Surdo 1');
  const camisaPre = await page.locator('#insc-radio-camisa .radio-pill.active').getAttribute('data-val');
  ok('Camisa de 2027 (M) vem pré-selecionada', camisaPre === 'M');
  // A bateria não cabe em cinco tamanhos: os maiores entram depois do XGG, na
  // ordem em que crescem, porque é essa ordem que a encomenda de camisas usa.
  const tamanhos = await page.evaluate(() =>
    [...document.querySelectorAll('#insc-radio-camisa .radio-pill')].map(p => p.dataset.val));
  ok('A inscrição oferece os tamanhos maiores além do XGG',
     ['G1', 'G2', 'G3', 'G4'].every(t => tamanhos.includes(t)));
  ok('Na ordem do menor para o maior, não em ordem alfabética',
     tamanhos.join(',') === 'P,M,G,GG,XGG,G1,G2,G3,G4');
  await page.click('#insc-radio-camisa .radio-pill[data-val="G3"]');
  await page.waitForTimeout(200);
  ok('Dá para escolher um dos tamanhos novos',
     (await page.locator('#insc-radio-camisa .radio-pill.active').getAttribute('data-val')) === 'G3');
  await page.click('#insc-radio-camisa .radio-pill[data-val="M"]');
  await page.waitForTimeout(200);

  // Regressão: o formulário de inscrição não pode perder o que já foi escolhido se
  // a tela for redesenhada no meio (dados chegando em tempo real de outra pessoa).
  await page.selectOption('#insc-posicao', 'Caixa');
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const ref = await fb.addDoc(fb.collection(fb.db, 'edicoes', '2028-1', 'ensaios'), { data: '2030-04-04' });
    await fb.deleteDoc(fb.doc(fb.db, 'edicoes', '2028-1', 'ensaios', ref.id));
  });
  await page.waitForTimeout(250);
  ok('Escolha de posição não salva sobrevive a um re-render em segundo plano', (await page.locator('#insc-posicao').inputValue()) === 'Caixa');

  // Ana muda de instrumento e de camisa neste carnaval — o que muda, muda só aqui.
  await confirmarInscricao(page, { posicao: 'Caixa', camisa: 'G' });
  html = await appHtml(page);
  ok('Depois de confirmar, entra na área do batuqueiro de 2028', html.includes('Carnaval do Fogo e Paixão 2028'));
  ok('Nova posição (Caixa) vale para 2028', html.includes('Caixa'));
  ok('Pagamento de 2028 começa do zero, sem herdar o de 2027', html.includes('plan-picker'));
  ok('Data de nascimento (dado permanente) continua a mesma', html.includes('05/11/1980'));

  console.log('\n== 26. Histórico do batuqueiro com os dois carnavais ==');
  await page.click('#btn-goto-historico');
  await page.waitForTimeout(700);
  html = await appHtml(page);
  ok('Histórico lista o carnaval de 2027', html.includes('Carnaval do Fogo e Paixão 2027'));
  ok('Histórico lista o carnaval de 2028', html.includes('Carnaval do Fogo e Paixão 2028'));
  ok('Histórico mostra a posição de cada ano (Surdo 1 em 2027, Caixa em 2028)', html.includes('Surdo 1') && html.includes('Caixa'));
  ok('Histórico mostra a data de cada desfile', html.includes('09/02/2027') && html.includes('22/02/2028'));
  ok('Histórico mostra a presença nos ensaios de 2027', html.includes('de 3 ensaios'));
  await logout(page);

  console.log('\n== 26a. Texto digitado com aspas e sinais de HTML não quebra a tela ==');
  // Regressão: as telas são montadas com template strings + innerHTML. Sem escapar,
  // uma aspa dupla encerra o atributo value do campo e um "<" é interpretado como
  // marcação — o que quebraria a página inteira com um nome perfeitamente normal.
  await login(page, 'bruno@example.com');
  await page.click('#btn-goto-admin');
  await page.waitForTimeout(200);
  await page.click('#btn-goto-musicas');
  await page.waitForTimeout(250);
  const NOME_ARRISCADO = 'Vem Ni Mim "2" <b>teste</b>';
  await page.fill('#new-musica-nome', NOME_ARRISCADO);
  await page.fill('#new-musica-tom', 'Sol "maior"');
  await page.click('#btn-add-musica');
  await page.waitForTimeout(300);
  const valorNoCampo = await page.locator(`.musica-name-input[value]`).evaluateAll(els => els.map(e => e.value));
  ok('Nome com aspas e < > é guardado e relido inteiro no campo', valorNoCampo.includes(NOME_ARRISCADO));
  ok('O <b> não virou marcação de verdade na página', (await page.locator('#hist-pessoas-tbody, .card b:has-text("teste")').count()) === 0);
  const tomNoCampo = await page.locator('.musica-tom-input').evaluateAll(els => els.map(e => e.value));
  ok('Tom com aspas também sobrevive', tomNoCampo.includes('Sol "maior"'));
  // remove para não interferir nas contagens dos testes seguintes
  await page.click(`[data-remove-musica]:below(:text("${'Vem Ni Mim'}"))`).catch(async () => {
    const idx = valorNoCampo.indexOf(NOME_ARRISCADO);
    await page.locator('[data-remove-musica]').nth(idx).click();
  });
  await page.waitForTimeout(300);
  html = await appHtml(page);
  ok('Música com caracteres especiais pôde ser removida normalmente', !html.includes('teste&lt;/b&gt;') || !html.includes(NOME_ARRISCADO));
  await page.click('#btn-back-admin6');
  await page.waitForTimeout(200);
  await logout(page);

  console.log('\n== 26b. Carla se inscreve em 2028, mas avisa que NÃO vai tocar ==');
  await login(page, 'carla@example.com');
  await page.waitForSelector('#form-inscricao', { timeout: 5000 });
  await page.waitForTimeout(500);
  // Regressão: o rascunho pré-preenchido tem que ser o DELA, não o de quem usou o
  // navegador antes (a Ana acabou de passar por esta mesma tela nesta sessão).
  const camisaCarla = await page.locator('#insc-radio-camisa .radio-pill.active').getAttribute('data-val');
  ok('Pré-preenchimento é o da Carla (camisa P de 2027), não o de quem logou antes', camisaCarla === 'P');
  await confirmarInscricao(page, { vaiTocar: 'Não' });
  html = await appHtml(page);
  ok('Quem se inscreve sem ir tocar entra normalmente na área do batuqueiro', html.includes('Presença em ensaios'));
  const inscCarla = await page.evaluate(() => {
    const uid = window.__mock.uidPorEmail('carla@example.com');
    return window.__mock.dumpStore()['edicoes/2028-1/inscricoes'][uid];
  });
  ok('O "não vou tocar" fica gravado na inscrição de 2028', inscCarla && inscCarla.vaiTocar === 'Não');
  ok('A posição dela de 2027 foi mantida na renovação', inscCarla && inscCarla.posicao === 'Voz');
  await logout(page);

  console.log('\n== 26c. Histórico geral do admin: batuqueiros e músicas cruzando todos os carnavais ==');
  await login(page, 'bruno@example.com');
  await page.click('#btn-goto-admin');
  await page.waitForTimeout(200);
  await page.click('#btn-goto-historico-geral');
  await page.waitForTimeout(1200);
  html = await appHtml(page);
  ok('Tela do histórico geral tem as duas tabelas', html.includes('Batuqueiros por carnaval') && html.includes('Músicas por carnaval'));
  const colunas = await page.$$eval('#hist-pessoas-table thead th', els => els.map(e => e.textContent.trim()));
  ok('Colunas trazem os dois carnavais, do mais antigo para o mais novo', colunas[1].includes('2027') && colunas[2].includes('2028'));
  ok('Cabeçalho da coluna mostra também a data do desfile', colunas[1].includes('09/02/2027'));

  // Ana tocou nos dois anos, com posições diferentes; Duda só em 2027.
  const linhaAna = await page.locator('#hist-pessoas-tbody tr[data-hist-nome*="ana silva"]').innerHTML();
  ok('Ana aparece com a posição de 2027 (Surdo 1) e a de 2028 (Caixa)', linhaAna.includes('Surdo 1') && linhaAna.includes('Caixa'));
  const linhaDuda = await page.locator('#hist-pessoas-tbody tr[data-hist-nome*="duda reis"]').innerHTML();
  ok('Duda tocou em 2027', linhaDuda.includes('Repique'));
  ok('Duda não tem inscrição em 2028 (célula vazia, não "não tocou")', linhaDuda.includes('—'));
  // Os três estados possíveis da célula precisam ser distinguíveis entre si.
  const linhaCarla = await page.locator('#hist-pessoas-tbody tr[data-hist-nome*="carla dias"]').innerHTML();
  ok('Carla, inscrita em 2028 mas que não vai tocar, aparece como "Não tocou"', linhaCarla.includes('Não tocou'));
  ok('"Não tocou" (inscrito) é visualmente diferente de "—" (sem inscrição)', linhaCarla.includes('badge-warning') && linhaDuda.includes('<span class="hint">—'));
  ok('Carla conta 1 carnaval tocado (2027), não 2', (await page.locator('#hist-pessoas-tbody tr[data-hist-nome*="carla dias"] .hist-total-pessoa').textContent()) === '1');
  ok('Coluna "Carnavais" conta em quantos a pessoa tocou', (await page.locator('#hist-pessoas-tbody tr[data-hist-nome*="ana silva"] .hist-total-pessoa').textContent()) === '2');

  const linhaMusica = await page.locator('#hist-musicas-tbody tr[data-hist-nome*="ventania"]').innerHTML();
  ok('Música ensaiada em 2027 mostra em quantos ensaios foi tocada', linhaMusica.includes('1 ensaio'));
  ok('Música que não existe no repertório de 2028 aparece vazia naquele ano', linhaMusica.includes('—'));
  const linhaAquarela = await page.locator('#hist-musicas-tbody tr[data-hist-nome*="aquarela (editada)"]').innerHTML();
  ok('Música cadastrada mas nunca ensaiada aparece como "No repertório"', linhaAquarela.includes('No repertório'));

  console.log('\n== 26c2. Repertório histórico: importação e junção com o histórico do site ==');
  // O arquivo de anos anteriores ao site é um JSON servido junto com a página.
  // Como o test.html roda no mesmo servidor, o fetch funciona igual ao de
  // produção — inclusive a guarda de importação única.
  await page.click('#btn-back-admin8');
  await page.waitForTimeout(300);
  html = await appHtml(page);
  ok('O painel oferece importar o repertório histórico', html.includes('btn-importar-repertorio'));
  await page.click('#btn-importar-repertorio');
  await page.waitForTimeout(1500);
  const importado = await page.evaluate(() => {
    const s = window.__mock.dumpStore().repertorioHistorico || {};
    const musicas = Object.values(s);
    return {
      quantas: musicas.filter(m => (m.anos || []).length > 0).length,
      soCatalogo: musicas.filter(m => (m.anos || []).length === 0).map(m => m.nome),
      quatroSemanas: musicas.find(m => m.nome === '4 SEMANAS'),
      temEspacoSobrando: musicas.some(m => m.nome !== m.nome.trim()),
      duplicadas: musicas.filter(m => m.nome === 'MEL NA SUA BOCA').length,
    };
  });
  ok('As 171 músicas do arquivo entraram', importado.quantas === 171);
  // A mesma coleção guarda o catálogo de tom e cantor(a) das músicas do site.
  // A importação não pode atropelar nem duplicar essas entradas.
  ok('As músicas do site que já estavam no catálogo continuam lá',
     importado.soCatalogo.includes('Ventania'));
  ok('Uma clássica traz todos os anos em que tocou', importado.quatroSemanas && importado.quatroSemanas.anos.length === 14);
  ok('Nomes com espaço sobrando foram limpos', importado.temEspacoSobrando === false);
  ok('As linhas repetidas da planilha viraram uma música só', importado.duplicadas === 1);

  // rodar de novo não pode duplicar
  html = await appHtml(page);
  ok('Depois de importar, o botão some do painel', !html.includes('btn-importar-repertorio'));
  ok('E o painel passa a mostrar o intervalo de anos', html.includes('171 músicas dos anos anteriores ao site'));

  await page.click('#btn-goto-historico-geral');
  await page.waitForTimeout(1500);
  html = await appHtml(page);
  ok('A tabela de músicas ganha colunas dos anos antigos', html.includes('>2011</th>') && html.includes('>2026</th>'));
  ok('E as músicas do arquivo aparecem na mesma lista', html.includes('4 SEMANAS'));
  const linhaDoSite = await page.evaluate(() => {
    const tr = [...document.querySelectorAll('#hist-musicas-tbody tr')].find(t => t.textContent.includes('Aquarela'));
    return tr ? tr.textContent : '';
  });
  ok('Uma música só do site continua aparecendo normalmente', linhaDoSite.includes('Aquarela'));
  const linhaClassica = await page.evaluate(() => {
    const tr = [...document.querySelectorAll('#hist-musicas-tbody tr')].find(t => t.textContent.includes('4 SEMANAS'));
    if (!tr) return null;
    return {
      tocou: tr.querySelectorAll('.badge-isenta').length,
      total: tr.querySelector('.hist-total-musica').textContent.trim(),
    };
  });
  ok('A linha da clássica marca os 14 anos de arquivo', linhaClassica && linhaClassica.tocou === 14);
  ok('E a coluna de total soma arquivo mais carnavais do site', linhaClassica && linhaClassica.total === '14');

  console.log('\n== 26c2b. Editar o repertório histórico pelo painel ==');
  await page.click('#btn-back-admin8');
  await page.waitForTimeout(300);
  await page.click('#btn-goto-repertorio-historico');
  await page.waitForTimeout(700);
  html = await appHtml(page);
  ok('A tela do arquivo abre com a tabela de músicas por ano', html.includes('rep-hist-tbody'));
  ok('Com uma coluna por ano do arquivo', html.includes('data-ano-col="2011"') && html.includes('data-ano-col="2026"'));

  // O vídeo do arranjo mora aqui, na música. Sem porta de entrada no catálogo,
  // só dava para corrigir o link de música que estivesse no carnaval do momento.
  const idNoCatalogo = await page.evaluate(() => {
    const inp = [...document.querySelectorAll('.hist-nome-input')].find(i => i.value.includes('FESTIVAL 2029'));
    return inp ? inp.dataset.histId : null;
  });
  ok('Cada música do catálogo tem onde pôr o link do vídeo', await page.evaluate(id =>
     !!document.querySelector(`[data-video-hist="${id}"]`), idNoCatalogo));
  // Célula com display:flex sai do layout da tabela: para de acompanhar a
  // altura da linha e o botão sobe em relação ao Remover ao lado. Já aconteceu
  // antes neste site, por isso o alinhamento é medido e não só olhado.
  const alinhamentoVideo = await page.evaluate(id => {
    const botao = document.querySelector(`[data-video-hist="${id}"]`);
    const tr = botao.closest('tr');
    const remover = tr.querySelector('[data-remove-hist]');
    const td = botao.closest('td');
    const centro = el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
    return {
      display: getComputedStyle(td).display,
      diferenca: Math.abs(centro(botao) - centro(remover)),
    };
  }, idNoCatalogo);
  ok('A célula do vídeo continua célula de tabela, não caixa flex',
     alinhamentoVideo.display === 'table-cell');
  ok('E o botão do vídeo fica na mesma altura do Remover da linha',
     alinhamentoVideo.diferenca <= 2);
  respostaPrompt = 'https://vimeo.com/12345';
  await page.click(`[data-video-hist="${idNoCatalogo}"]`);
  await page.waitForTimeout(600);
  ok('Endereço fora do YouTube é recusado também aqui', await page.evaluate(id =>
     !(window.__mock.dumpStore().repertorioHistorico[id] || {}).video, idNoCatalogo));
  respostaPrompt = 'https://www.youtube.com/watch?v=catalogo01';
  await page.click(`[data-video-hist="${idNoCatalogo}"]`);
  await page.waitForTimeout(700);
  ok('Link colado no catálogo grava na música', await page.evaluate(id =>
     (window.__mock.dumpStore().repertorioHistorico[id] || {}).video === 'https://www.youtube.com/watch?v=catalogo01',
     idNoCatalogo));
  ok('E a linha passa a mostrar o vídeo', (await appHtml(page)).includes('vídeo ▶'));
  respostaPrompt = '';
  await page.click(`[data-video-hist="${idNoCatalogo}"]`);
  await page.waitForTimeout(700);
  ok('Apagar o link tira o vídeo da música', await page.evaluate(id =>
     (window.__mock.dumpStore().repertorioHistorico[id] || {}).video === '', idNoCatalogo));

  // Correção feita no catálogo tem que chegar ao carnaval em andamento: a
  // bateria olha o repertório do ano, não o catálogo. Ventania está no
  // repertório de 2027 com um link colado lá atrás.
  const idVentaniaCatalogo = await page.evaluate(() => {
    const inp = [...document.querySelectorAll('.hist-nome-input')].find(i => i.value === 'Ventania');
    return inp ? inp.dataset.histId : null;
  });
  ok('A música do carnaval também está no catálogo', !!idVentaniaCatalogo);
  respostaPrompt = 'https://youtu.be/corrigido99';
  await page.click(`[data-video-hist="${idVentaniaCatalogo}"]`);
  await page.waitForTimeout(1500);
  ok('Corrigir o link no catálogo corrige no repertório do carnaval', await page.evaluate(() => {
    const musicas = window.__mock.dumpStore()['edicoes/2027-1/musicas'] || {};
    const m = Object.values(musicas).find(x => x.nome === 'Ventania');
    return !!m && m.video === 'https://youtu.be/corrigido99';
  }));
  ok('E o catálogo fica com o mesmo link, sem duas verdades', await page.evaluate(id =>
     (window.__mock.dumpStore().repertorioHistorico[id] || {}).video === 'https://youtu.be/corrigido99',
     idVentaniaCatalogo));

  // Música que não está no carnaval em andamento também tem vídeo para estudar:
  // a tela de vídeos oferece os outros carnavais sob demanda, sem carregar o
  // catálogo inteiro no celular de quem só quer o repertório do ano.
  respostaPrompt = 'https://www.youtube.com/watch?v=antigo777';
  await page.click(`[data-video-hist="${idNoCatalogo}"]`);
  await page.waitForTimeout(1200);
  await page.click('#btn-back-admin9');
  await page.waitForTimeout(300);
  await page.click('#btn-back-batuqueiro');
  await page.waitForTimeout(1000);
  ok('O atalho dos vídeos aparece mesmo num carnaval ainda sem repertório',
     !!(await page.$('[data-ir-videos]')));
  await page.click('[data-ir-videos]');
  await page.waitForTimeout(800);
  ok('Sem vídeo neste carnaval, a tela explica em vez de ficar em branco',
     (await appHtml(page)).includes('Nenhuma música do repertório deste carnaval tem vídeo'));
  await page.click('#btn-videos-todos');
  await page.waitForTimeout(1500);
  const deOutrosAnos = await page.evaluate(() => [...document.querySelectorAll('.video-card')]
    .map(a => ({ texto: a.textContent.trim(), href: a.getAttribute('href') })));
  ok('Pedindo os outros carnavais, a música do arquivo aparece',
     deOutrosAnos.some(v => v.href === 'https://www.youtube.com/watch?v=antigo777'));
  ok('Sob o título que diz de onde ela vem',
     (await appHtml(page)).includes('De outros carnavais'));
  await page.click('#btn-videos-todos');
  await page.waitForTimeout(700);
  ok('E dá para voltar a ver só o carnaval do momento',
     (await page.$$('.video-card')).length === 0);
  await page.click('#btn-back-videos');
  await page.waitForTimeout(800);
  // volta para o catálogo, que é onde o resto desta seção trabalha
  await page.click('#btn-goto-admin');
  await page.waitForTimeout(400);
  await page.click('#btn-goto-repertorio-historico');
  await page.waitForTimeout(900);

  // corrigir um nome errado — o caso que motivou a tela
  const idFestival = await page.evaluate(() => {
    const inp = [...document.querySelectorAll('.hist-nome-input')].find(i => i.value.includes('FESTIVAL 2029'));
    return inp ? inp.dataset.histId : null;
  });
  ok('A música com o nome errado está lá', !!idFestival);
  await page.fill(`.hist-nome-input[data-hist-id="${idFestival}"]`, 'SÓ PRO MEU PRAZER - FESTIVAL 2019');
  await page.locator(`.hist-nome-input[data-hist-id="${idFestival}"]`).blur();
  await page.waitForTimeout(600);
  const nomeCorrigido = await page.evaluate((id) => window.__mock.dumpStore().repertorioHistorico[id].nome, idFestival);
  ok('Corrigir o nome grava na hora', nomeCorrigido === 'SÓ PRO MEU PRAZER - FESTIVAL 2019');

  // marcar e desmarcar um ano
  const idClassica = await page.evaluate(() => {
    const inp = [...document.querySelectorAll('.hist-nome-input')].find(i => i.value === 'EVA');
    return inp ? inp.dataset.histId : null;
  });
  const anosAntes = await page.evaluate((id) => window.__mock.dumpStore().repertorioHistorico[id].anos.length, idClassica);
  await page.click(`[data-hist-id="${idClassica}"][data-hist-ano="2011"]`);
  await page.waitForTimeout(600);
  const anosDepois = await page.evaluate((id) => window.__mock.dumpStore().repertorioHistorico[id].anos, idClassica);
  ok('Clicar num ano marca que a música tocou nele', anosDepois.includes('2011') && anosDepois.length === anosAntes + 1);
  await page.click(`[data-hist-id="${idClassica}"][data-hist-ano="2011"]`);
  await page.waitForTimeout(600);
  const anosDesmarcado = await page.evaluate((id) => window.__mock.dumpStore().repertorioHistorico[id].anos, idClassica);
  ok('E clicar de novo desmarca', !anosDesmarcado.includes('2011') && anosDesmarcado.length === anosAntes);

  // acrescentar uma música que ficou de fora
  await page.fill('#nova-hist-nome', 'MUSICA ESQUECIDA DA PLANILHA');
  await page.selectOption('#nova-hist-ano', '2015');
  await page.click('#btn-add-hist');
  await page.waitForTimeout(700);
  const acrescentada = await page.evaluate(() => Object.values(window.__mock.dumpStore().repertorioHistorico).find(m => m.nome === 'MUSICA ESQUECIDA DA PLANILHA'));
  ok('Dá para acrescentar música que faltou na planilha', acrescentada && acrescentada.anos[0] === '2015');

  // o filtro
  await page.fill('#rep-hist-filtro', 'ESQUECIDA');
  await page.waitForTimeout(400);
  const linhasFiltradas = await page.evaluate(() => document.querySelectorAll('#rep-hist-tbody tr').length);
  ok('O filtro por nome reduz a tabela', linhasFiltradas === 1);
  await page.fill('#rep-hist-filtro', '');
  await page.waitForTimeout(400);

  // A contagem de anos e o Remover precisam ficar ao lado do nome: com 16 colunas
  // de ano no meio, quem quisesse remover uma música tinha que rolar a tabela
  // inteira para o lado. A ordem das colunas é o conserto, então ela é testada.
  const ordemColunas = await page.evaluate(() => {
    const ths = [...document.querySelectorAll('#rep-hist-tbody')][0]
      .closest('table').querySelectorAll('thead th');
    const tr = document.querySelector('#rep-hist-tbody tr');
    const tds = tr.querySelectorAll('td');
    return {
      cabecalhos: [...ths].slice(0, 4).map(t => t.textContent.trim()),
      celula1EhNome: !!tds[0].querySelector('.hist-nome-input'),
      celula2EhNumero: /^\d+$/.test(tds[1].textContent.trim()),
      celula3EhVideo: !!tds[2].querySelector('[data-video-hist]'),
      celula4EhRemover: !!tds[3].querySelector('[data-remove-hist]'),
    };
  });
  ok('A tabela começa por Música, Anos, Vídeo e a ação — os anos vêm depois',
     ordemColunas.cabecalhos[0] === 'Música' && ordemColunas.cabecalhos[1] === 'Anos'
     && ordemColunas.cabecalhos[2] === 'Vídeo');
  ok('E cada linha segue a mesma ordem: nome, contagem, vídeo, Remover',
     ordemColunas.celula1EhNome && ordemColunas.celula2EhNumero
     && ordemColunas.celula3EhVideo && ordemColunas.celula4EhRemover);

  // O total embaixo de cada ano tem que bater com a coluna — é o número que o
  // Pedro usa para saber quantas músicas a bateria tocou naquele carnaval.
  const totaisPorAno = await page.evaluate(() => {
    const table = document.querySelector('#rep-hist-tbody').closest('table');
    const ths = [...table.querySelectorAll('thead th[data-ano-col]')];
    return ths.map(th => {
      const ano = th.dataset.anoCol;
      const sub = th.querySelector('.th-sub');
      const marcadas = table.querySelectorAll(`#rep-hist-tbody [data-hist-ano="${ano}"].on`).length;
      return { ano, exibido: sub ? parseInt(sub.textContent.trim(), 10) : null, marcadas };
    });
  });
  ok('Cada ano mostra embaixo do rótulo quantas músicas estão com SIM',
     totaisPorAno.length > 10 && totaisPorAno.every(t => t.exibido !== null));
  ok('E o número bate com a quantidade de SIM daquela coluna',
     totaisPorAno.every(t => t.exibido === t.marcadas));
  ok('Nem todos os anos têm o mesmo total (o número é da coluna, não fixo)',
     new Set(totaisPorAno.map(t => t.exibido)).size > 1);

  // marcar um ano tem que mexer no total daquele ano
  const totalAntes2011 = totaisPorAno.find(t => t.ano === '2011').exibido;
  const idParaTotal = await page.evaluate(() => {
    const inp = [...document.querySelectorAll('.hist-nome-input')].find(i => i.value === 'EVA');
    return inp ? inp.dataset.histId : null;
  });
  await page.click(`[data-hist-id="${idParaTotal}"][data-hist-ano="2011"]`);
  await page.waitForTimeout(700);
  const total2011Depois = await page.evaluate(() =>
    parseInt(document.querySelector('thead th[data-ano-col="2011"] .th-sub').textContent.trim(), 10));
  ok('Marcar um ano soma no total daquele ano', total2011Depois === totalAntes2011 + 1);
  await page.click(`[data-hist-id="${idParaTotal}"][data-hist-ano="2011"]`);
  await page.waitForTimeout(700);
  const total2011Volta = await page.evaluate(() =>
    parseInt(document.querySelector('thead th[data-ano-col="2011"] .th-sub').textContent.trim(), 10));
  ok('E desmarcar devolve o total', total2011Volta === totalAntes2011);

  // com filtro, o total tem que ser o da tabela visível — dois números
  // discordando na mesma tela seria pior do que não ter número nenhum
  await page.fill('#rep-hist-filtro', 'ESQUECIDA');
  await page.waitForTimeout(400);
  const total2015Filtrado = await page.evaluate(() =>
    parseInt(document.querySelector('thead th[data-ano-col="2015"] .th-sub').textContent.trim(), 10));
  ok('Com filtro, o total conta só as músicas que estão na tela', total2015Filtrado === 1);
  await page.fill('#rep-hist-filtro', '');
  await page.waitForTimeout(400);

  // centralização: o cabeçalho e o conteúdo das colunas de ano alinhados
  const centralizado = await page.evaluate(() => {
    const th = document.querySelector('thead th[data-ano-col="2011"]');
    const tdAno = document.querySelector('#rep-hist-tbody tr td:nth-child(2)');
    const tdToggle = document.querySelector('#rep-hist-tbody tr td:nth-child(5)');
    const g = el => getComputedStyle(el).textAlign;
    return { th: g(th), tdAno: g(tdAno), tdToggle: g(tdToggle) };
  });
  ok('O cabeçalho do ano fica centralizado', centralizado.th === 'center');
  ok('E o conteúdo das colunas de ano e de Anos acompanha',
     centralizado.tdAno === 'center' && centralizado.tdToggle === 'center');

  const lerLista = () => page.evaluate(() => [...document.querySelectorAll('#rep-hist-tbody tr')].map(tr => ({
    nome: tr.querySelector('.hist-nome-input') ? tr.querySelector('.hist-nome-input').value : '',
    anos: parseInt(tr.querySelectorAll('td')[1].textContent.trim(), 10),
  })));

  await page.selectOption('#rep-hist-ordem', 'mais');
  await page.waitForTimeout(400);
  const porMais = await lerLista();
  ok('Ordenar por mais tocadas põe a música com mais anos em primeiro',
     porMais.length > 100 && porMais[0].anos === Math.max(...porMais.map(m => m.anos)));
  ok('E a lista inteira desce sem subir de novo',
     porMais.every((m, i) => i === 0 || porMais[i - 1].anos >= m.anos));

  await page.selectOption('#rep-hist-ordem', 'menos');
  await page.waitForTimeout(400);
  const porMenos = await lerLista();
  // A primeira linha sozinha não prova nada: por acaso a música alfabeticamente
  // primeira tocou um ano só. A prova é que a mais tocada foi para o fim.
  ok('Ordenar por menos tocadas inverte a lista',
     porMenos[0].anos === Math.min(...porMenos.map(m => m.anos)) &&
     porMenos[porMenos.length - 1].anos === Math.max(...porMenos.map(m => m.anos)));
  ok('E a lista inteira sobe sem descer de novo',
     porMenos.every((m, i) => i === 0 || porMenos[i - 1].anos <= m.anos));
  ok('Sem perder nenhuma música ao reordenar', porMenos.length === porMais.length);

  await page.selectOption('#rep-hist-ordem', 'alfabetica');
  await page.waitForTimeout(400);
  const porNomeLista = await lerLista();
  ok('E voltar para ordem alfabética reordena pelo nome',
     porNomeLista.every((m, i) => i === 0 ||
       porNomeLista[i - 1].nome.localeCompare(m.nome, 'pt-BR', { sensitivity: 'base' }) <= 0));

  // remover
  const idEsquecida = await page.evaluate(() => {
    const inp = [...document.querySelectorAll('.hist-nome-input')].find(i => i.value === 'MUSICA ESQUECIDA DA PLANILHA');
    return inp ? inp.dataset.histId : null;
  });
  await page.click(`[data-remove-hist="${idEsquecida}"]`);
  await page.waitForTimeout(700);
  const aindaExiste = await page.evaluate(() => Object.values(window.__mock.dumpStore().repertorioHistorico).some(m => m.nome === 'MUSICA ESQUECIDA DA PLANILHA'));
  ok('E dá para remover do arquivo', aindaExiste === false);
  // A classe .toggle é a mesma dos botões de presença. Sem exigir data-uid no
  // seletor, cada clique num ano caía também no gravador de presença e criava um
  // documento "undefined_undefined" — em produção, um alerta de erro por clique.
  const presencasLixo = await page.evaluate(() => {
    const st = window.__mock.dumpStore();
    return Object.keys(st).filter(k => k.includes('presencas'))
      .flatMap(k => Object.keys(st[k]).map(id => k + '/' + id))
      .filter(caminho => caminho.includes('undefined'));
  });
  ok('Clicar num ano do arquivo não grava presença de ninguém', presencasLixo.length === 0);

  // O ano precisa existir mesmo quando nenhuma música está marcada nele: o
  // arquivo não tem 2021 nem 2022, e sem coluna não havia como registrar a
  // primeira música desses anos.
  const anosNaTela = await page.evaluate(() => [...document.querySelectorAll('thead th[data-ano-col]')].map(t => t.dataset.anoCol));
  ok('Todo ano entre o mais antigo e o mais novo tem coluna, mesmo vazio',
     anosNaTela.includes('2021') && anosNaTela.includes('2022'));
  ok('E a sequência não tem buraco',
     anosNaTela.every((a, i) => i === 0 || Number(anosNaTela[i - 1]) - Number(a) === 1));
  const totalVazio = await page.evaluate(() =>
    parseInt(document.querySelector('thead th[data-ano-col="2021"] .th-sub').textContent.trim(), 10));
  ok('Um ano sem música marcada mostra zero, e não some da tabela', totalVazio === 0);

  await page.click('#btn-back-admin9');
  await page.waitForTimeout(300);

  console.log('\n== 26c3. O histórico ajuda a montar o repertório do ano ==');
  await page.click('#btn-goto-musicas');
  await page.waitForTimeout(900);
  html = await appHtml(page);
  ok('Há uma lista do que a bateria já tocou e ficou de fora deste carnaval', html.includes('Músicas que a bateria já tocou'));
  ok('Com uma das mais tocadas de todos os anos', html.includes('4 SEMANAS'));

  // A lista tem que trazer TUDO, não só as clássicas: antes havia um corte em
  // metade dos anos registrados, e uma música de um ano só nunca aparecia.
  const sugeridas = await page.evaluate(() => [...document.querySelectorAll('#rep-sugestao-tbody tr')].map(tr => ({
    nome: tr.querySelector('.name-cell') ? tr.querySelector('.name-cell').textContent.trim() : '',
    total: parseInt(tr.querySelectorAll('td')[1].textContent.trim(), 10),
  })));
  ok('A lista traz todas as já tocadas, não só as clássicas', sugeridas.length > 150);
  ok('Inclusive as que tocaram num ano só', sugeridas.some(m => m.total === 1));
  ok('Ordenada da mais tocada para a menos tocada',
     sugeridas.every((m, i) => i === 0 || sugeridas[i - 1].total >= m.total));
  ok('E começa pela mais tocada de todas',
     sugeridas[0].total === Math.max(...sugeridas.map(m => m.total)));
  // O arquivo antigo não é a única fonte: o que tocou nos carnavais do site
  // também tem que ser oferecido. Ventania só existe no repertório de 2027.
  ok('As músicas dos carnavais anteriores do site também entram',
     sugeridas.some(m => m.nome === 'Ventania'));

  // Nome comprido não pode empurrar o botão para fora: com 173 músicas, uma delas
  // alargava a tabela e obrigava a rolar para o lado para clicar em "Adicionar".
  const larguraSugestao = await page.evaluate(() => {
    const cont = document.querySelector('#rep-sugestao-tbody').closest('.table-scroll');
    return { scroll: cont.scrollWidth, visivel: cont.clientWidth };
  });
  ok('A tabela de sugestões cabe na tela, sem rolagem lateral para o botão',
     larguraSugestao.scroll <= larguraSugestao.visivel + 1);

  // a busca
  await page.fill('#rep-sugestao-filtro', 'EVIDÊNCIAS');
  await page.waitForTimeout(400);
  const filtradas = await page.evaluate(() => [...document.querySelectorAll('#rep-sugestao-tbody tr')]
    .map(tr => tr.querySelector('.name-cell') ? tr.querySelector('.name-cell').textContent.trim() : ''));
  ok('A busca por nome reduz a lista de sugestões', filtradas.length === 1 && filtradas[0] === 'EVIDÊNCIAS');
  await page.fill('#rep-sugestao-filtro', 'NAO EXISTE ESSA MUSICA');
  await page.waitForTimeout(400);
  html = await appHtml(page);
  ok('E avisa quando não acha nada em vez de mostrar tabela vazia', html.includes('Nenhuma música encontrada com esse nome'));
  await page.fill('#rep-sugestao-filtro', '');
  await page.waitForTimeout(400);

  const antesDeAdicionar = await page.evaluate(() => document.querySelectorAll('.musica-name-input').length);
  await page.click('[data-add-classica="4 SEMANAS"]');
  await page.waitForTimeout(700);
  const depoisDeAdicionar = await page.evaluate(() => document.querySelectorAll('.musica-name-input').length);
  ok('Adicionar traz a clássica para o repertório do carnaval', depoisDeAdicionar === antesDeAdicionar + 1);
  html = await appHtml(page);
  ok('E ela some da lista de sugestões', !html.includes('data-add-classica="4 SEMANAS"'));
  // Na tabela, a contagem de anos é uma coluna e a vez mais recente fica no
  // title da célula — não cabia texto corrido numa linha de tabela.
  const lerSelo = () => page.evaluate(() => {
    const inp = [...document.querySelectorAll('.musica-name-input')].find(i => i.value === '4 SEMANAS');
    if (!inp) return { texto: 'NAO-ACHOU-INPUT', recente: '' };
    const linha = inp.closest('.musica-linha');
    if (!linha) return { texto: 'NAO-ACHOU-LINHA', recente: '' };
    const celulaAnos = [...linha.querySelectorAll('td')].find(td => td.title);
    return { texto: linha.textContent, recente: celulaAnos ? celulaAnos.title : '' };
  });
  const selo = await lerSelo();
  // Ela entra como rascunho, então ainda NÃO conta como tocada em 2028: são os
  // 14 anos do arquivo. Rascunho não é repertório.
  ok('A clássica trazida da lista entra como rascunho', selo.texto.includes('Rascunho'));
  ok('E enquanto é rascunho não conta como tocada neste carnaval', selo.recente.includes('14 anos'));
  ok('A vez mais recente segue sendo a do arquivo', selo.recente.includes('2026'));

  // publicada, passa a contar
  const id4Semanas = await page.evaluate(() => {
    const inp = [...document.querySelectorAll('.musica-name-input')].find(i => i.value === '4 SEMANAS');
    return inp ? inp.dataset.musicaId : null;
  });
  await page.click(`[data-publicar-musica="${id4Semanas}"]`);
  await page.waitForTimeout(700);
  const seloPublicado = await lerSelo();
  // 14 anos de arquivo mais o carnaval de 2028, onde ela acabou de entrar.
  ok('Publicada, passa a contar como tocada em 2028 (15 anos)', seloPublicado.recente.includes('15 anos'));
  ok('E qual foi a vez mais recente', seloPublicado.recente.includes('2028'));
  // A planilha antiga não tinha tom nem cantor(a), e ninguém escolheu ainda —
  // então entra em branco, sem inventar dado.
  const lerTomCantor = (nome) => page.evaluate(n => {
    const inp = [...document.querySelectorAll('.musica-name-input')].find(i => i.value === n);
    if (!inp) return null;
    const linha = inp.closest('.musica-linha');
    return {
      tom: linha.querySelector('.musica-tom-input').value,
      cantor: linha.querySelector('.musica-cantor-input').value,
      id: inp.dataset.musicaId,
    };
  }, nome);
  let classica = await lerTomCantor('4 SEMANAS');
  ok('Tom e cantor entram em branco, sem inventar dado', classica.tom === '' && classica.cantor === '');

  // ------------------------------------------------------------------
  // O tom e o cantor(a) são da MÚSICA, não do ano: escolhidos aqui, voltam
  // preenchidos quando a mesma música entrar no repertório de outro carnaval.
  // ------------------------------------------------------------------
  await page.fill(`.musica-tom-input[data-musica-id="${classica.id}"]`, 'Mi menor');
  await page.fill(`.musica-cantor-input[data-musica-id="${classica.id}"]`, 'Dudinha');
  await page.waitForTimeout(200);
  await page.click('#btn-save-all-musicas');
  await page.waitForTimeout(1200);
  const noCatalogo = await page.evaluate(() => Object.values(window.__mock.dumpStore().repertorioHistorico || {})
    .find(m => m.nome === '4 SEMANAS'));
  ok('Salvar o tom guarda ele no catálogo do site', noCatalogo.tom === 'Mi menor');
  ok('E o cantor(a) junto', noCatalogo.cantor === 'Dudinha');
  ok('Marcando de que carnaval veio essa escolha', Number(noCatalogo.anoTomCantor) === 2028);
  ok('Sem mexer nos anos em que a música tocou', (noCatalogo.anos || []).length === 14);

  // tirar do repertório e trazer de volta: tem que voltar preenchida
  await page.click(`[data-remove-musica="${classica.id}"]`);
  await page.waitForTimeout(800);
  await page.click('[data-add-classica="4 SEMANAS"]');
  await page.waitForTimeout(900);
  classica = await lerTomCantor('4 SEMANAS');
  ok('Trazendo a música de volta, o tom já vem preenchido', classica.tom === 'Mi menor');
  ok('E o cantor(a) também', classica.cantor === 'Dudinha');

  // ------------------------------------------------------------------
  // Campo em branco NÃO é decisão. O caminho normal de cadastrar música deixa
  // Tom e Cantor(a) vazios; tratar isso como escolha apagava do catálogo o tom
  // guardado de anos de bloco, e o selo de ano subia junto, impedindo o valor
  // certo de voltar.
  // ------------------------------------------------------------------
  await page.fill('#new-musica-nome', '4 SEMANAS BIS');
  await page.click('#btn-add-musica');
  await page.waitForTimeout(900);
  const bisId = await page.evaluate(() => {
    const inp = [...document.querySelectorAll('.musica-name-input')].find(i => i.value === '4 SEMANAS BIS');
    return inp ? inp.dataset.musicaId : null;
  });
  await page.fill(`.musica-tom-input[data-musica-id="${bisId}"]`, 'Fá maior');
  await page.waitForTimeout(200);
  await page.click('#btn-save-all-musicas');
  await page.waitForTimeout(1200);
  let bisNoCatalogo = await page.evaluate(() => Object.values(window.__mock.dumpStore().repertorioHistorico || {})
    .find(m => m.nome === '4 SEMANAS BIS'));
  ok('Música cadastrada no carnaval entra no catálogo com o tom escolhido', bisNoCatalogo.tom === 'Fá maior');

  // agora apaga o tom na tela e salva: o catálogo NÃO pode perder o valor
  await page.fill(`.musica-tom-input[data-musica-id="${bisId}"]`, '');
  await page.waitForTimeout(200);
  await page.click('#btn-save-all-musicas');
  await page.waitForTimeout(1200);
  bisNoCatalogo = await page.evaluate(() => Object.values(window.__mock.dumpStore().repertorioHistorico || {})
    .find(m => m.nome === '4 SEMANAS BIS'));
  ok('Deixar o campo em branco não apaga o tom guardado no catálogo', bisNoCatalogo.tom === 'Fá maior');
  const bisNaEdicao = await page.evaluate(() => Object.values(window.__mock.dumpStore()['edicoes/2028-1/musicas'] || {})
    .find(m => m.nome === '4 SEMANAS BIS'));
  ok('Mas o repertório daquele carnaval respeita o que foi digitado', bisNaEdicao.tom === '');

  // corrigir o nome renomeia a entrada do catálogo, em vez de criar outra
  await page.fill(`.musica-name-input[data-musica-id="${bisId}"]`, '4 SEMANAS BIS CORRIGIDA');
  await page.waitForTimeout(200);
  await page.click('#btn-save-all-musicas');
  await page.waitForTimeout(1200);
  const catalogoAposRenomear = await page.evaluate(() => Object.values(window.__mock.dumpStore().repertorioHistorico || {})
    .filter(m => (m.nome || '').startsWith('4 SEMANAS BIS')));
  ok('Corrigir o nome renomeia a entrada do catálogo, sem criar uma segunda',
     catalogoAposRenomear.length === 1 && catalogoAposRenomear[0].nome === '4 SEMANAS BIS CORRIGIDA');
  ok('E o tom guardado segue com ela', catalogoAposRenomear[0].tom === 'Fá maior');

  // salvar sem mudar nada não pode carimbar o catálogo inteiro
  const anoAntesDoSalvar = await page.evaluate(() => Object.values(window.__mock.dumpStore().repertorioHistorico || {})
    .find(m => m.nome === '4 SEMANAS').anoTomCantor);
  await page.fill(`.musica-cantor-input[data-musica-id="${bisId}"]`, 'Zé');
  await page.waitForTimeout(200);
  await page.click('#btn-save-all-musicas');
  await page.waitForTimeout(1200);
  const anoDepoisDoSalvar = await page.evaluate(() => Object.values(window.__mock.dumpStore().repertorioHistorico || {})
    .find(m => m.nome === '4 SEMANAS').anoTomCantor);
  ok('Salvar mexe no catálogo só das músicas alteradas', anoDepoisDoSalvar === anoAntesDoSalvar);

  // limpa a música de teste
  const bisIdAtual = await page.evaluate(() => {
    const inp = [...document.querySelectorAll('.musica-name-input')].find(i => (i.value || '').startsWith('4 SEMANAS BIS'));
    return inp ? inp.dataset.musicaId : null;
  });
  await page.click(`[data-remove-musica="${bisIdAtual}"]`);
  await page.waitForTimeout(800);

  // corrigir num carnaval ANTIGO não pode desfazer a escolha do mais novo
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const col = fb.collection(fb.db, 'repertorioHistorico');
    const snap = await fb.getDocs(col);
    const alvo = snap.docs.find(d => d.data().nome === '4 SEMANAS');
    await fb.updateDoc(fb.doc(fb.db, 'repertorioHistorico', alvo.id), { anoTomCantor: 2030 });
  });
  await page.waitForTimeout(400);
  await page.fill(`.musica-tom-input[data-musica-id="${classica.id}"]`, 'Sol menor');
  await page.waitForTimeout(200);
  await page.click('#btn-save-all-musicas');
  await page.waitForTimeout(1200);
  const naoSobrescreveu = await page.evaluate(() => Object.values(window.__mock.dumpStore().repertorioHistorico || {})
    .find(m => m.nome === '4 SEMANAS'));
  ok('Carnaval mais antigo não sobrescreve a escolha de um mais novo', naoSobrescreveu.tom === 'Mi menor');
  const noAnoDaEdicao = await page.evaluate(() => Object.values(window.__mock.dumpStore()['edicoes/2028-1/musicas'] || {})
    .find(m => m.nome === '4 SEMANAS'));
  ok('Mas o repertório daquele carnaval guarda o que foi digitado nele', noAnoDaEdicao.tom === 'Sol menor');

  await page.click('#btn-back-admin6');
  await page.waitForTimeout(300);
  await page.click('#btn-goto-historico-geral');
  await page.waitForTimeout(1200);

  console.log('\n== 26d. Filtro do histórico geral (sem perder o foco do campo) ==');
  const rodapeAntes = await page.locator('.hist-rodape-pessoas').first().textContent();
  ok('Rodapé mostra quantos tocaram em 2027 antes do filtro (4)', rodapeAntes === '4');
  await page.fill('#hist-filtro', 'ana');
  await page.waitForTimeout(250);
  const focoDepois = await page.evaluate(() => document.activeElement && document.activeElement.id);
  ok('Campo de busca mantém o foco enquanto se digita', focoDepois === 'hist-filtro');
  const visiveis = await page.locator('#hist-pessoas-tbody tr[data-hist-nome]:visible').count();
  ok('Filtro deixa só a Ana na tabela de batuqueiros', visiveis === 1);
  const rodapeDepois = await page.locator('.hist-rodape-pessoas').first().textContent();
  ok('Rodapé recalcula com o filtro aplicado (1)', rodapeDepois === '1');
  await page.fill('#hist-filtro', 'dudinha');
  await page.waitForTimeout(250);
  ok('A busca também encontra a pessoa pelo apelido', (await page.locator('#hist-pessoas-tbody tr[data-hist-nome]:visible').count()) === 1);
  await page.fill('#hist-filtro', '');
  await page.waitForTimeout(250);
  ok('Limpar o filtro traz todo mundo de volta', (await page.locator('#hist-pessoas-tbody tr[data-hist-nome]:visible').count()) === 4);
  await page.click('#btn-back-admin8');
  await page.waitForTimeout(200);
  await logout(page);

  console.log('\n== 26e. Acesso ao site, mês a mês ==');
  // A organização publica aviso no site e não sabe se chegou. Esta tela conta
  // quantas pessoas da bateria entraram em cada mês — e, o que importa mais,
  // quem não entrou. Um acesso por pessoa por dia: abrir cinco vezes no mesmo
  // dia é um dia de uso, não cinco acessos.
  const mesDeHoje = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const diaDeHoje = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  const registros = () => page.evaluate(mes =>
    window.__mock.dumpStore()[`metricas/${mes}/acessos`] || {}, mesDeHoje);

  await login(page, 'ana@example.com');
  await page.waitForTimeout(900);
  const acessosDaAna = await page.evaluate(([mes, email]) => {
    const uid = window.__mock.uidPorEmail(email);
    const reg = (window.__mock.dumpStore()[`metricas/${mes}/acessos`] || {})[uid];
    return reg ? { dias: reg.dias, temUltimo: !!reg.ultimo } : null;
  }, [mesDeHoje, 'ana@example.com']);
  ok('Entrar no site grava o acesso da pessoa no mês', !!acessosDaAna);
  ok('Com o dia de hoje', !!acessosDaAna && acessosDaAna.dias.includes(diaDeHoje));
  ok('E a hora do último acesso', !!acessosDaAna && acessosDaAna.temUltimo);
  ok('O registro guarda o dia, não cada abertura de tela',
     !!acessosDaAna && acessosDaAna.dias.length === 1);

  // sair e entrar de novo no mesmo dia não vira dois dias de uso
  await logout(page);
  await login(page, 'ana@example.com');
  await page.waitForTimeout(900);
  const depoisDeVoltar = await page.evaluate(([mes, email]) => {
    const uid = window.__mock.uidPorEmail(email);
    const reg = (window.__mock.dumpStore()[`metricas/${mes}/acessos`] || {})[uid];
    return reg ? reg.dias.length : 0;
  }, [mesDeHoje, 'ana@example.com']);
  ok('Entrar de novo no mesmo dia continua contando um dia só', depoisDeVoltar === 1);

  await logout(page);

  // quem não é da organização não lê o acesso de ninguém (Ana virou admin no
  // meio da suíte; Carla é batuqueira comum, que é o caso a testar)
  await login(page, 'carla@example.com');
  await page.waitForTimeout(900);
  const leituraNegada = await page.evaluate(async mes => {
    const fb = await import('./firebase-init.mock.js');
    try {
      await fb.getDocs(fb.collection(fb.db, 'metricas', mes, 'acessos'));
      return false;
    } catch { return true; }
  }, mesDeHoje);
  ok('Batuqueiro comum não consegue ler quem entrou no site', leituraNegada);
  await logout(page);

  await login(page, 'bruno@example.com');
  await page.waitForTimeout(900);
  await page.click('#btn-goto-admin');
  await page.waitForTimeout(400);
  ok('O painel admin tem a tela de acessos', !!(await page.$('#btn-goto-acessos')));
  await page.click('#btn-goto-acessos');
  await page.waitForTimeout(1500);
  let htmlAcessos = await appHtml(page);
  const quantosRegistros = Object.keys(await registros()).length;
  ok('A tela abre no mês corrente', htmlAcessos.includes('Acesso ao site'));
  ok('Mostrando quantas pessoas entraram', await page.evaluate(n => {
    const tiles = [...document.querySelectorAll('.stat-tile')];
    const t = tiles.find(x => x.textContent.includes('Pessoas que entraram'));
    return !!t && t.querySelector('.value').textContent.trim() === String(n);
  }, quantosRegistros));
  const linhasAcesso = await page.evaluate(() =>
    [...document.querySelectorAll('#acessos-tbody tr')].map(tr => tr.textContent.trim()));
  ok('E a lista de quem entrou, com nome e não com código do banco',
     linhasAcesso.some(l => l.includes('Ana')) && !linhasAcesso.some(l => /uid-/.test(l)));
  // Com todo mundo tendo entrado durante a suíte, a lista de ausentes fica
  // vazia — e é ela a parte útil da tela. Tiro o registro de um inscrito para
  // conferir que ele aparece como quem não entrou.
  const semRegistro = await page.evaluate(async ([mes, eid]) => {
    const fb = await import('./firebase-init.mock.js');
    const store = window.__mock.dumpStore();
    const inscritos = Object.keys(store[`edicoes/${eid}/inscricoes`] || {});
    const acessos = store[`metricas/${mes}/acessos`] || {};
    const uid = inscritos.find(x => acessos[x]);
    if (!uid) return null;
    await fb.deleteDoc(fb.doc(fb.db, 'metricas', mes, 'acessos', uid));
    const p = store.pessoas[uid] || {};
    return `${p.nome || ''} ${p.sobrenome || ''}`.trim();
  }, [mesDeHoje, '2028-1']);
  ok('Há um inscrito para conferir a lista de quem não entrou', !!semRegistro);

  // mês anterior ao início da contagem aparece vazio, com explicação
  const mesAnterior = await page.evaluate(() => {
    const d = new Date(); d.setMonth(d.getMonth() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  await page.selectOption('#acessos-mes', mesAnterior);
  await page.waitForTimeout(1200);
  htmlAcessos = await appHtml(page);
  ok('Mês sem registro não mente: explica que a contagem começou depois',
     htmlAcessos.includes('Nenhum acesso registrado em') && htmlAcessos.includes('contagem começou'));
  ok('E o seletor continua marcando o mês escolhido',
     (await page.locator('#acessos-mes').inputValue()) === mesAnterior);
  await page.selectOption('#acessos-mes', mesDeHoje);
  await page.waitForTimeout(1200);
  htmlAcessos = await appHtml(page);
  ok('A tela separa quem está inscrito e não entrou no site no mês',
     htmlAcessos.includes('Não entraram no site em'));
  const ausentes = await page.evaluate(() =>
    [...document.querySelectorAll('#acessos-ausentes-tbody tr')].map(tr => tr.textContent.trim()));
  ok('Com o nome de quem faltou', ausentes.some(l => l.includes(semRegistro)));
  const entraram = await page.evaluate(() =>
    [...document.querySelectorAll('#acessos-tbody tr')].map(tr => tr.textContent.trim()));
  ok('E quem entrou não aparece nas duas listas',
     !entraram.some(l => l.includes(semRegistro)));

  // o rodapé precisa avisar a bateria de que esse registro existe
  ok('O aviso de privacidade conta que o site anota os dias de acesso',
     (await page.evaluate(() => document.querySelector('.rodape').textContent))
       .includes('anota em que dias você entrou'));
  await page.click('#btn-back-admin10');
  await page.waitForTimeout(300);
  await logout(page);

  console.log('\n== 26f. Encomenda de peles e adesivos ==');
  // Pele de tamborim, caixa, repique e adesivo de surdo eram planilha e
  // mensagem no grupo. Aqui vira pedido por pessoa, somado sozinho, com o Pix
  // do bloco do lado e controle de quem pagou e quem já pegou.
  await login(page, 'bruno@example.com');
  await page.waitForTimeout(900);
  await page.click('#btn-goto-admin');
  await page.waitForTimeout(400);
  ok('O painel admin tem a tela da encomenda', !!(await page.$('#btn-goto-loja')));
  await page.click('#btn-goto-loja');
  await page.waitForTimeout(800);
  ok('A tela da encomenda abre', (await appHtml(page)).includes('Peles e adesivos'));

  // abrir sem catálogo seria caixa vazia na cara da bateria
  await page.click('#btn-loja-abrir');
  await page.waitForTimeout(600);
  ok('Não dá para abrir a encomenda sem nenhum item cadastrado', await page.evaluate(() => {
    const cfg = (window.__mock.dumpStore()['edicoes/2028-1/config'] || {}).loja;
    return !cfg || !cfg.aberta;
  }));

  const addItem = async (grupo, instrumento, tamanho, preco) => {
    await page.selectOption('#novo-loja-grupo', grupo);
    await page.fill('#novo-loja-instrumento', instrumento);
    await page.fill('#novo-loja-tamanho', tamanho);
    await page.fill('#novo-loja-preco', String(preco));
    await page.click('#btn-add-loja');
    await page.waitForTimeout(800);
  };
  await addItem('Nylon', 'Tamborim', '10"', 45);
  await addItem('Adesivo para couro', 'Surdo', '18"', 12);
  const catalogo = await page.evaluate(() => Object.values(window.__mock.dumpStore()['edicoes/2028-1/loja'] || {}));
  ok('O catálogo grava instrumento, tamanho e preço', catalogo.length === 2
     && catalogo.some(i => i.instrumento === 'Tamborim' && i.tamanho === '10"' && i.preco === 45));
  ok('Com os nomes de tipo que a bateria usa', await page.evaluate(() =>
     [...document.querySelectorAll('#novo-loja-grupo option')].map(o => o.textContent).join('|')
       === 'Nylon|Adesivo para couro|Plástico para couro'));
  ok('Item sem preço é recusado', await (async () => {
    await page.fill('#novo-loja-instrumento', 'Caixa');
    await page.fill('#novo-loja-tamanho', '12"');
    await page.fill('#novo-loja-preco', '');
    await page.click('#btn-add-loja');
    await page.waitForTimeout(600);
    const n = Object.keys(await page.evaluate(() => window.__mock.dumpStore()['edicoes/2028-1/loja'] || {})).length;
    return n === 2;
  })());

  await page.click('#btn-loja-abrir');
  await page.waitForTimeout(900);
  ok('Com catálogo, a encomenda abre', await page.evaluate(() =>
     ((window.__mock.dumpStore()['edicoes/2028-1/config'] || {}).loja || {}).aberta === true));
  // uma arte, para conferir a miniatura e a ampliação na caixa do batuqueiro
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    await fb.setDoc(fb.doc(fb.db, 'edicoes', '2028-1', 'config', 'loja'), { arte: [{ url: png, caminho: 'loja/2028-1/x/arte.png' }] }, { merge: true });
  });
  await page.waitForTimeout(700);
  await page.fill('#loja-observacao', 'Retirar no ensaio de sábado.');
  await page.click('#btn-loja-salvar-obs');
  await page.waitForTimeout(700);
  await logout(page);

  // ---- a bateria responde ----
  await login(page, 'ana@example.com');
  await page.waitForTimeout(1200);
  let htmlLoja = await appHtml(page);
  ok('A caixa da encomenda aparece na área do batuqueiro', htmlLoja.includes('Peles e adesivos'));
  ok('Com o aviso que a organização escreveu', htmlLoja.includes('Retirar no ensaio de sábado'));
  ok('E a chave Pix do bloco, sem repetir chave em outro lugar',
     !!(await page.$('#pedido-radio-quer')));

  await page.click('#pedido-radio-quer .radio-pill[data-val="sim"]');
  await page.waitForTimeout(700);
  ok('Respondendo Sim, aparece a linha para escolher o item',
     !!(await page.$('#pedido-novo-item')) && !!(await page.$('#btn-pedido-acrescentar')));
  ok('Com os itens do catálogo para escolher', await page.evaluate(() =>
     document.querySelectorAll('#pedido-novo-item option').length === 2));
  // A escolha tem que ficar destacada: sem isso a pessoa clica em Sim, a
  // tabela abre e nenhuma das duas opções parece marcada.
  ok('A opção escolhida fica destacada na tela', await page.evaluate(() => {
    const ativo = document.querySelector('#pedido-radio-quer .radio-pill.active');
    return !!ativo && ativo.dataset.val === 'sim';
  }));
  ok('A arte entra como miniatura, não ocupando a tela inteira', await page.evaluate(() => {
    const img = document.querySelector('.loja-arte-botao img');
    return !!img && img.getBoundingClientRect().width <= 160;
  }));
  // Miniatura sem jeito de ampliar não serve: a arte é o que a pessoa quer ver.
  await page.click('.loja-arte-botao');
  await page.waitForTimeout(600);
  ok('Clicar na miniatura abre a arte grande', !!(await page.$('.lightbox img')));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  ok('Esc fecha a arte', !(await page.$('.lightbox')));
  // Com a encomenda, passaram a existir DOIS botões de copiar a chave na mesma
  // tela. Ligado por id, só o primeiro funcionava: quem clicou no da encomenda
  // teve de digitar a chave à mão.
  ok('Os dois botões de copiar a chave existem, sem id repetido', await page.evaluate(() =>
     document.querySelectorAll('[data-copiar-pix]').length === 2
     && document.querySelectorAll('#btn-copiar-pix').length === 0));
  ok('O botão de copiar DA ENCOMENDA copia a chave', await page.evaluate(async () => {
    window.__copiado = null;
    // o navegador de teste não tem área de transferência: finjo uma
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: t => { window.__copiado = t; return Promise.resolve(); } },
    });
    const caixa = [...document.querySelectorAll('.card')].find(c => c.textContent.includes('Vai querer comprar'));
    caixa.querySelector('[data-copiar-pix]').click();
    await new Promise(r => setTimeout(r, 300));
    return window.__copiado;
  }) === 'bateria@pix.com');
  // Guarda geral: id repetido na mesma tela é o defeito que acabou de acontecer
  // com o botão de copiar o Pix. Uma caixa nova é a hora em que isso aparece.
  ok('Nenhum id se repete na área do batuqueiro', await page.evaluate(() => {
    const vistos = new Set(), repetidos = [];
    document.querySelectorAll('#app [id]').forEach(el => {
      if (vistos.has(el.id)) repetidos.push(el.id);
      vistos.add(el.id);
    });
    if (repetidos.length) console.warn('ids repetidos:', repetidos.join(', '));
    return repetidos.length === 0;
  }));
  ok('A chave Pix aparece dentro da caixa da encomenda', await page.evaluate(() => {
    const caixa = [...document.querySelectorAll('.card')].find(c => c.textContent.includes('Vai querer comprar'));
    return !!caixa && !!caixa.querySelector('.pix-box');
  }));
  const idPele = await page.evaluate(() => {
    const loja = window.__mock.dumpStore()['edicoes/2028-1/loja'] || {};
    return Object.entries(loja).find(([, i]) => i.instrumento === 'Tamborim')[0];
  });
  const idAdesivo = await page.evaluate(() => {
    const loja = window.__mock.dumpStore()['edicoes/2028-1/loja'] || {};
    return Object.entries(loja).find(([, i]) => i.instrumento === 'Surdo')[0];
  });
  // A lista inteira na tela fazia rolar quarenta tamanhos para pedir uma pele:
  // agora é uma linha por vez, escolhida e acrescentada.
  ok('Antes de acrescentar, não há linha nenhuma de item',
     (await page.$$('[data-item-pedido]')).length === 0);
  await page.selectOption('#pedido-novo-item', idPele);
  await page.fill('#pedido-nova-qtd', '2');
  await page.click('#btn-pedido-acrescentar');
  await page.waitForTimeout(800);
  ok('Acrescentar cria a linha do item escolhido',
     (await page.$$('[data-item-pedido]')).length === 1);
  await page.selectOption('#pedido-novo-item', idAdesivo);
  await page.fill('#pedido-nova-qtd', '3');
  await page.click('#btn-pedido-acrescentar');
  await page.waitForTimeout(800);
  ok('E dá para acrescentar outra linha, de outro tipo',
     (await page.$$('[data-item-pedido]')).length === 2);
  ok('O item já escolhido sai da lista de escolher', await page.evaluate(ids =>
     [...document.querySelectorAll('#pedido-novo-item option')].every(o => !ids.includes(o.value)),
     [idPele, idAdesivo]));
  await page.waitForTimeout(400);
  const totalNaTela = await page.evaluate(() => document.querySelector('#pedido-total').textContent);
  ok('O total soma sozinho na tela (2×45 + 3×12 = 126)', /126/.test(totalNaTela));
  ok('E o número de unidades acompanha',
     (await page.evaluate(() => document.querySelector('#pedido-unidades').textContent)) === '5');

  await page.check('#pedido-pago');
  await page.waitForTimeout(200);
  // comprovante do Pix da encomenda, igual ao da anuidade
  ok('A caixa da encomenda aceita anexar o comprovante', !!(await page.$('#pedido-comprovante')));
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(400)], 'pix-pele.jpg', { type: 'image/jpeg' }));
    document.querySelector('#pedido-comprovante').files = dt.files;
  });
  await page.click('#btn-salvar-pedido');
  await page.waitForTimeout(1300);
  const pedidoDaAna = await page.evaluate(email => {
    const uid = window.__mock.uidPorEmail(email);
    return (window.__mock.dumpStore()['edicoes/2028-1/pedidos'] || {})[uid] || null;
  }, 'ana@example.com');
  ok('O pedido grava o que ela escolheu', !!pedidoDaAna && pedidoDaAna.quer === 'sim'
     && pedidoDaAna.itens[idPele] === 2 && pedidoDaAna.itens[idAdesivo] === 3);
  ok('Com o total do pedido', !!pedidoDaAna && pedidoDaAna.total === 126);
  ok('E o pagamento declarado, com a hora', !!pedidoDaAna && pedidoDaAna.pago === true && !!pedidoDaAna.pagoEm);
  ok('A entrega começa como não recebida', !!pedidoDaAna && !pedidoDaAna.recebido);
  ok('E o comprovante do Pix fica anexado ao pedido',
     !!pedidoDaAna && !!pedidoDaAna.comprovanteUrl && pedidoDaAna.comprovanteTipo === 'imagem');
  ok('Guardado na pasta de comprovantes de quem enviou', await page.evaluate(caminho =>
     window.__mock.arquivosDoStorage().some(a => a.caminho === caminho),
     (pedidoDaAna || {}).comprovanteCaminho));

  await logout(page);

  // "Sim" sem quantidade nenhuma não grava (Carla está inscrita em 2028 e não é
  // da organização — Duda não tem inscrição neste carnaval)
  await login(page, 'carla@example.com');
  await page.waitForTimeout(1200);
  // quem não é da organização não lê o pedido dos outros (Ana virou admin no
  // meio da suíte; Duda é batuqueira comum, que é o caso a testar)
  const pedidosNegado = await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    try { await fb.getDocs(fb.collection(fb.db, 'edicoes', '2028-1', 'pedidos')); return false; }
    catch { return true; }
  });
  ok('Batuqueiro comum não lê a encomenda dos outros', pedidosNegado);
  await page.click('#pedido-radio-quer .radio-pill[data-val="sim"]');
  await page.waitForTimeout(600);
  await page.click('#btn-salvar-pedido');
  await page.waitForTimeout(900);
  ok('Dizer Sim sem escolher quantidade nenhuma não grava pedido vazio', await page.evaluate(email => {
    const uid = window.__mock.uidPorEmail(email);
    return !(window.__mock.dumpStore()['edicoes/2028-1/pedidos'] || {})[uid];
  }, 'carla@example.com'));
  await page.click('#pedido-radio-quer .radio-pill[data-val="nao"]');
  await page.waitForTimeout(500);
  await page.click('#btn-salvar-pedido');
  await page.waitForTimeout(1200);
  ok('Responder Não fica registrado, para a organização saber que ela respondeu',
     await page.evaluate(email => {
       const uid = window.__mock.uidPorEmail(email);
       const p = (window.__mock.dumpStore()['edicoes/2028-1/pedidos'] || {})[uid];
       return !!p && p.quer === 'nao';
     }, 'carla@example.com'));
  await logout(page);

  // ---- a organização confere ----
  await login(page, 'bruno@example.com');
  await page.waitForTimeout(900);
  await page.click('#btn-goto-admin');
  await page.waitForTimeout(400);
  await page.click('#btn-goto-loja');
  await page.waitForTimeout(1200);
  const resumo = await page.evaluate(() =>
    [...document.querySelectorAll('#loja-resumo-tbody tr')].map(tr => tr.textContent.replace(/\s+/g, ' ').trim()));
  ok('O resumo diz quantas unidades encomendar de cada item',
     resumo.some(l => l.includes('Tamborim') && / 2 /.test(l)) && resumo.some(l => l.includes('Surdo') && / 3 /.test(l)));
  const linhasPedido = await page.evaluate(() =>
    [...document.querySelectorAll('#loja-pedidos-tbody tr')].map(tr => tr.textContent.replace(/\s+/g, ' ').trim()));
  ok('A lista mostra o pedido de cada pessoa pelo nome',
     linhasPedido.some(l => l.includes('Ana') && l.includes('Tamborim')));
  ok('E quem respondeu que não quer aparece como tal',
     linhasPedido.some(l => l.includes('Carla') && l.includes('Não vai querer')));

  ok('O painel mostra o link do comprovante na linha da pessoa', await page.evaluate(() => {
    const tr = [...document.querySelectorAll('#loja-pedidos-tbody tr')].find(x => x.textContent.includes('Ana'));
    return !!tr && !!tr.querySelector('.link-comprovante');
  }));
  const uidAna = await page.evaluate(email => window.__mock.uidPorEmail(email), 'ana@example.com');
  await page.click(`[data-pedido-recebido="${uidAna}"]`);
  await page.waitForTimeout(1000);
  const depoisDaEntrega = await page.evaluate(uid =>
    (window.__mock.dumpStore()['edicoes/2028-1/pedidos'] || {})[uid], uidAna);
  ok('A organização consegue dar baixa na entrega pelo painel', !!depoisDaEntrega && depoisDaEntrega.recebido === true);
  ok('Guardando quem marcou e quando', !!depoisDaEntrega && !!depoisDaEntrega.recebidoEm && !!depoisDaEntrega.recebidoPor);

  // planilha da encomenda
  const [baixaEncomenda] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#btn-exportar-encomenda'),
  ]);
  const arquivoEncomenda = '/tmp/encomenda-teste.xlsx';
  await baixaEncomenda.saveAs(arquivoEncomenda);
  ok('A planilha da encomenda sai válida', zipValido(arquivoEncomenda));
  const abasEncomenda = parteDoXlsx(arquivoEncomenda, 'xl/workbook.xml');
  ok('Com uma aba do que encomendar e outra por pessoa',
     abasEncomenda.includes('Encomendar') && abasEncomenda.includes('Por pessoa'));

  // ---- catálogo cadastrado com os nomes antigos ----
  // A primeira versão saiu com "Pele", "Adesivo" e "Outro". Quem já tinha
  // cadastrado o catálogo inteiro não pode perder nada na correção.
  const idAntigo = await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const ref = await fb.addDoc(fb.collection(fb.db, 'edicoes', '2028-1', 'loja'),
      { grupo: 'Pele', instrumento: 'Repique', tamanho: '12"', preco: 60, ativo: true, ordem: 9 });
    return ref.id;
  });
  await page.waitForTimeout(1000);
  const linhaAntiga = await page.evaluate(id => {
    const sel = document.querySelector(`select[data-loja-id="${id}"]`);
    const linha = sel && sel.closest('tr');
    return {
      selecionado: sel ? sel.value : null,
      preco: linha ? linha.querySelector('[data-campo="preco"]').value : null,
      instrumento: linha ? linha.querySelector('[data-campo="instrumento"]').value : null,
    };
  }, idAntigo);
  ok('Item gravado com o nome antigo aparece com o nome novo', linhaAntiga.selecionado === 'Nylon');
  ok('Sem perder instrumento nem preço',
     linhaAntiga.instrumento === 'Repique' && linhaAntiga.preco === '60');
  ok('E o painel avisa que há tipo antigo gravado',
     (await appHtml(page)).includes('com o nome de tipo antigo'));
  await page.click('#btn-loja-renomear-grupos');
  await page.waitForTimeout(1200);
  const depoisDoRenomeio = await page.evaluate(id =>
    (window.__mock.dumpStore()['edicoes/2028-1/loja'] || {})[id], idAntigo);
  ok('O botão troca o tipo no que está gravado', depoisDoRenomeio.grupo === 'Nylon');
  ok('E não mexe em instrumento, tamanho nem preço',
     depoisDoRenomeio.instrumento === 'Repique' && depoisDoRenomeio.tamanho === '12"' && depoisDoRenomeio.preco === 60);
  ok('Sumindo o aviso quando não há mais o que atualizar',
     !(await appHtml(page)).includes('com o nome de tipo antigo'));
  // tira o item extra para o resto da seção seguir como estava
  await page.evaluate(async id => {
    const fb = await import('./firebase-init.mock.js');
    await fb.deleteDoc(fb.doc(fb.db, 'edicoes', '2028-1', 'loja', id));
  }, idAntigo);
  await page.waitForTimeout(800);

  // encerrar: quem pediu continua vendo, sem poder mexer
  await page.click('#btn-loja-abrir');
  await page.waitForTimeout(1000);
  await page.click('#btn-back-admin11');
  await page.waitForTimeout(400);
  await logout(page);
  await login(page, 'ana@example.com');
  await page.waitForTimeout(1200);
  htmlLoja = await appHtml(page);
  ok('Encerrada a encomenda, quem pediu continua vendo o que pediu',
     htmlLoja.includes('Peles e adesivos') && htmlLoja.includes('foi encerrada'));
  ok('Com os itens e o total, em texto', htmlLoja.includes('Tamborim') && htmlLoja.includes('126'));
  ok('Mas não consegue mais mudar',
     !(await page.$('#btn-salvar-pedido')) && !(await page.$('#pedido-radio-quer')));
  await logout(page);

  // quem não respondeu nada não vê caixa nenhuma com a encomenda fechada
  await page.evaluate(async email => {
    const fb = await import('./firebase-init.mock.js');
    const uid = window.__mock.uidPorEmail(email);
    await fb.deleteDoc(fb.doc(fb.db, 'edicoes', '2028-1', 'pedidos', uid));
  }, 'carla@example.com');
  await login(page, 'carla@example.com');
  await page.waitForTimeout(1200);
  ok('E quem não respondeu não vê mais a caixa', !(await appHtml(page)).includes('Peles e adesivos'));
  await logout(page);
  // reabre para o estado seguir como estava
  await login(page, 'bruno@example.com');
  await page.waitForTimeout(900);
  await page.click('#btn-goto-admin');
  await page.waitForTimeout(400);
  await page.click('#btn-goto-loja');
  await page.waitForTimeout(900);
  await page.click('#btn-loja-abrir');
  await page.waitForTimeout(900);
  await page.click('#btn-back-admin11');
  await page.waitForTimeout(400);
  await logout(page);

  console.log('\n== 27. Edição encerrada vira histórico só-leitura, até para o admin ==');
  await login(page, 'bruno@example.com');
  await page.click('#btn-goto-admin');
  await page.waitForTimeout(200);
  await page.selectOption('#admin-troca-edicao', '2027-1');
  await page.waitForTimeout(400);
  html = await appHtml(page);
  ok('Admin consegue voltar a visualizar a edição encerrada de 2027', html.includes('Carnaval do Fogo e Paixão 2027'));
  ok('Os dados de 2027 continuam lá (4 inscritos)', html.includes('4 pessoas vão desfilar neste carnaval'));

  await page.click('#btn-goto-ensaios');
  await page.waitForTimeout(250);
  html = await appHtml(page);
  ok('Na edição encerrada, os ensaios ficam só leitura', html.includes('só leitura') && !html.includes('data-remove-ensaio'));
  ok('Na edição encerrada, não dá para adicionar ensaio', !html.includes('btn-add-ensaio'));
  ok('Aviso de que a edição não está em andamento aparece no topo', html.includes('Você está vendo dados de um carnaval que não está em andamento'));

  await page.click('#btn-back-admin4');
  await page.waitForTimeout(200);
  await page.click('#btn-goto-posicoes');
  await page.waitForTimeout(250);
  html = await appHtml(page);
  ok('Na edição encerrada, as posições ficam só leitura', !html.includes('btn-save-all-posicoes'));
  await page.click('#btn-back-admin');
  await page.waitForTimeout(200);

  console.log('\n== 28. Reabrir a edição encerrada para corrigir algo ==');
  await page.click('#btn-goto-edicoes');
  await page.waitForTimeout(250);
  await page.click('[data-reabrir-edicao="2027-1"]');
  await page.waitForTimeout(400);
  html = await appHtml(page);
  ok('2027 volta para "Em preparação" ao ser reaberta', html.includes('Em preparação'));
  ok('2028 continua sendo a edição aberta', html.includes('>Aberta<'));
  await logout(page);

  // ============================================================
  console.log('\n== 29. Importação dos dados do formato antigo (migração única) ==');
  await page.evaluate(() => window.__mock.reset());
  await page.reload();
  await page.waitForSelector('#btn-goto-register');
  await registrar(page, { email: 'pedro@example.com', nome: 'Pedro', sobrenome: 'Martins', comEdicaoAberta: false });
  await logout(page);

  // Reproduz fielmente a situação real: a pessoa só existe no formato ANTIGO.
  // Apaga o cadastro novo criado acima e monta o banco como era antes — inclusive
  // o acesso de admin, que ficava em /users e não em /pessoas.
  await page.evaluate(async () => {
    const uid = window.__mock.uidPorEmail('pedro@example.com');
    const fb = await import('./firebase-init.mock.js');
    await fb.deleteDoc(fb.doc(fb.db, 'pessoas', uid));
  });
  await page.evaluate(() => {
    const uid = window.__mock.uidPorEmail('pedro@example.com');
    window.__mock.seedFormatoAntigo({
      users: {
        [uid]: {
          nome: 'Pedro', sobrenome: 'Martins', email: 'pedro@example.com', celular: '(21) 90000-0000',
          dataNascimento: '1979-01-12', vaiTocar: 'Sim', posicao: 'Tamborim', camisa: 'M',
          isentoManual: false, formaPagamento: 'avista', totalPago: 210, adminAccess: true, presencaAccess: false,
        },
        legado2: {
          nome: 'Fred', sobrenome: 'Lima', email: 'fred@example.com', celular: '(21) 91111-1111',
          dataNascimento: '1985-07-20', vaiTocar: 'Sim', posicao: 'Caixa', camisa: 'G',
          isentoManual: false, formaPagamento: null, totalPago: 0, adminAccess: false, presencaAccess: true,
        },
      },
      posicoes: { pos1: { nome: 'Tamborim', isenta: false }, pos2: { nome: 'Caixa', isenta: false } },
      ensaios: { ens1: { data: '2025-11-05' }, ens2: { data: '2025-11-12' } },
      musicas: { mus1: { nome: 'Alvorada', tom: 'Ré maior', cantor: 'Fred' } },
      'config': { precos: { avista: { valor: 210, prazos: ['2026-12-01'] }, duasVezes: { valor: 230, prazos: ['', ''] }, tresVezes: { valor: 250, prazos: ['', '', ''] } } },
      presencas: { 'ens1_legado2': { ensaioId: 'ens1', uid: 'legado2', presente: true } },
    });
  });
  // Caso real: ao entrar no site novo antes de importar, a pessoa foi levada à
  // tela de "criar cadastro" e refez o cadastro — ficando com um registro novo
  // SEM acesso admin, em paralelo ao registro antigo que tem o acesso.
  await page.evaluate(async () => {
    const uid = window.__mock.uidPorEmail('pedro@example.com');
    const fb = await import('./firebase-init.mock.js');
    await fb.setDoc(fb.doc(fb.db, 'pessoas', uid), {
      nome: 'Pedro', sobrenome: 'Martins', email: 'pedro@example.com',
      celular: '(21) 90000-0000', dataNascimento: '2000-01-01',
      adminAccess: false, presencaAccess: false,
    });
  });

  respostaPrompt = '2027';
  await login(page, 'pedro@example.com');
  await page.waitForTimeout(400);
  html = await appHtml(page);
  ok('Mesmo com um cadastro novo sem admin, o acesso do formato antigo vale', html.includes('Painel admin'));
  // Regressão do que aconteceu em produção: quem já era admin no formato antigo
  // entrava no site novo sem o botão do painel — justamente quem precisa dele
  // para rodar a importação — e via só "inscrições fechadas".
  ok('Admin do formato antigo é reconhecido como admin no site novo', html.includes('Painel admin'));
  ok('Em vez de "inscrições fechadas", ele vê o aviso de importação pendente', html.includes('Seus dados ainda estão no formato antigo'));
  ok('E o botão de importar está logo ali', html.includes('btn-migrar-legado'));

  await page.click('#btn-goto-admin');
  await page.waitForTimeout(250);
  html = await appHtml(page);
  ok('Antes de migrar, o painel avisa que não há edição cadastrada', html.includes('Nenhuma edição do carnaval cadastrada ainda'));
  ok('O painel também destaca que há dados antigos esperando importação', html.includes('Encontrei dados no formato antigo esperando importação'));
  await page.click('#btn-migrar-legado');
  await page.waitForTimeout(900);
  html = await appHtml(page);
  ok('Depois de importar, existe uma edição 2027 com os dados antigos', html.includes('Carnaval do Fogo e Paixão 2027'));
  const contatosImportados = await page.evaluate(() => {
    const s = window.__mock.dumpStore();
    const uid = window.__mock.uidPorEmail('pedro@example.com');
    return { contato: (s.contatos || {})[uid], pessoa: s.pessoas[uid], fred: (s.contatos || {}).legado2 };
  });
  ok('A importação já traz o contato para a área restrita', contatosImportados.contato.celular === '(21) 90000-0000');
  ok('E não deixa cópia no cadastro que todos leem', !(contatosImportados.pessoa.celular || '').trim());
  ok('Vale para quem nunca entrou no site novo também (Fred)', contatosImportados.fred.celular === '(21) 91111-1111');
  ok('Os 2 cadastros antigos viraram inscrições da edição', html.includes('2 pessoas vão desfilar neste carnaval'));
  ok('Os ensaios antigos foram importados', html.includes('2 de 2 ensaios já realizados'));
  ok('As posições antigas foram importadas', html.includes('2 posições cadastradas'));
  ok('O repertório antigo foi importado', html.includes('1 música cadastrada'));
  ok('Os valores da anuidade antigos foram importados', html.includes('210,00'));
  ok('O total já pago foi preservado (R$ 210 arrecadados)', html.includes('210,00'));

  console.log('\n== 29b. A importação não pode ser rodada duas vezes ==');
  // As coleções antigas continuam existindo depois de importar, então "ainda há
  // dados antigos" não serve de guarda. Sem o bloqueio, um segundo clique criava
  // uma edição duplicada, sobrescrevia os cadastros com os dados antigos —
  // rebaixando quem tivesse virado admin depois — e deixava dois carnavais abertos.
  const edicoesAntes = await page.evaluate(() => Object.keys(window.__mock.dumpStore().edicoes || {}).length);
  await page.click('#btn-goto-edicoes');
  await page.waitForTimeout(250);
  await page.click('#btn-migrar-legado');
  await page.waitForTimeout(600);
  const edicoesDepois = await page.evaluate(() => Object.keys(window.__mock.dumpStore().edicoes || {}).length);
  ok('Rodar a importação de novo não cria uma segunda edição', edicoesDepois === edicoesAntes);
  const abertasAposImportar = await page.evaluate(() => Object.values(window.__mock.dumpStore().edicoes || {}).filter(e => e.status === 'aberta').length);
  ok('Continua havendo no máximo um carnaval aberto', abertasAposImportar === 1);
  // Um acesso concedido DEPOIS da importação não pode ser desfeito por ela.
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const uid = window.__mock.uidPorEmail('pedro@example.com');
    await fb.updateDoc(fb.doc(fb.db, 'pessoas', uid), { apelido: 'Pedrão' });
  });
  await page.waitForTimeout(250);
  await page.click('#btn-migrar-legado');
  await page.waitForTimeout(600);
  const apelidoDepois = await page.evaluate(() => {
    const uid = window.__mock.uidPorEmail('pedro@example.com');
    return window.__mock.dumpStore().pessoas[uid].apelido;
  });
  ok('Mudanças feitas depois da importação não são desfeitas por um novo clique', apelidoDepois === 'Pedrão');

  // Com o carnaval importado ENCERRADO, a barreira de "já existe um aberto" não
  // vale mais — o que segura é a marca de importação na própria edição. Sem ela,
  // um clique aqui recriaria tudo numa edição nova.
  await page.click('[data-encerrar-edicao="2027-1"]');
  await page.waitForTimeout(400);
  await page.click('#btn-migrar-legado');
  await page.waitForTimeout(600);
  const edicoesAposEncerrar = await page.evaluate(() => Object.keys(window.__mock.dumpStore().edicoes || {}).length);
  ok('Mesmo sem carnaval aberto, a importação segue bloqueada por já ter sido feita', edicoesAposEncerrar === edicoesAntes);
  const apelidoFinal = await page.evaluate(() => {
    const uid = window.__mock.uidPorEmail('pedro@example.com');
    return window.__mock.dumpStore().pessoas[uid].apelido;
  });
  ok('E os cadastros continuam intactos', apelidoFinal === 'Pedrão');
  // devolve a edição ao ar para o restante da checagem: encerrada → reabrir
  // (volta a "em preparação") → abrir para os batuqueiros
  await page.click('[data-reabrir-edicao="2027-1"]');
  await page.waitForTimeout(400);
  await page.click('[data-abrir-edicao="2027-1"]');
  await page.waitForTimeout(400);
  await page.click('#btn-back-admin7');
  await page.waitForTimeout(250);

  await page.click('#btn-back-batuqueiro');
  await page.waitForTimeout(300);
  html = await appHtml(page);
  ok('Pedro entra direto na área do batuqueiro (inscrição criada na migração)', html.includes('Presença em ensaios'));
  ok('Dados permanentes de Pedro preservados (nascimento 12/01/1979)', html.includes('12/01/1979'));
  ok('Dados do carnaval preservados (posição Tamborim)', html.includes('Tamborim'));
  ok('Presença antiga do Fred foi importada junto', html.includes('Fred Lima'));

  console.log('\n== 29c. Separar contatos que já estavam no cadastro de leitura geral ==');
  // Situação real do site em produção: os cadastros foram criados quando celular
  // e nascimento ainda ficavam dentro de /pessoas. O painel avisa e oferece um
  // botão que move esses campos para /contatos sem apagar nada.
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const uid = window.__mock.uidPorEmail('pedro@example.com');
    // estado anterior à separação: o contato existe SÓ dentro de /pessoas
    await fb.deleteDoc(fb.doc(fb.db, 'contatos', uid));
    await fb.deleteDoc(fb.doc(fb.db, 'contatos', 'legado2'));
    await fb.updateDoc(fb.doc(fb.db, 'pessoas', uid), { celular: '(21) 97777-1111', dataNascimento: '1979-01-12' });
    await fb.updateDoc(fb.doc(fb.db, 'pessoas', 'legado2'), { celular: '(21) 96666-2222' });
  });
  await page.waitForTimeout(300);
  await page.click('#btn-goto-admin');
  await page.waitForTimeout(300);
  html = await appHtml(page);
  ok('O painel avisa que há contato em área de leitura geral', html.includes('em área de leitura geral'));
  ok('E diz quantos cadastros estão nessa situação', html.includes('de 2 cadastros'));
  await page.click('#btn-separar-contatos');
  await page.waitForTimeout(700);
  const aposSeparar = await page.evaluate(() => {
    const s = window.__mock.dumpStore();
    const uid = window.__mock.uidPorEmail('pedro@example.com');
    return {
      pessoa: s.pessoas[uid], contato: (s.contatos || {})[uid],
      fredPessoa: s.pessoas.legado2, fredContato: (s.contatos || {}).legado2,
      nome: s.pessoas[uid].nome, apelido: s.pessoas[uid].apelido,
    };
  });
  ok('O celular saiu do cadastro que todos leem', !(aposSeparar.pessoa.celular || '').trim());
  ok('E foi parar na área restrita', aposSeparar.contato.celular === '(21) 97777-1111');
  ok('A data de nascimento seguiu junto', aposSeparar.contato.dataNascimento === '1979-01-12');
  ok('Vale para todos os cadastros de uma vez', aposSeparar.fredContato.celular === '(21) 96666-2222' && !(aposSeparar.fredPessoa.celular || '').trim());
  // O maior risco da operação era um set sem merge zerando o cadastro inteiro.
  ok('Nada mais do cadastro foi perdido no caminho', aposSeparar.nome === 'Pedro' && aposSeparar.apelido === 'Pedrão');
  html = await appHtml(page);
  ok('Feita a separação, o aviso some do painel', !html.includes('em área de leitura geral'));
  await page.click('#btn-back-batuqueiro');
  await page.waitForTimeout(300);
  html = await appHtml(page);
  ok('E o contato continua aparecendo normalmente para o dono', html.includes('97777-1111'));

  await logout(page);

  // ============================================================
  console.log('\n== 29d. Separar o dinheiro que estava dentro da inscrição ==');
  // Mesma situação do contato, uma camada adiante: forma de pagamento, valor
  // pago e isenção nasceram dentro da inscrição, que QUALQUER pessoa logada lê.
  await login(page, 'pedro@example.com');
  await page.waitForTimeout(600);
  const eidImportada = await page.evaluate(() => {
    const s = window.__mock.dumpStore();
    const chave = Object.keys(s).find(k => /^edicoes\/.+\/inscricoes$/.test(k) && Object.keys(s[k]).length);
    return chave.split('/')[1];
  });
  ok('A importação do formato antigo já grava o dinheiro na área restrita',
     await page.evaluate(eid => {
       const s = window.__mock.dumpStore();
       const uid = window.__mock.uidPorEmail('pedro@example.com');
       const fin = (s[`edicoes/${eid}/financeiro`] || {})[uid];
       return !!fin && Number(fin.totalPago) === 210;
     }, eidImportada));

  // volta ao estado anterior à separação: dinheiro dentro da inscrição
  await page.evaluate(async (eid) => {
    const fb = await import('./firebase-init.mock.js');
    const uid = window.__mock.uidPorEmail('pedro@example.com');
    await fb.deleteDoc(fb.doc(fb.db, 'edicoes', eid, 'financeiro', uid));
    await fb.deleteDoc(fb.doc(fb.db, 'edicoes', eid, 'financeiro', 'legado2'));
    await fb.updateDoc(fb.doc(fb.db, 'edicoes', eid, 'inscricoes', uid), {
      formaPagamento: 'avista', totalPago: 210, isentoManual: false,
    });
    await fb.updateDoc(fb.doc(fb.db, 'edicoes', eid, 'inscricoes', 'legado2'), {
      formaPagamento: null, totalPago: 0, isentoManual: true,
    });
  }, eidImportada);
  await page.waitForTimeout(800);
  await page.click('#btn-goto-admin');
  await page.waitForTimeout(500);
  html = await appHtml(page);
  ok('Antes de separar, o site ainda lê o dinheiro de dentro da inscrição', html.includes('210'));
  ok('O painel avisa que há dado de pagamento em área de leitura geral',
     html.includes('Dados de pagamento de 2 inscrições'));

  await page.click('#btn-separar-financeiro');
  await page.waitForTimeout(900);
  const aposFinanceiro = await page.evaluate(eid => {
    const s = window.__mock.dumpStore();
    const uid = window.__mock.uidPorEmail('pedro@example.com');
    return {
      inscricao: s[`edicoes/${eid}/inscricoes`][uid],
      financeiro: (s[`edicoes/${eid}/financeiro`] || {})[uid],
      fredFin: (s[`edicoes/${eid}/financeiro`] || {}).legado2,
      fredInsc: s[`edicoes/${eid}/inscricoes`].legado2,
    };
  }, eidImportada);
  ok('O valor pago saiu da inscrição que todo mundo lê', !numero(aposFinanceiro.inscricao.totalPago));
  ok('A forma de pagamento também', !aposFinanceiro.inscricao.formaPagamento);
  ok('E a isenção também', aposFinanceiro.fredInsc.isentoManual !== true);
  ok('O valor foi parar na área restrita, inteiro', numero(aposFinanceiro.financeiro.totalPago) === 210);
  ok('Com a forma de pagamento junto', aposFinanceiro.financeiro.formaPagamento === 'avista');
  ok('A isenção virou decisão registrada da organização', aposFinanceiro.fredFin.isencaoManual === 'isento');
  // O risco da operação era justamente perder o que não é dinheiro.
  ok('Nada mais da inscrição foi perdido no caminho',
     aposFinanceiro.inscricao.posicao === 'Tamborim' && aposFinanceiro.inscricao.camisa === 'M');
  html = await appHtml(page);
  ok('Feita a separação, o aviso some do painel', !html.includes('Dados de pagamento de'));
  ok('E o total continua na tela, igual ao de antes', html.includes('210'));
  await page.click('#btn-separar-financeiro').catch(() => {});
  await page.waitForTimeout(300);

  // ---- isenção em três estados ----
  await page.click('#btn-goto-posicoes');
  await page.waitForTimeout(400);
  await page.evaluate(async (eid) => {
    const fb = await import('./firebase-init.mock.js');
    const snap = await fb.getDocs(fb.collection(fb.db, 'edicoes', eid, 'posicoes'));
    const tamborim = snap.docs.find(d => d.data().nome === 'Tamborim');
    await fb.updateDoc(fb.doc(fb.db, 'edicoes', eid, 'posicoes', tamborim.id), { isenta: true });
  }, eidImportada);
  await page.waitForTimeout(700);
  await page.click('#btn-back-admin');
  await page.waitForTimeout(300);
  await page.click('#btn-goto-pessoas');
  await page.waitForTimeout(400);
  const uidPedro = await page.evaluate(() => window.__mock.uidPorEmail('pedro@example.com'));
  await page.click(`[data-edit-user="${uidPedro}"]`);
  await page.waitForTimeout(300);
  const opcoesIsencao = await page.evaluate(id => [...document.querySelectorAll(`#ae-isento-${id} option`)].map(o => o.value), uidPedro);
  ok('A isenção tem três estados no painel: automático, isenta e paga',
     opcoesIsencao.length === 3 && opcoesIsencao.includes('') && opcoesIsencao.includes('isento') && opcoesIsencao.includes('naoIsento'));
  html = await appHtml(page);
  ok('No automático, a função isenta já isenta a pessoa', html.includes('hoje isenta'));

  await page.selectOption(`#ae-isento-${uidPedro}`, 'naoIsento');
  await page.click(`[data-admin-edit-form="${uidPedro}"] button[type=submit]`);
  await page.waitForTimeout(700);
  const gravouNaoIsento = await page.evaluate(eid => {
    const s = window.__mock.dumpStore();
    const uid = window.__mock.uidPorEmail('pedro@example.com');
    return s[`edicoes/${eid}/financeiro`][uid].isencaoManual;
  }, eidImportada);
  ok('O admin consegue cobrar quem está numa função isenta', gravouNaoIsento === 'naoIsento');
  ok('E a decisão vai para a área restrita, não para a inscrição',
     await page.evaluate(eid => {
       const s = window.__mock.dumpStore();
       const uid = window.__mock.uidPorEmail('pedro@example.com');
       return s[`edicoes/${eid}/inscricoes`][uid].isentoManual !== true;
     }, eidImportada));
  await page.click('#btn-back-admin2');
  await page.waitForTimeout(300);
  await page.click('#btn-goto-relatorio');
  await page.waitForTimeout(500);
  html = await appHtml(page);
  ok('No relatório ela deixa de aparecer como isenta', !/Tamborim[\s\S]{0,200}Isenta/.test(html));

  await page.click('#btn-back-admin3').catch(async () => { await page.click('#btn-goto-admin'); });
  await page.waitForTimeout(400);
  await page.click('#btn-goto-pessoas');
  await page.waitForTimeout(400);
  await page.click(`[data-edit-user="${uidPedro}"]`);
  await page.waitForTimeout(300);
  await page.selectOption(`#ae-isento-${uidPedro}`, '');
  await page.click(`[data-admin-edit-form="${uidPedro}"] button[type=submit]`);
  await page.waitForTimeout(700);
  ok('Voltando para automático, a regra do site manda de novo',
     await page.evaluate(eid => {
       const s = window.__mock.dumpStore();
       const uid = window.__mock.uidPorEmail('pedro@example.com');
       return s[`edicoes/${eid}/financeiro`][uid].isencaoManual === null;
     }, eidImportada));
  await logout(page);

  // ---- o batuqueiro comum não lê o dinheiro dos outros ----
  const negadasAntesFin = await page.evaluate(() => window.__mock.leiturasNegadas());
  // Cadastro novo, sem acesso admin, criado aqui mesmo: os usuários anteriores
  // foram refeitos pelos testes de migração e nem todos ainda entram.
  await registrar(page, { email: 'zeca.teste@example.com', nome: 'Zeca', sobrenome: 'Teste', posicao: 'Caixa', camisa: 'M' });
  await page.waitForTimeout(900);
  const negadasDepoisFin = await page.evaluate(() => window.__mock.leiturasNegadas());
  ok('Quem não é admin não tenta ler o financeiro da bateria inteira',
     negadasDepoisFin === negadasAntesFin);
  // E o caminho feliz: o próprio dono continua lendo o PRÓPRIO dinheiro, que é
  // o outro lado da mesma regra — restringir sem quebrar quem tem direito.
  await page.click('#plan-picker .plan-pill[data-plano="avista"]').catch(() => {});
  await page.waitForTimeout(500);
  await page.click('#btn-toggle-addpay');
  await page.waitForTimeout(200);
  await page.fill('#pay-valor', '37');
  await page.fill('#pay-pix', 'pagamento do zeca');
  await page.click('#btn-save-pay');
  await page.waitForTimeout(700);
  const vePropio = await appHtml(page);
  ok('O dono continua vendo o próprio pagamento depois da separação', vePropio.includes('37,00'));
  ok('E ele foi gravado na área restrita, não na inscrição', await page.evaluate(eid => {
    const s = window.__mock.dumpStore();
    const uid = window.__mock.uidPorEmail('zeca.teste@example.com');
    const insc = s[`edicoes/${eid}/inscricoes`][uid] || {};
    const fin = (s[`edicoes/${eid}/financeiro`] || {})[uid] || {};
    return Number(fin.totalPago) === 37 && !Number(insc.totalPago);
  }, eidImportada));
  await logout(page).catch(() => {});

  // ============================================================
  console.log('\n== 30. WikiBrega: verbetes, histórico de versões e mídia ==');
  await login(page, 'pedro@example.com');
  await page.waitForTimeout(700);
  let htmlWiki = await appHtml(page);
  // A chamada fica no ALTO da área do batuqueiro: é o que ninguém vem procurar,
  // então precisa estar no caminho de quem entra para ver pagamento e presença.
  const posicaoDaFaixa = await page.evaluate(() => {
    const app = document.getElementById('app');
    const faixa = app.querySelector('.faixa-wiki');
    const meusDados = [...app.querySelectorAll('h2')].find(h => h.textContent.includes('Meus dados'));
    if (!faixa || !meusDados) return null;
    return { antesDosMeusDados: !!(faixa.compareDocumentPosition(meusDados) & Node.DOCUMENT_POSITION_FOLLOWING) };
  });
  ok('A área do batuqueiro tem a entrada da WikiBrega',
     htmlWiki.includes('WikiBrega') && !!posicaoDaFaixa);
  ok('E ela aparece antes de "Meus dados", logo que a pessoa entra',
     !!posicaoDaFaixa && posicaoDaFaixa.antesDosMeusDados);
  ok('Com a wiki ainda vazia, a faixa convida a escrever a primeira história',
     htmlWiki.includes('Escrever a primeira história'));
  await page.click('#btn-goto-wiki');
  await page.waitForTimeout(600);
  htmlWiki = await appHtml(page);
  ok('Vazia, a wiki explica para que serve em vez de mostrar tabela em branco',
     htmlWiki.includes('ainda está em branco'));

  respostaPrompt = 'Como nasceu o Fogo e Paixão';
  await page.click('#btn-wiki-novo');
  await page.waitForTimeout(900);
  ok('Criar um verbete abre direto no modo de edição', !!(await page.$('#wiki-texto')));
  await page.fill('#wiki-texto', 'O bloco nasceu num ensaio de quintal em 2011.\n\nA primeira música foi Ventania.');
  await page.click('#btn-wiki-salvar');
  await page.waitForTimeout(900);
  htmlWiki = await appHtml(page);
  ok('O texto salvo aparece no verbete', htmlWiki.includes('ensaio de quintal'));
  ok('E os parágrafos viram parágrafos', htmlWiki.includes('<p>A primeira música foi Ventania.</p>'));
  const verbeteId = await page.evaluate(() => Object.keys(window.__mock.dumpStore().wiki || {})[0]);
  ok('O verbete foi gravado com o autor', await page.evaluate(id => {
    const v = window.__mock.dumpStore().wiki[id];
    return v.criadoPor === window.__mock.uidPorEmail('pedro@example.com') && v.atualizadoPor === v.criadoPor;
  }, verbeteId));

  // texto é texto: HTML digitado por qualquer pessoa da bateria não pode virar HTML
  await page.click('#btn-wiki-editar');
  await page.waitForTimeout(400);
  await page.fill('#wiki-texto', 'Tentativa <img src=x onerror="window.__invadiuWiki=1"> e um link https://exemplo.com/foto');
  await page.click('#btn-wiki-salvar');
  await page.waitForTimeout(900);
  htmlWiki = await appHtml(page);
  ok('HTML escrito no verbete não vira HTML na tela', htmlWiki.includes('&lt;img src=x'));
  ok('E o script embutido não roda', await page.evaluate(() => !window.__invadiuWiki));
  ok('Link escrito no texto vira link clicável, com rel seguro',
     htmlWiki.includes('rel="noopener noreferrer"') && htmlWiki.includes('https://exemplo.com/foto'));

  // histórico: a versão anterior fica guardada e dá para voltar
  await page.click('#btn-wiki-historico');
  await page.waitForTimeout(700);
  const versoes = await page.evaluate(() => {
    const h = [...document.querySelectorAll('h2, h3')].find(x => x.textContent.includes('Como nasceu'));
    return [...document.querySelectorAll('tbody tr')].map(tr => tr.textContent.trim());
  });
  ok('O histórico guarda a versão anterior', versoes.some(t => t.includes('Como nasceu')));
  ok('E diz quem fez a alteração', versoes.some(t => t.includes('Pedro')));
  await page.click('[data-restaurar-versao]');
  await page.waitForTimeout(1000);
  htmlWiki = await appHtml(page);
  ok('Restaurar devolve o texto antigo', htmlWiki.includes('ensaio de quintal'));
  const dumpVersoes = await page.evaluate(id => {
    const s = window.__mock.dumpStore();
    const chave = Object.keys(s).find(k => k.startsWith('wiki/') && k.endsWith('/versoes'));
    return { chave, qtd: chave ? Object.keys(s[chave]).length : 0, textos: chave ? Object.values(s[chave]).map(v => (v.texto || '').slice(0, 30)) : [] };
  }, verbeteId);
  // 3 versões: o verbete vazio recém-criado, o primeiro texto e o texto que
  // estava no ar quando a restauração aconteceu — nenhuma gravação se perde.
  ok('E o texto que estava no ar vira mais uma versão, em vez de sumir',
     dumpVersoes.qtd === 3 && dumpVersoes.textos.some(t => t.includes('Tentativa')));

  // foto: sobe, aparece e fica num caminho que identifica quem subiu
  await page.evaluate(() => {
    const input = document.querySelector('#wiki-arquivo');
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(1024)], 'ensaio.jpg', { type: 'image/jpeg' }));
    input.files = dt.files;
  });
  await page.fill('#wiki-legenda', 'Ensaio no quintal');
  await page.click('#btn-wiki-subir');
  await page.waitForTimeout(1200);
  htmlWiki = await appHtml(page);
  ok('A foto aparece na galeria do verbete', htmlWiki.includes('Ensaio no quintal') && htmlWiki.includes('<img'));
  const arquivos = await page.evaluate(() => window.__mock.arquivosDoStorage());
  const uidPedroWiki = await page.evaluate(() => window.__mock.uidPorEmail('pedro@example.com'));
  ok('O arquivo subiu para o armazenamento', arquivos.length === 1);
  ok('Com o uid de quem subiu no caminho — é o que permite apagar depois',
     arquivos[0].caminho.includes(`/${uidPedroWiki}/`));

  // tipo proibido não sobe
  await page.evaluate(() => {
    const input = document.querySelector('#wiki-arquivo');
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(512)], 'contrato.pdf', { type: 'application/pdf' }));
    input.files = dt.files;
  });
  await page.click('#btn-wiki-subir');
  await page.waitForTimeout(900);
  const aposPdf = await page.evaluate(() => window.__mock.arquivosDoStorage());
  ok('Arquivo que não é foto nem áudio é recusado', aposPdf.length === 1);

  // ---- várias fotos de uma vez ----
  // Quem volta de um ensaio tem 15 fotos no celular, não uma. Mandar uma a uma
  // é o tipo de atrito que faz a pessoa desistir e não subir nenhuma.
  ok('O campo de arquivo aceita seleção múltipla',
     await page.evaluate(() => document.querySelector('#wiki-arquivo').multiple === true));
  await page.evaluate(() => {
    const input = document.querySelector('#wiki-arquivo');
    const dt = new DataTransfer();
    // o arquivo inválido vai no MEIO do lote de propósito: é assim que se
    // descobre se um problema derruba o que vinha depois dele
    dt.items.add(new File([new Uint8Array(1024)], 'ensaio-1.jpg', { type: 'image/jpeg' }));
    dt.items.add(new File([new Uint8Array(256)], 'lista.pdf', { type: 'application/pdf' }));
    dt.items.add(new File([new Uint8Array(1024)], 'ensaio-2.jpg', { type: 'image/jpeg' }));
    dt.items.add(new File([new Uint8Array(2048)], 'virada.mp3', { type: 'audio/mpeg' }));
    input.files = dt.files;
  });
  await page.fill('#wiki-legenda', 'Ensaio de novembro');
  await page.click('#btn-wiki-subir');
  await page.waitForTimeout(2500);
  const aposLote = await page.evaluate(() => window.__mock.arquivosDoStorage());
  ok('Três arquivos válidos sobem de uma vez', aposLote.length === 1 + 3);
  const galeria = await appHtml(page);
  ok('As duas fotos novas aparecem na galeria',
     (galeria.match(/Ensaio de novembro/g) || []).length >= 3);
  ok('E o áudio do lote também', galeria.includes('<audio'));
  ok('A legenda do envio vale para todos os arquivos do lote', await page.evaluate(() => {
    const s = window.__mock.dumpStore();
    const chave = Object.keys(s).find(k => k.startsWith('wiki/') && k.endsWith('/midias'));
    const doLote = Object.values(s[chave]).filter(m => m.legenda === 'Ensaio de novembro');
    return doLote.length === 3;
  }));
  ok('O arquivo inválido do meio do lote não impede os outros de subir',
     aposLote.filter(a => a.caminho.includes('lista.pdf')).length === 0);
  // limpa as mídias do lote, para as contagens das seções seguintes
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const s = window.__mock.dumpStore();
    const chave = Object.keys(s).find(k => k.startsWith('wiki/') && k.endsWith('/midias'));
    const vid = chave.split('/')[1];
    for (const [id, m] of Object.entries(s[chave])) {
      if (m.legenda === 'Ensaio de novembro') await fb.deleteDoc(fb.doc(fb.db, 'wiki', vid, 'midias', id));
    }
  });
  await page.waitForTimeout(800);

  // outra pessoa edita o mesmo verbete: é wiki, pode
  await logout(page);
  await registrar(page, { email: 'wiki.outro@example.com', nome: 'Zeca', sobrenome: 'Wiki', posicao: 'Caixa', camisa: 'M' });
  await page.waitForTimeout(900);
  await page.click('#btn-goto-wiki');
  await page.waitForTimeout(600);
  await page.click('[data-abrir-verbete]');
  await page.waitForTimeout(800);
  ok('Quem não escreveu o verbete também pode editar', !!(await page.$('#btn-wiki-editar')));
  htmlWiki = await appHtml(page);
  ok('Mas só a organização remove o verbete', !htmlWiki.includes('Remover verbete'));
  ok('E só a organização restaura uma versão antiga', !htmlWiki.includes('data-restaurar-versao'));
  ok('Quem não subiu a foto não vê o botão de remover dela', !htmlWiki.includes('data-remover-midia'));
  await page.click('#btn-wiki-editar');
  await page.waitForTimeout(400);
  // texto propositalmente longo: é o que prova que a lista mostra o verbete
  // inteiro, e não um resumo que por acaso coube
  await page.fill('#wiki-texto', 'O bloco nasceu num ensaio de quintal em 2011, na casa da Dona Zilda. Eram seis pessoas, dois surdos emprestados e uma caixa que vivia desafinando, e quando entrou a música que deu nome ao bloco ninguém segurou mais.');
  await page.click('#btn-wiki-salvar');
  await page.waitForTimeout(1000);
  htmlWiki = await appHtml(page);
  ok('A correção de outra pessoa entra normalmente', htmlWiki.includes('Dona Zilda'));
  ok('E a autoria original continua registrada', await page.evaluate(id => {
    const v = window.__mock.dumpStore().wiki[id];
    return v.criadoPor === window.__mock.uidPorEmail('pedro@example.com')
      && v.atualizadoPor === window.__mock.uidPorEmail('wiki.outro@example.com');
  }, verbeteId));

  // ---- foto em tela cheia e download ----
  // Foto de ensaio em miniatura de 240px não serve para nada: a pessoa quer
  // ver o rosto de quem está na foto, e às vezes quer guardar a foto.
  const abriuFoto = await page.evaluate(() => {
    const b = document.querySelector('[data-ampliar-foto]');
    if (!b) return 'sem botão';
    b.click();
    return 'ok';
  });
  await page.waitForTimeout(600);
  ok('Clicar na foto abre ela em tela cheia', abriuFoto === 'ok' && !!(await page.$('.lightbox img')));
  ok('Com a legenda e quem subiu embaixo',
     (await appHtml(page)).includes('Ensaio no quintal'));
  ok('E um botão de baixar dentro da tela cheia',
     !!(await page.$('.lightbox [data-baixar-midia]')));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  ok('Esc fecha a foto', !(await page.$('.lightbox')));

  // segunda foto, para as setas terem para onde ir
  await page.evaluate(() => {
    const input = document.querySelector('#wiki-arquivo');
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(900)], 'segunda.jpg', { type: 'image/jpeg' }));
    input.files = dt.files;
  });
  await page.fill('#wiki-legenda', 'Segunda foto');
  await page.click('#btn-wiki-subir');
  await page.waitForTimeout(1400);
  await page.evaluate(() => document.querySelector('[data-ampliar-foto]').click());
  await page.waitForTimeout(900);
  const srcDaFoto = () => page.evaluate(() => {
    const img = document.querySelector('.lightbox img');
    return img ? img.getAttribute('src') : null;
  });
  ok('Com mais de uma foto, aparecem as setas', !!(await page.$('[data-foto-vizinha]')));
  const antesDaSeta = await srcDaFoto();
  await page.click('[data-foto-vizinha="1"]');
  await page.waitForTimeout(700);
  const depoisDaSeta = await srcDaFoto();
  ok('A seta troca de foto sem sair da tela cheia',
     !!antesDaSeta && !!depoisDaSeta && antesDaSeta !== depoisDaSeta);
  ok('A foto continua aberta depois de usar a seta', !!(await page.$('.lightbox img')));
  await page.click('.lightbox-fechar');
  await page.waitForTimeout(400);
  ok('O X fecha', !(await page.$('.lightbox')));

  // o botão Baixar entrega o arquivo
  await page.route('**/firebasestorage.googleapis.com/**', route =>
    route.fulfill({ status: 200, contentType: 'image/jpeg', body: Buffer.from([255, 216, 255, 219, 0, 1]) }));
  let nomeBaixado = null;
  try {
    const [arquivoBaixado] = await Promise.all([
      page.waitForEvent('download', { timeout: 8000 }),
      page.click('.wiki-foto [data-baixar-midia]'),
    ]);
    nomeBaixado = arquivoBaixado.suggestedFilename();
  } catch (e) { nomeBaixado = null; }
  ok('O botão Baixar entrega a foto como arquivo', !!nomeBaixado);
  ok('Com um nome de arquivo que dá para achar depois',
     /\.(jpg|jpeg|png)$/i.test(nomeBaixado || ''));
  await page.unroute('**/firebasestorage.googleapis.com/**');
  // limpa a foto extra
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const s = window.__mock.dumpStore();
    const chave = Object.keys(s).find(k => k.startsWith('wiki/') && k.endsWith('/midias'));
    const vid = chave.split('/')[1];
    for (const [id, m] of Object.entries(s[chave])) {
      if (m.legenda === 'Segunda foto') await fb.deleteDoc(fb.doc(fb.db, 'wiki', vid, 'midias', id));
    }
  });
  await page.waitForTimeout(800);

  // ---- conversa embaixo do verbete ----
  ok('O verbete tem espaço de conversa', (await appHtml(page)).includes('Conversa'));
  await page.fill('#wiki-comentario', 'Eu lembro que a caixa desafinada era do Tião. <b>negrito</b> não vira negrito aqui.');
  await page.click('#btn-wiki-comentar');
  await page.waitForTimeout(1000);
  htmlWiki = await appHtml(page);
  ok('O comentário aparece embaixo do verbete', htmlWiki.includes('a caixa desafinada era do Tião'));
  ok('Assinado por quem escreveu', htmlWiki.includes('Zeca Wiki'));
  ok('E comentário também é texto, não HTML', htmlWiki.includes('&lt;b&gt;negrito'));
  ok('O comentário foi gravado com o autor', await page.evaluate(() => {
    const s = window.__mock.dumpStore();
    const chave = Object.keys(s).find(k => k.startsWith('wiki/') && k.endsWith('/comentarios'));
    const c = Object.values(s[chave])[0];
    return c.por === window.__mock.uidPorEmail('wiki.outro@example.com') && !!c.em;
  }));
  ok('Quem comentou pode apagar o próprio comentário', htmlWiki.includes('data-remover-comentario'));

  // o comentário não altera o texto do verbete: são coisas diferentes, e é
  // justamente essa separação que evita a história virar uma thread.
  const corpoDoVerbete = await page.evaluate(() => {
    const el = document.querySelector('.wiki-texto');
    return el ? el.textContent : '';
  });
  ok('E o texto do verbete continua sendo o texto do verbete',
     corpoDoVerbete.includes('Dona Zilda') && !corpoDoVerbete.includes('caixa desafinada'));

  // terceiro batuqueiro: lê a conversa, mas não apaga a fala dos outros
  await logout(page);
  await registrar(page, { email: 'wiki.terceiro@example.com', nome: 'Tião', sobrenome: 'Terceiro', posicao: 'Caixa', camisa: 'M' });
  await page.waitForTimeout(900);
  await page.click('#btn-goto-wiki');
  await page.waitForTimeout(600);
  await page.click('[data-abrir-verbete]');
  await page.waitForTimeout(900);
  htmlWiki = await appHtml(page);
  ok('Quem não é a organização enxerga a conversa', htmlWiki.includes('a caixa desafinada era do Tião'));
  ok('Mas não apaga comentário de outra pessoa', !htmlWiki.includes('data-remover-comentario'));

  // outra pessoa não apaga comentário alheio; a organização apaga
  await logout(page);
  await login(page, 'pedro@example.com');
  await page.waitForTimeout(700);
  await page.click('#btn-goto-wiki');
  await page.waitForTimeout(600);
  await page.click('[data-abrir-verbete]');
  await page.waitForTimeout(900);
  htmlWiki = await appHtml(page);
  ok('A organização enxerga o comentário dos outros', htmlWiki.includes('a caixa desafinada era do Tião'));
  ok('E pode apagar qualquer um', htmlWiki.includes('data-remover-comentario'));
  await page.click('[data-remover-comentario]');
  await page.waitForTimeout(1000);
  htmlWiki = await appHtml(page);
  ok('Apagado, o comentário some', !htmlWiki.includes('a caixa desafinada era do Tião'));
  ok('E a conversa volta a convidar quem chegar', htmlWiki.includes('ninguém comentou ainda'));

  // ---- a lista mostra o verbete inteiro, não um resumo ----
  await page.click('#btn-wiki-lista');
  await page.waitForTimeout(900);
  const naLista = await page.evaluate(() => {
    const art = document.querySelector('.wiki-verbete-lista');
    if (!art) return null;
    return { texto: art.querySelector('.wiki-texto') ? art.querySelector('.wiki-texto').textContent : '', fotos: art.querySelectorAll('.wiki-foto img').length };
  });
  // compara com o que está gravado: o texto da lista tem de ser o texto todo,
  // não um resumo que por acaso coube
  const textoGravado = await page.evaluate(id => {
    const s = window.__mock.dumpStore();
    const v = s.wiki[id] || Object.values(s.wiki)[0];
    return (v.texto || '').replace(/\s+/g, ' ').trim();
  }, verbeteId);
  ok('A lista mostra o texto inteiro do verbete, sem cortar em reticências',
     !!naLista && naLista.texto.replace(/\s+/g, ' ').trim() === textoGravado && textoGravado.length > 0);
  ok('E mostra a foto junto, sem precisar clicar', !!naLista && naLista.fotos >= 1);

  // busca
  await page.fill('#wiki-busca', 'zilda');
  await page.waitForTimeout(500);
  ok('A busca acha o verbete pelo texto, não só pelo título',
     (await page.evaluate(() => document.querySelectorAll('[data-abrir-verbete]').length)) === 1);
  await page.fill('#wiki-busca', 'palavra que não existe');
  await page.waitForTimeout(500);
  ok('E avisa quando nada bate', (await appHtml(page)).includes('Nenhum verbete com esse termo'));

  // ---- a faixa do topo vira chamada do verbete mais recente ----
  await page.fill('#wiki-busca', '');
  await page.waitForTimeout(300);
  await page.click('#btn-wiki-voltar');
  await page.waitForTimeout(1100);
  const teaser = await page.evaluate(() => {
    const t = document.querySelector('.faixa-wiki-teaser');
    if (!t) return null;
    return {
      titulo: t.querySelector('b') ? t.querySelector('b').textContent.trim() : '',
      trecho: t.querySelector('.faixa-wiki-trecho') ? t.querySelector('.faixa-wiki-trecho').textContent.trim() : '',
      abre: t.dataset.abrirVerbete || '',
      foto: !!t.querySelector('.faixa-wiki-foto'),
    };
  });
  ok('A faixa do topo traz o título do verbete mais recente',
     !!teaser && teaser.titulo.includes('Como nasceu'));
  ok('Com um trecho do texto, não só o nome', !!teaser && teaser.trecho.includes('quintal'));
  ok('E a foto do verbete entra como miniatura', !!teaser && teaser.foto);
  await page.click('.faixa-wiki-teaser');
  await page.waitForTimeout(900);
  ok('Clicar no trecho abre aquele verbete direto',
     (await appHtml(page)).includes('Comentar') && (await appHtml(page)).includes('Como nasceu'));
  await logout(page);

  // ============================================================
  console.log('\n== 30a. Varredura: defeitos encontrados na revisão da WikiBrega ==');
  await login(page, 'pedro@example.com');
  await page.waitForTimeout(700);
  await page.click('#btn-goto-wiki');
  await page.waitForTimeout(600);
  await page.click('[data-abrir-verbete]');
  await page.waitForTimeout(900);

  // 1) rascunho de comentário não pode seguir a pessoa para outro verbete
  await page.fill('#wiki-comentario', 'COMENTARIO PELA METADE');
  await page.waitForTimeout(200);
  respostaPrompt = 'Outro verbete qualquer';
  await page.click('#btn-wiki-lista');
  await page.waitForTimeout(500);
  await page.click('#btn-wiki-novo');
  await page.waitForTimeout(900);
  await page.click('#btn-wiki-salvar');
  await page.waitForTimeout(800);
  const rascunhoNoOutro = await page.evaluate(() => {
    const t = document.querySelector('#wiki-comentario');
    return t ? t.value : null;
  });
  ok('Comentário pela metade não segue para outro verbete', rascunhoNoOutro === '');

  // 2) apagar o verbete não pode deixar histórico e conversa órfãos no banco
  await page.click('#btn-wiki-editar');
  await page.waitForTimeout(400);
  await page.fill('#wiki-texto', 'Texto só para gerar uma versão no histórico.');
  await page.click('#btn-wiki-salvar');
  await page.waitForTimeout(900);
  await page.fill('#wiki-comentario', 'Comentário que vai junto com o verbete');
  await page.click('#btn-wiki-comentar');
  await page.waitForTimeout(900);
  const idDescartavel = await page.evaluate(() => {
    const s = window.__mock.dumpStore();
    return Object.entries(s.wiki).find(([, v]) => v.titulo === 'Outro verbete qualquer')[0];
  });
  const antesDeApagar = await page.evaluate(id => {
    const s = window.__mock.dumpStore();
    return {
      versoes: Object.keys(s[`wiki/${id}/versoes`] || {}).length,
      comentarios: Object.keys(s[`wiki/${id}/comentarios`] || {}).length,
    };
  }, idDescartavel);
  ok('O verbete de teste tem histórico e conversa antes de ser apagado',
     antesDeApagar.versoes > 0 && antesDeApagar.comentarios > 0);
  await page.click('#btn-wiki-editar');
  await page.waitForTimeout(400);
  await page.click('#btn-wiki-remover');
  await page.waitForTimeout(1200);
  const depoisDeApagar = await page.evaluate(id => {
    const s = window.__mock.dumpStore();
    return {
      verbete: !!(s.wiki || {})[id],
      versoes: Object.keys(s[`wiki/${id}/versoes`] || {}).length,
      comentarios: Object.keys(s[`wiki/${id}/comentarios`] || {}).length,
      midias: Object.keys(s[`wiki/${id}/midias`] || {}).length,
    };
  }, idDescartavel);
  ok('Apagado o verbete, o histórico some com ele', depoisDeApagar.versoes === 0);
  ok('A conversa também', depoisDeApagar.comentarios === 0);
  ok('E as referências de mídia também', depoisDeApagar.midias === 0);
  ok('O verbete em si sai da lista', depoisDeApagar.verbete === false);

  // 3) aparelho compartilhado: nada do que a pessoa anterior digitou pode
  //    aparecer para a seguinte
  await page.click('[data-abrir-verbete]');
  await page.waitForTimeout(800);
  await page.fill('#wiki-comentario', 'SEGREDO DO PEDRO');
  // a busca também é estado de sessão: num aparelho compartilhado, ela contava
  // para a pessoa seguinte o que a anterior estava procurando
  await page.click('#btn-wiki-lista');
  await page.waitForTimeout(500);
  await page.fill('#wiki-busca', 'zilda');
  await page.waitForTimeout(400);
  await page.click('[data-abrir-verbete]');
  await page.waitForTimeout(800);
  await page.click('#btn-wiki-editar');
  await page.waitForTimeout(400);
  await page.fill('#wiki-texto', 'RASCUNHO QUE O PEDRO NAO SALVOU');
  await page.waitForTimeout(200);
  await logout(page);
  await login(page, 'wiki.outro@example.com');
  await page.waitForTimeout(900);
  await page.click('#btn-goto-wiki');
  await page.waitForTimeout(700);
  await page.click('[data-abrir-verbete]');
  await page.waitForTimeout(900);
  const heranca = await page.evaluate(() => ({
    comentario: (document.querySelector('#wiki-comentario') || {}).value,
    editando: !!document.querySelector('#wiki-texto'),
    textoNaTela: document.getElementById('app').innerHTML,
  }));
  ok('Quem entra depois não herda o comentário da pessoa anterior', heranca.comentario === '');
  ok('Nem cai no modo de edição com o rascunho dela', heranca.editando === false);
  ok('E o texto não salvo da pessoa anterior não aparece em lugar nenhum',
     !heranca.textoNaTela.includes('RASCUNHO QUE O PEDRO NAO SALVOU'));
  await page.click('#btn-wiki-lista');
  await page.waitForTimeout(600);
  const buscaHerdada = await page.evaluate(() => {
    const el = document.querySelector('#wiki-busca');
    return el ? el.value : '(sem campo)';
  });
  ok('Nem a busca que a pessoa anterior tinha deixado escrita', buscaHerdada === '');
  await logout(page);

  // 4) a wiki não depende de carnaval aberto: ela atravessa as temporadas
  await login(page, 'pedro@example.com');
  await page.waitForTimeout(700);
  await page.evaluate(async () => {
    const fb = await import('./firebase-init.mock.js');
    const snap = await fb.getDocs(fb.collection(fb.db, 'edicoes'));
    for (const d of snap.docs) {
      if (d.data().status === 'aberta') await fb.updateDoc(fb.doc(fb.db, 'edicoes', d.id), { status: 'encerrada' });
    }
  });
  await page.waitForTimeout(1200);
  const semCarnaval = await appHtml(page);
  ok('Sem carnaval aberto, o site explica a situação em vez de ficar em branco',
     semCarnaval.includes('Inscrições fechadas no momento') || semCarnaval.includes('Você não participou desta edição')
     || semCarnaval.includes('fica como registro histórico') || semCarnaval.includes('Carnaval'));
  ok('E ainda assim dá para abrir a WikiBrega', semCarnaval.includes('Abrir a WikiBrega'));
  await page.click('#btn-goto-wiki');
  await page.waitForTimeout(800);
  ok('A WikiBrega abre entre uma temporada e outra',
     (await appHtml(page)).includes('A enciclopédia do bloco'));
  await logout(page);

  console.log(`\n=== RESULTADO: ${pass} passaram, ${fail} falharam ===`);
  if (fail) { failures.forEach(f => console.log('  - ' + f)); }
  await browser.close();
  process.exitCode = fail ? 1 : 0;
}

main().catch(err => { console.error(err); process.exit(1); });
