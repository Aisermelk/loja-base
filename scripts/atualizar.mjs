// Traz para esta loja as melhorias feitas no template.
//
//   npm run atualizar -- https://github.com/SEU-USUARIO/loja-base   (primeira vez)
//   npm run atualizar                                               (próximas vezes)
//
// O que é de cada loja fica em loja.config.json, wrangler.jsonc, src/styles/theme.css
// e public/brand/. Em geral só esses arquivos podem ter conflito.
import { execFileSync } from 'node:child_process';

const git = (...command) => execFileSync('git', command, { encoding: 'utf8' }).trim();
const url = process.argv[2];
const branch = process.argv[3] || 'main';

if (git('status', '--porcelain')) {
  console.error('Há alterações não salvas. Faça commit delas antes de atualizar.');
  process.exit(1);
}
const remotes = git('remote').split('\n');
if (!remotes.includes('template')) {
  if (!url) {
    console.error('Informe o endereço do template na primeira vez: npm run atualizar -- https://github.com/SEU-USUARIO/loja-base');
    process.exit(1);
  }
  git('remote', 'add', 'template', url);
  console.log('✓ Template registrado como "template".');
}
git('fetch', 'template', branch);
const before = git('rev-parse', 'HEAD');
try {
  execFileSync('git', ['merge', '--no-edit', '--allow-unrelated-histories', 'template/' + branch], { stdio: 'inherit' });
} catch {
  console.error(`
Houve conflito. Abra os arquivos marcados, mantenha os dados desta loja e as novidades do template,
depois rode: git add . && git commit
Para desistir: git merge --abort`);
  process.exit(1);
}
const migrations = git('diff', '--name-only', before, 'HEAD', '--', 'migrations');
console.log('\n✓ Loja atualizada com o template.');
if (migrations) console.log('\nNovas migrações:\n' + migrations + '\nAplique com: npx wrangler d1 migrations apply DB --remote');
console.log('\nConfira com npm run verify e publique com npm run deploy.');
