// Generates the support (master) key. Client accesses are generated in the panel (Configurações › Acessos).
// No credential is committed. Only a verifier for a random 256-bit key goes to Workers.
import { randomBytes, createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
const email = process.argv[2]?.trim().toLowerCase();
const local = process.argv[3] === '--local';
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
  throw new Error(
    'Informe o e-mail do administrador. Exemplo: npm run admin:key -- admin@example.com --local',
  );
}
const key = randomBytes(32).toString('base64url');
const verifier = createHash('sha256')
  .update(email + '\0' + key)
  .digest('hex');
if (local) {
  if (existsSync('.dev.vars') && /^\s*ADMIN_VERIFIER\s*=/m.test(readFileSync('.dev.vars', 'utf8'))) {
    throw new Error(
      'Já existe uma chave local. Remova ADMIN_VERIFIER de .dev.vars somente para substituí-la.',
    );
  }
  appendFileSync('.dev.vars', '\nADMIN_VERIFIER=' + verifier + '\n', { mode: 0o600 });
  console.log('Verificador salvo em .dev.vars. Reinicie o servidor local.');
} else {
  console.log('Valor do segredo ADMIN_VERIFIER para o Worker:', verifier);
}
console.log('Guarde a chave em um gerenciador de senhas. Ela só será exibida agora.');
console.log('E-mail:', email);
console.log('Chave:', key);
