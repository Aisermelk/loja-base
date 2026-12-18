// Prepara uma cópia do template para uma cliente nova.
//
//   npm run nova-loja -- --nome "Joias da Ana" --slug joiasdaana --dominio joiasdaana.com.br \
//     --email contato@joiasdaana.com.br [--conta seu-usuario] [--criar]
//
// Sem --criar, só ajusta loja.config.json e wrangler.jsonc (nada é enviado ao Cloudflare).
// Com --criar, também cria o banco D1 e o bucket R2 na conta Cloudflare logada no Wrangler
// e aplica as migrações no banco novo.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf('--' + name);
  return at >= 0 && args[at + 1] && !args[at + 1].startsWith('--') ? args[at + 1].trim() : '';
};
const flag = (name) => args.includes('--' + name);

const name = option('nome');
const slug = option('slug').toLowerCase();
const domain = option('dominio').toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
const email = option('email');
const account = option('conta');
const create = flag('criar');

const fail = (message) => {
  console.error('\n' + message + '\n');
  console.error('Uso: npm run nova-loja -- --nome "Nome da Loja" --slug nomedaloja --dominio nomedaloja.com.br --email contato@nomedaloja.com.br [--conta usuario-workers] [--criar]');
  process.exit(1);
};
if (!name || name.length > 80) fail('Informe --nome com até 80 caracteres.');
if (!/^[a-z0-9][a-z0-9-]{1,40}[a-z0-9]$/.test(slug))
  fail('Informe --slug só com letras minúsculas, números e hífen (3 a 42 caracteres). Ele vira o nome do Worker, do banco e do bucket.');
if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) fail('Informe --dominio, por exemplo nomedaloja.com.br.');
if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('Informe um --email válido.');

// 1. loja.config.json
const configPath = 'loja.config.json';
const config = JSON.parse(readFileSync(configPath, 'utf8'));
config.name = name;
config.url = 'https://' + domain + '/';
config.aliases = account ? [slug + '.' + account + '.workers.dev'] : [];
if (email) config.privacyEmail = email;
writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n');
console.log('✓ loja.config.json: ' + name + ' em https://' + domain + '/');

// 2. wrangler.jsonc (mantém os comentários)
const wranglerPath = 'wrangler.jsonc';
let wrangler = readFileSync(wranglerPath, 'utf8');
const setValue = (key, value) => {
  const pattern = new RegExp('("' + key + '"\\s*:\\s*)"[^"]*"');
  if (!pattern.test(wrangler)) fail('Não encontrei "' + key + '" em wrangler.jsonc.');
  wrangler = wrangler.replace(pattern, (_, start) => start + JSON.stringify(value));
};
setValue('name', slug);
setValue('database_name', slug + '-db');
setValue('bucket_name', slug + '-storage');
writeFileSync(wranglerPath, wrangler);
console.log('✓ wrangler.jsonc: Worker ' + slug + ', banco ' + slug + '-db, bucket ' + slug + '-storage');

// 3. package.json
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
pkg.name = slug;
writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');

// CI=true evita perguntas interativas do Wrangler enquanto a saída é lida pelo script.
const run = (...command) => execFileSync('npx', ['wrangler', ...command], {
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, CI: 'true' },
});

if (create) {
  console.log('\nCriando recursos no Cloudflare…');
  const output = run('d1', 'create', slug + '-db');
  const id = output.match(/"?database_id"?\s*[:=]\s*"([0-9a-f-]{36})"/)?.[1];
  if (!id) fail('O banco foi pedido, mas não encontrei o database_id na resposta do Wrangler. Copie o ID manualmente para wrangler.jsonc.\n' + output);
  setValue('database_id', id);
  writeFileSync(wranglerPath, wrangler);
  console.log('✓ Banco D1 ' + slug + '-db criado (' + id + ')');
  run('r2', 'bucket', 'create', slug + '-storage');
  console.log('✓ Bucket R2 ' + slug + '-storage criado');
  run('d1', 'migrations', 'apply', 'DB', '--remote');
  console.log('✓ Migrações aplicadas no banco novo');
}

const encryption = randomBytes(32).toString('hex');
console.log(`
Próximos passos
${create ? '' : `
1. Crie os recursos e aplique as migrações (ou rode este comando de novo com --criar):
     npx wrangler d1 create ${slug}-db        (copie o database_id para wrangler.jsonc)
     npx wrangler r2 bucket create ${slug}-storage
     npx wrangler d1 migrations apply DB --remote
`}
${create ? '1' : '2'}. Publique a loja:
     npm run deploy

${create ? '2' : '3'}. Cadastre os segredos do Worker (cada comando pede o valor):
     npx wrangler secret put INTEGRATION_ENCRYPTION_KEY
        valor gerado agora, guarde no gerenciador de senhas: ${encryption}
     npm run admin:key -- seu-email
        e depois: npx wrangler secret put ADMIN_VERIFIER
        (esta é a chave geral, só sua; não entregue para a cliente)

${create ? '3' : '4'}. Conecte o domínio ${domain} ao Worker no painel do Cloudflare.

${create ? '4' : '5'}. Ajuste o visual em src/styles/theme.css e entre no painel em https://${domain}/admin/.
   A Visão geral mostra o checklist do que falta para abrir a loja.
   O acesso da cliente é um convite por link, gerado em Configurações › Acessos.
   O e-mail (Resend) a cliente conecta em Configurações › Integrações.
`);
