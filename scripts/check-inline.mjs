// Publicação sem envio de arquivos estáticos (INLINE_ASSETS=1): o build não pode deixar JS ou CSS soltos.
// Acontece quando dois scripts de página importam o mesmo módulo: o Vite cria um arquivo compartilhado.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
const loose = [];
const walk = dir => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (/\.(js|css)$/.test(entry.name)) loose.push(path);
  }
};
walk('dist/client');
if (loose.length) {
  console.error('Arquivos que não foram embutidos no HTML:\n' + loose.join('\n') +
    '\nEvite importar o mesmo módulo em scripts de páginas diferentes (passe os dados por atributo data-).');
  process.exit(1);
}
console.log('OK: nenhum JS/CSS solto em dist/client.');
