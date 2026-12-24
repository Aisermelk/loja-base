# Regras de trabalho da loja-base

- Toda função nova ou correção é feita **primeiro aqui na loja-base**, com testes (`node --test tests/*.test.mjs`), `npx astro check` e README atualizado, e depois enviada ao GitHub. A base é o sistema de referência e precisa estar sempre atualizada.
- Mudanças pedidas para uma loja (Nimad, Bendito Seja…) também entram na base, a menos que sejam só da identidade daquela loja (logo, cores, textos, `loja.config.json`). Depois a loja recebe com `git fetch template main && git merge template/main`.
- Opções novas começam desligadas e valem para todos os planos.
- Publicar uma loja (deploy) ou aplicar migrações no banco de produção só com aprovação explícita do responsável, loja por loja.
- Ezer Loja: só publicar ou mexer quando for pedido.
- Nunca guardar ou exportar dados de compradores, chaves das lojas ou credenciais universais. Nada de código de recuperação para cliente ou usuário.
- A chave de suporte (`ADMIN_VERIFIER`) é só da agência; o modelo da loja e os acessos ficam com ela.
- No painel, preferir botões pequenos e limpos, pop-ups e cartões, sem tabelas expostas. Chamar o dono da loja de "proprietário".
