# Loja base

Template de loja virtual em Astro e TypeScript, rodando em Cloudflare Workers com D1 (banco) e R2 (fotos). Cada cliente ganha uma cópia própria deste repositório, com banco, fotos e segredos separados. O que muda de uma loja para outra fica em poucos arquivos, e as melhorias feitas aqui podem ser levadas para todas as lojas.

## O que muda de uma loja para outra

| Arquivo | O que guarda |
| --- | --- |
| `loja.config.json` | Nome, frase, domínio oficial, endereços alternativos, e-mail da política de privacidade, texto da busca e funções ligadas ou desligadas (`shopee`, `whatsapp`, `notes`) |
| `src/styles/theme.css` | Cores, fontes e arredondamento da vitrine, da sacola, da conta da cliente e do painel (variáveis `--panel-*`) |
| `src/brand/` | Logo padrão (usada até a lojista enviar a sua), ícone da aba (`icon.svg`) e imagem de compartilhamento padrão |
| `wrangler.jsonc` | Nome do Worker, do banco D1 e do bucket R2 |

Nome, frase, logo, contatos e redes sociais também podem ser trocados depois no painel, em **Configurações**.

## Criar uma loja nova

1. Crie um repositório novo para a cliente a partir deste (botão **Use this template** no GitHub, ou clone e mude o `origin`).
2. Instale as dependências com `npm ci`.
3. Rode o assistente. Sem `--criar`, ele só ajusta os arquivos. Com `--criar`, também cria o banco e o bucket na conta Cloudflare logada no Wrangler e aplica as migrações:

   ```sh
   npm run nova-loja -- --nome "Joias da Ana" --slug joiasdaana --dominio joiasdaana.com.br \
     --email contato@joiasdaana.com.br --conta seu-usuario-workers --criar
   ```

4. Ajuste o visual em `src/styles/theme.css` e, se quiser, o logo e o banner em `src/brand/`.
5. Publique com `npm run deploy` e cadastre os segredos que o assistente listar (`INTEGRATION_ENCRYPTION_KEY` e `ADMIN_VERIFIER`).
6. Entre em `/admin/`. O **Painel** mostra um checklist de lançamento com o que ainda falta: marca, contato, produtos, pagamento, frete e domínio.

## Levar as melhorias do template para uma loja

Dentro do repositório da cliente:

```sh
npm run atualizar -- https://github.com/SEU-USUARIO/loja-base   # só na primeira vez
npm run atualizar                                               # nas próximas
npm run verify
npx wrangler d1 migrations apply DB --remote                    # se o comando avisar de migrações novas
npm run deploy
```

Como a identidade da loja fica nos arquivos da tabela acima, conflitos costumam aparecer só neles. Mantenha os dados da cliente e as novidades do template.

## Ezerloja (base publicada)

A loja-base fica publicada em `https://ezerloja.aisermelk.workers.dev`, com Worker, D1 (`ezerloja-db`) e R2 (`ezerloja-storage`) próprios, definidos em `wrangler.ezerloja.jsonc`. Para atualizar, rode `npm run deploy:ezerloja`. O comando roda a verificação, gera o build com CSS e JS embutidos (`INLINE_ASSETS=1`) e publica. O logo e o banner padrão (`src/brand/`) saem pelo próprio Worker, então a publicação não depende do envio de arquivos estáticos. Se houver migração nova, aplique antes com `npx wrangler d1 migrations apply DB --remote -c wrangler.ezerloja.jsonc`.

## Loja de demonstração dos modelos

Em `https://loja-modelos.aisermelk.workers.dev` fica uma cópia da loja-base com **produtos de exemplo** (ilustrações, sem nenhum dado de cliente), para mostrar os modelos visuais:

- `/?modelo=padrao`, `/?modelo=moda`, `/?modelo=joias` e `/?modelo=eletro` abrem cada modelo; a escolha fica no navegador enquanto a pessoa navega (sem barra de troca na tela: cada modelo tem o seu link).
- Cada modelo vira uma loja Ezer com nome, frase e logo próprios (`demoStores` em `src/modules/shop/demo.ts`): Padrão → Ezer Shop, Moda → Ezer Moda, Joias → Ezer Joias, Eletroeletrônicos → Ezer Eletro. As logos ficam no R2 em `demo/ezer-<loja>.webp` (e `-escura` para fundo claro), junto das telas `demo/vitrine-<loja>.webp` (e `-sm`) que o portfólio do site da agência (ezer-admin) usa, e saem por `/brand/` só com `TEMPLATE_PREVIEW=1`. O rodapé mostra "Loja de demonstração · Ezer Agência Digital". As fotos dos produtos são do Pexels (licença gratuita, sem marcas visíveis).
- Cada modelo mostra só os produtos do seu ramo, pela categoria principal (e subcategorias): Padrão → `variedades`, Moda → `moda`, Joias → `joias`, Eletroeletrônicos → `eletronicos` (lista em `src/modules/shop/demo.ts`). Banners e ofertas seguem o produto vinculado.
- A troca pelo link só existe com a variável `TEMPLATE_PREVIEW=1`, definida apenas em `wrangler.demo.jsonc`. Nas lojas das clientes o `?modelo=` é ignorado.
- Opções de Aparência ligadas só em uma loja de demonstração (`demoDisplay` em `demo.ts`): Ezer Shop com topo claro e Compre junto, Ezer Moda com Compre junto, Ezer Joias com Embalagem para presente.
- Plano Catálogo (sem conta de comprador nem pedidos) e sem painel: não há `ADMIN_VERIFIER`, então `/admin` responde 404.
- Worker `loja-modelos`, D1 `loja-modelos-db` e R2 `loja-modelos-storage`. Para atualizar com a base: `npx wrangler d1 migrations apply DB --remote -c wrangler.demo.jsonc` (se houver migração nova) e `npm run deploy:demo`.

## Menu do painel

- **Painel** (visão geral e checklist de lançamento)
- **Vitrine**: Produtos | Categorias | Estoque
- **Extras**: Destaques | Avisos | Blocos | Cupons
- **Vendas**: Pedidos | Clientes | Financeiro (faturamento, custo e resumo dos pagamentos). Pedidos e Clientes ficam em lista com busca, período e status em chips; o clique abre o detalhe com as ações no topo.
- **Recursos**: Integrações (forma de pagamento, Pix manual, InfinitePay, Asaas, Mercado Pago, Melhor Envio e, na Loja, o Resend da loja) | Entregas | Otimização (SEO editável, Meta Pixel, Google Tag Manager e GA4)
- No rodapé: **Ver loja**, **Controle** (só com a chave de suporte: Acesso | Modelo) e **Configurações**: Dados (contatos, endereço oficial, "Aparecer no Google", mensagens do WhatsApp e, na Loja, o link do Google Maps) | Aparência (logo, parcelas no cartão e favoritos) | Mídia | Páginas

No Catálogo o menu fica só com Painel, Vitrine e Extras (Destaques, Avisos e Blocos, sem o cadastro de novidades); Vendas e Recursos somem.

O que o plano não tem some do menu e do site e responde 404 no servidor. Os dados ficam guardados para quando o plano mudar. `?view=checkout` e `?view=mail` abrem Integrações.

O painel segue um padrão: botões pequenos do tamanho do texto (primário escuro, secundário com contorno, perigo em vermelho e link), seleção segmentada no lugar de botões de opção, switch para ligar e desligar e aviso flutuante de "salvo".

### Padrão das telas (cartões e pop-ups)

- **Nada aberto na tela**: cada assunto é um cartão fechado com título, resumo de uma linha, switch (quando liga e desliga) e o botão **Configurar**. Listas usam linhas limpas, sem tabelas.
- **Editor em pop-up**: no computador, painel lateral de 480 px; no celular, tela cheia com **Cancelar** no topo e **Salvar** fixo embaixo. Fecha com Cancelar, Esc, o voltar do celular ou um clique fora, e pergunta antes de descartar alterações. Ao descartar, os campos voltam ao que está salvo. Um pop-up nunca abre outro.
- **Erro ao salvar**: o pop-up reabre sozinho com a mensagem dentro dele e o que foi digitado.
- **Criar**: um botão só (**+ Novo acesso**, **+ Novo cupom**, **+ Nova categoria**, **+ Nova tag**, **+ Novo destaque**, **+ Enviar imagens**, **Adicionar lead**). Novo produto continua em página própria.
- **Ações de um item**: menu **⋯** na linha (Editar, Renovar link, Pausar, Excluir, Revogar). Excluir e revogar pedem confirmação.
- **Filtros**: a busca fica sempre visível; o ícone de filtro (com o número de filtros ativos) abre o pop-up com status em chips com contagem, período (Hoje, 7 dias, 30 dias ou Personalizado) e os filtros da tela, mais **Limpar** e **Ver N resultados**. Os filtros ativos aparecem como chips removíveis. Tudo fica no endereço, então o voltar e o link funcionam.
- **Ordenar**: o botão **Ordenar** abre um pop-up com a lista para arrastar pela alça ⠿ (ou usar ↑ ↓). Vale para produtos, categorias, subcategorias, tags, destaques, avisos, vantagens, faixas de preço e páginas. Item novo entra no fim.
- **Link direto para um editor**: `?abrir=<id do pop-up>`, por exemplo `/admin/?view=delivery&abrir=sheet-national`.

Para criar uma tela nova: componente `Sheet.astro` para o pop-up (o `<form>` termina com `<div class="sheet-foot">`), `Filters.astro` para busca e filtros, classes `.tile`, `.rows`, `.list-head` e `details.more`. O comportamento está em `src/scripts/admin-ui.ts`.

## Planos: Catálogo, Vitrine e Loja

O plano é escolhido em **Controle › Modelo** e só a chave de suporte pode mudá-lo. Se houver pedidos aguardando pagamento ou em andamento, o painel pede uma confirmação antes da troca.

| | Catálogo | Vitrine | Loja |
|---|---|---|---|
| Produtos, sacola, estoque ("Esgotado") | sim | sim | sim |
| Pedido salvo, Vendas, Entregas, Financeiro | — (a sacola vai para o WhatsApp) | sim | sim |
| Destaques (banner) e Avisos | sim | sim | sim |
| Cupons | — | sim | sim |
| Pagamento: Pix manual **ou** checkout | — | sim | sim |
| Conta e login do comprador | — | — | sim |
| SEO editável, Meta Pixel, GTM, GA4 | — (SEO automático) | — (SEO automático) | sim |
| Google Maps no rodapé, Resend da loja | — | — | sim |

- **Catálogo**: a sacola mostra **Enviar pedido pelo WhatsApp**, que abre o WhatsApp da loja com a frase de abertura (editável em Dados), os itens, as observações e o total. Nenhum pedido fica salvo; `/checkout`, `/pedido` e `/conta` respondem 404.
- **Pagamento** (Vitrine e Loja), em **Recursos › Integrações**: **Checkout** (o padrão, com um banco por vez: InfinitePay, Asaas ou Mercado Pago) ou **Pix manual** (opcional). Ligar um desliga o outro. Com Pix manual, o comprador preenche nome, WhatsApp, e-mail opcional e entrega, e vai para `/pedido/?t=…`, um link secreto que o site não indexa, com o QR Code e o Pix copia e cola no valor exato (gerados sem banco e sem API). Dois botões abrem o WhatsApp da loja: **Já paguei, enviar comprovante** e **Falar com um atendente**. A loja marca o pedido como pago em **Vendas › Pedidos**. Na Loja, quem tem conta entra e acompanha o pedido em **Minha conta**.
- **Estoque com Pix manual**: o estoque não fica reservado. O pedido só é aceito se houver saldo. O estoque baixa quando a loja marca como pago e volta quando ela cancela.

No banco, `orders.channel = 'vitrine'` continua significando "pago por Pix manual" (nome histórico); `'checkout'` é InfinitePay, Asaas ou Mercado Pago (`orders.payment_provider`).

## Entregas

Três cartões, cada um com switch e **Configurar** (os bairros, a retirada e as outras cidades são editados em pop-up):

- **Retirada no local**: gratuita, com endereço, horário e instruções. Combina com tudo. Quem escolhe retirar não informa endereço.
- **Entrega local**: a loja cadastra a cidade e os bairros atendidos. Cada bairro tem valor (0 para grátis) e, se quiser, um prazo. O comprador digita o bairro e escolhe na lista; aparecem primeiro os nomes que começam com o texto e depois os que o contêm, sem diferenciar acentos nem maiúsculas. Também combina com tudo.
- **Entrega para outras cidades**: **Nenhuma**, **Melhor Envio** (Correios PAC e SEDEX e, com **Transportadoras** marcado, as transportadoras que o Melhor Envio oferecer para o CEP, como Jadlog, Loggi e Azul Cargo, cada uma com preço e prazo; conta em Integrações, CEP de origem, embalagem e serviços em Entregas). A etiqueta pelo painel vale para PAC, SEDEX e as transportadoras: o pedido guarda o serviço escolhido (`orders.shipping_service`, migração 0042) e, quando a transportadora tem agências na cidade do remetente, a tela da etiqueta pede a **agência de postagem** depois do primeiro **Ver preço**. Pedidos feitos antes da migração por transportadora seguem com o rastreio colado à mão ou **Tabela por estado** (estados marcados com valor e prazo opcional). Só uma das duas pode ficar ativa.

Com a entrega local e a nacional ligadas, quem mora num bairro da lista vê as duas opções; nos outros endereços, o frete sai pelo CEP. Sem entrega nacional, o CEP é opcional e só os bairros da lista recebem. Pelo menos uma forma precisa ficar ligada. Lojas antigas que usavam "Entrega local" como forma única passam a ter a entrega local ligada e a nacional em Nenhuma.

O código separa as opções nacionais (`kind: 'national'`) para facilitar a entrada de outras transportadoras no futuro.

**Status por tipo de entrega**:

- Correios: pago → etiqueta → enviado (o rastreio é obrigatório).
- Tabela por estado: o rastreio é opcional.
- Local: **Saiu para entrega** → **Entregue**.
- Retirada: **Pronto para retirar** → **Retirado**.

Em Pedidos, o chip **Pagos sem etiqueta** mostra os pedidos dos Correios que ainda esperam etiqueta.

## Modelo da loja (só suporte)

O **Modelo visual** (Padrão, Moda e Vestuário, Joias e Acessórios, Eletroeletrônicos) fica em **Controle › Modelo**, junto do plano: o botão **Trocar** abre a lista de modelos, que cresce quando entrarem modelos novos. Ele só aparece para quem entra com a chave de suporte (agência). Para o proprietário a aba não existe e o servidor recusa a troca.

## Modelo da loja: Eletroeletrônicos

Em **Controle › Modelo › Modelo visual › Trocar**, a opção **Eletroeletrônicos** parte do Padrão e muda o visual da loja inteira (estilos em `src/styles/electro.css`, cores em `theme.css`, variáveis `--electro-*`):

- **Topo escuro** com a logo à esquerda, **busca larga** no centro (no celular vira a lupa) e as categorias numa linha embaixo.
- **Banner dividido**: com "Mostrar texto" ligado no destaque, o texto (chamada, título, frase e botão) fica à esquerda no fundo escuro e a foto do produto à direita; no celular o texto vem em cima.
- **Cartões** com fundo cinza, foto em branco, **marca** pequena acima do nome, etiquetas arredondadas e preço grande.
- **Faixas de preço em botões** (Extras › Blocos), sem foto.
- **Produto**: as 4 primeiras linhas da ficha técnica em destaque ao lado da compra; a aba Especificações vem primeiro e aberta; variações (voltagem, cor) em botões arredondados. O editor sugere Modelo, Voltagem, Potência, Garantia, Conectividade, Bateria…

Funções novas que valem para **todos os modelos** (tudo desligado ou vazio por padrão; migração `0043_electronics_blocks.sql`):

- **Marca do produto** (Editor › Especificações): aparece acima do nome no cartão e na página, entra na ficha técnica e na busca, e vai junto ao duplicar.
- **Aviso com término** (Extras › Avisos › Termina em, horário de Brasília): mostra a contagem regressiva (dias, horas, minutos, segundos) e o aviso sai sozinho da faixa quando termina.
- **Como comprar** (Extras › Blocos): até 6 passos com ícone, título e frase.
- **Depoimentos** (Extras › Blocos): nome, detalhe (produto · cidade), texto e estrelas; em **Ajustes**, título e uma nota geral opcional (ex.: "9,2/10 · média no Reclame Aqui"). Use só avaliações reais.
- **Perguntas frequentes** (Extras › Blocos): pergunta e resposta, uma pode ficar **em destaque** num cartão ao lado; em **Ajustes**, título e o botão "Chamar no WhatsApp". As perguntas também vão para o Google (dados estruturados FAQPage).

Cada bloco tem botão liga/desliga por item, Ordenar (arrastar) e editar/excluir no menu ⋯, e só aparece na página inicial com pelo menos um item ligado.

## Modelo da loja: Moda e Vestuário

Em **Controle › Modelo › Modelo visual**, a opção **Moda e Vestuário** usa o estilo da Bendito Seja: topo escuro com a logo no centro, banner largo e rodapé escuro (os do Padrão), mais detalhes de loja de roupa na página do produto: tamanhos e cores em botões maiores e o botão da Shopee em linha própria. Estilos em `src/styles/fashion.css`; as cores vêm de `theme.css`.

**Cartões de promoção** (todos os modelos): em **Extras › Destaques**, "Onde aparece: Cartão de promoção" mostra a arte inteira, sem corte, na seção **Promoções**, logo abaixo do banner. Serve para artes quadradas ou 4:3 que cortariam no banner largo. O clique leva ao produto vinculado ou à coleção.

## Modelo da loja: Joias e Acessórios

Em **Controle › Modelo › Modelo visual**, escolha **Padrão** ou **Joias e Acessórios** (desligado por padrão, vale em todos os planos). O Joias e Acessórios, feito a partir do Tierra, vale para a loja inteira:

- **Topo:** faixa de avisos em cima, busca à esquerda, logo no centro, conta, favoritos e sacola à direita, e o menu com as categorias principais embaixo (no celular, menu e busca nos ícones).
- **Página inicial:** banner, categorias em círculo (as marcadas como destaque), **Lançamentos** (as 4 peças mais novas), bloco Sobre, Destaques, Ofertas, faixas de preço, a coleção com filtros, vantagens e novidades.
- **Rodapé em colunas:** logo, frase e contatos; Categorias; Atendimento (Páginas) e Loja. No celular, as colunas viram sanfona.
- Produto, sacola, conta e checkout continuam os mesmos, com títulos em serifa e botões retos.
- **Cores** em `src/styles/theme.css`, nas variáveis `--jewel-*` (topo, faixa de avisos, dourado, fundo suave, rodapé). `--jewel-logo-filter` e `--jewel-foot-logo-filter` deixam a logo branca sobre fundo escuro (`brightness(0) invert(1)`). Estilos em `src/styles/jewelry.css`.

## Modelos de vitrine

Modelos para mostrar a clientes ficam em `/modelos/...`, fora do menu, sem indexação (`noindex`) e sem usar o tema nem os dados da loja:

- **`/modelos/joias`**: Tierra Atelier, joalheria fina em dourado. Faixa de avisos, topo com logo centralizada e categorias, banner em carrossel, categorias em círculos, Lançamentos, bloco Sobre, Mais desejados, presentes por valor, vantagens, novidades e rodapé.
  - Ligado ao painel (`src/templates/joias/live.ts`): Avisos, Destaques, categorias em destaque com foto, produtos (material, etiqueta, parcelas), Blocos e Páginas. Cada seção que a loja ainda não preencheu usa o exemplo.
  - `/modelos/joias/?exemplo=1` mostra só o exemplo (dados em `src/templates/joias/data.ts`, ilustrações SVG em `art.ts`).

## Destaques e banner

O banner da página inicial é feito em **Extras › Destaques** (Aparência guarda só a logo):

- **Texto sobre o banner** (opcional, por destaque): chamada, frase, texto do botão e cor do texto (escuro ou claro). No computador o texto fica sobre a imagem, à esquerda; no celular, logo abaixo dela.
- **Vídeo no banner** (opcional): MP4 de até 20 MB, curto e sem som. Roda em loop por cima da imagem, que aparece enquanto ele carrega e continua no lugar com "reduzir movimento". O vídeo só baixa e toca quando o banner está na tela.
- Destaque **com imagem** vira banner. Cada um tem imagem para computador (panorâmica, como 1920 × 800 px) e, opcional, para celular (3:2, como 1536 × 1024 px); sem a de celular, usa a de computador. Com produto vinculado, o clique leva ao produto.
- Nenhum destaque com imagem: sem banner. Um: banner fixo. Dois ou mais: carrossel que troca a cada 6,5 s, com bolinhas, arrastar no celular e pausa ao passar o mouse, focar ou tocar. Só a primeira imagem carrega na hora.
- Destaque **só com produto** aparece como cartão na faixa **Destaques**, abaixo do banner.
- A imagem do primeiro destaque também é a imagem de compartilhamento (quando a Otimização não define outra).
- A migração `0031` transforma o banner antigo no destaque **Banner principal**.

## Avisos

Em **Extras › Avisos** ficam as frases da faixa logo abaixo da barra superior (ex.: "Frete grátis acima de R$ 199"), em todos os planos. Cada aviso tem texto (até 120 caracteres), link opcional (página da loja começando com `/` ou endereço `https`), posição e switch para ligar e desligar. Um aviso fica fixo; mais de um se alternam a cada 4,5 s, com setas pequenas e pausa ao passar o mouse ou tocar.

Com "reduzir movimento" ativo no aparelho, nem o carrossel nem os avisos trocam sozinhos.

## Blocos da página inicial

Em **Extras › Blocos**, todos desligados até a loja preencher:

- **Vantagens**: ícone, título (até 60) e frase (até 160) — frete, parcelas, troca, garantia… Cada uma tem switch; **Ordenar** muda a ordem. O seletor **Faixa | Cartões** escolhe o estilo: faixa com ícones ou cartões grandes de fundo claro, título na cor da marca, frase centralizada e um enfeite embaixo (Brilho, Lua, Diamante, Coração, Folha…). No celular os cartões ficam empilhados.
- **Presentes por valor** (título editável em **Renomear**): faixas como "Até R$ 300" com foto opcional. O clique abre a coleção filtrada por preço (`/?preco=0-300`, `/?preco=1000-`), com o filtro em chip removível.
- **Sobre a loja**: chamada, título, texto, botão com link e foto ou vídeo (MP4 até 20 MB, sem som e em loop, com a foto como capa). Aparece só com o switch ligado.
- **Cadastro de novidades** (Vitrine e Loja): campo de e-mail na página inicial. Cada e-mail vira um lead em **Vendas › Clientes** (sem repetir), com proteção contra robôs e limite de tentativas.

Para lojas que vendem serviço (como a própria EZER), três blocos a mais, em todos os planos e modelos (migração `0046_site_blocks.sql`):

- **Portfólio** (título e frase em **Ajustes**): trabalhos reais com nome, link `https://`, detalhe (ex.: "Ezer Moda · Loja"), foto da tela e depoimento com autor. Até 24, com switch e **Ordenar**.
- **Planos**: até 4 cartões lado a lado com nome, frase, preço e mensalidade (texto livre, ex.: "R$ 1.290" e "+ R$ 119/mês"), até 10 itens do que inclui, botão com link (da loja ou `https://`) e um plano em destaque ("Mais escolhido").
- **Contato**: formulário curto com nome, WhatsApp com DDD, interesse (opções opcionais, até 6) e mensagem opcional. Não pede e-mail. Cada envio vira um lead em **Vendas › Clientes**, com o interesse e a mensagem nas anotações, proteção contra robôs e limite de tentativas. No plano Catálogo, a tela Clientes aparece quando o Contato está ligado. O e-mail do lead passou a ser opcional (continua único quando informado).

Na página inicial a ordem é: Sobre, Portfólio, Como comprar, Planos, Depoimentos, Perguntas frequentes, Contato, Vantagens e Novidades.

## Vitrine: opções de exibição

Tudo desligado por padrão e disponível em todos os planos:

- **Categorias em círculo** (Vitrine › Categorias): as categorias em destaque aparecem em círculos com foto na página inicial. Desligado, só com o nome. A foto é escolhida no pop-up de cada categoria (Biblioteca ou envio).
- **Material** do produto (ex.: "Ouro amarelo 18k"): campo no editor; aparece no cartão e na página do produto.
- **Etiqueta**: uma tag marcada como **Mostrar como etiqueta** aparece sobre a foto do cartão (até duas, na ordem das tags).
- **Parcelas no cartão** (Configurações › Aparência): máximo de parcelas sem juros e parcela mínima opcional. O cartão e o produto mostram "6x de R$ 21,65 sem juros". Confira se o checkout usa o mesmo parcelamento.
- **Botão flutuante do WhatsApp** (Configurações › Aparência): botão verde no canto da tela em todas as páginas. Precisa do WhatsApp em Dados › Contatos e redes.
- **Selo Site seguro** (Configurações › Aparência): selo "Site seguro · Conexão protegida · SSL" no rodapé, nas cores da loja (sem selo do Google).
- **Desconto em % no cartão** (Configurações › Aparência, desligado): produtos com preço promocional mostram a etiqueta "-20%" na foto.
- **Você também pode gostar** (Configurações › Aparência, desligado): na página do produto, 4 produtos da mesma categoria (depois das categorias irmãs e dos mais recentes).
- **Fotos nos círculos de categoria**: cada categoria usa a foto escolhida em Catálogo › Categorias; sem foto, aparece a inicial.
- **Por modelo, sem configurar nada**: Moda mostra os tamanhos com estoque no cartão, fotos em retrato 3:4, banner mais alto e as vantagens numa faixa corrida abaixo do banner. Eletro mostra até 3 especificações no cartão, a faixa **Marcas** (busca pela marca) e **Ofertas relâmpago** com contagem quando há aviso com data de término. Joias tira o botão de sacola do cartão (a compra fica na página da peça) e dá zoom suave na foto.
- **Compre junto** (Aparência, desligado): na página do produto, sugere uma peça com estoque de outra categoria (de preferência do mesmo ramo e em destaque), mostra o total dos dois e adiciona a segunda peça pela compra rápida.
- **Embalagem para presente** (Aparência, desligado): aviso "Toda peça vai embalada e pronta para presentear" na página do produto.
- **Topo claro** (Aparência, desligado): topo branco em vez de escuro (o modelo Joias já é claro). Use uma logo escura ou colorida.
- **Coleções** (Vitrine › Categorias e tags, em cada tag): escolha "Na página inicial": *Cartão de coleção* (foto grande com link para a tag; aparece como "Compre por estilo" na Moda e "Coleções" nos outros modelos, até 6) ou *Compre o look* (a primeira tag assim: foto grande e até 3 produtos dela). Precisa de foto; tags sem produto publicado não aparecem. Migração `0044_collections.sql`.
- **Eletro, na página do produto**: detalhes em abas (Especificações, Descrição, Trocas e garantia; sem JavaScript viram seções que abrem e fecham) e **Compare com**: este produto e até 2 da mesma categoria lado a lado, com preço, marca e as especificações deste produto.
- **Desconto no Pix**: ainda não. Com Mercado Pago, Asaas ou InfinitePay o comprador escolhe o Pix dentro da página do banco, e a loja não consegue garantir o preço menor; mostrar um preço que o checkout não cobra seria enganoso.
- **Favoritos** (Configurações › Aparência): coração no cartão e no produto, ícone com contador no topo e a página `/favoritos/`. Sem login, a lista fica num cookie do aparelho (até 60 peças, por um ano). Na Loja, com login, fica na conta (**Minha conta › Favoritos**), e ao entrar o que estava no aparelho passa para a conta.

## Páginas

Em **Configurações › Páginas** a loja cria páginas próprias (Trocas e devoluções, Guia de tamanhos, Cuidados com as peças…), em `/pagina/<endereço>/`. Cada página ligada vira um link no rodapé, na ordem do **Ordenar**. O texto é simples: linha em branco separa parágrafos, `## ` no começo da linha vira subtítulo e linhas com `- ` viram lista.

No pop-up de cada página, **Coluna do rodapé** escolhe em qual das duas colunas ela aparece. **Colunas do rodapé** dá nome às duas (padrão "Atendimento" e "Informações"; ex.: "Links úteis" e "Informações").

### Rodapé (modelo Joias e Acessórios)

- Ícones das redes maiores e sem círculo, na cor da marca. Redes: Instagram, Facebook, TikTok, YouTube, Pinterest e Shopee (Dados › Contatos e redes).
- **Entre em contato**: telefone (do WhatsApp, por extenso), e-mail e **Endereço da loja** (campo opcional em Contatos e redes; com o link do Maps, o endereço abre o mapa).
- **Rastreie seu pedido** na coluna Loja, quando há conta de cliente e pedidos (abre Minha conta › Meus pedidos).
- No modelo Padrão, o endereço e o selo aparecem centralizados no rodapé.

## Conteúdo do produto

O editor do produto tem as abas **Básico | Descrição | Especificações | Mais**:

- **Básico**: nome, preços, situação, categoria, tags e **Descrição curta** (até 200), que aparece logo abaixo do preço e serve de descrição no Google quando o SEO está vazio.
- **Descrição**: texto longo (até 8 mil) com os botões **N** (negrito), **Subtítulo** e **• Lista**. Na loja: `**texto**` vira negrito, `## ` subtítulo, `- ` lista.
- **Especificações**: Material e até 20 linhas nome/valor (sugestões conforme o modelo: Banho, Pedra, Fecho… em joias; Tecido, Modelagem… em moda). Aparecem em tabela.
- **Mais**: **Medidas e tamanhos** (texto e imagem da Biblioteca, ex.: tabela de medidas), **Cuidados**, **Trocas e garantia** e **Peso e embalagem** (g e cm, usados na cotação do Melhor Envio; em branco, vale a embalagem padrão da loja).

### Preço por variação e mensalidade

Opcionais e vazios por padrão (migração `0045_variant_prices.sql`):

- **Preço desta variação**: em branco, vale o preço do produto. Com preços diferentes, o cartão mostra "a partir de" o menor e a página do produto troca o preço ao escolher a variação. O checkout cobra o preço da variação.
- **Mensalidade** (no produto ou na variação): para quem vende serviço com planos. Aparece como "+ R$ 119,00/mês" no cartão, no produto, na sacola, no pedido e na mensagem do WhatsApp, com o total "Mensalidade: … (cobrada à parte)". **Não entra no total nem no checkout.** Fica gravada em `order_items.monthly_cents` no pedido. Com o Asaas, a loja pode criar a assinatura mensal sozinha (veja **Mensalidade automática pelo Asaas**, abaixo); sem isso, a cobrança mensal é feita fora da loja.

Na página do produto, abaixo da compra, as seções abrem e fecham: Descrição do produto (aberta), Especificações, Medidas e tamanhos, Cuidados e Trocas e garantia. Seções vazias não aparecem. **Trocas e garantia** em branco usa o texto padrão da loja, definido em **Configurações › Dados › Textos dos produtos**. **Duplicar** copia todo o conteúdo.

### Tamanho e Tipo na variação, e preço promocional na variação

Cada variação tem **Cor**, **Tamanho** e **Tipo** (planos, modelos, voltagens…); Tamanho e Tipo são campos separados e cada variação precisa de pelo menos um dos dois (migração `0051_variant_kind.sql`, que recria a tabela `variants` com a coluna `kind` e mantém pedidos e estoque; os produtos que estavam em "Variações por Tipo" das migrações `0049`/`0050` passam o texto para Tipo).
- **Tipo (opcional)** junto do preço do produto: é o tipo da **principal** (a primeira variação), que usa o preço normal, o promocional e a mensalidade do produto; a lista **Variações** mostra só as outras.
- O tamanho é gravado em maiúsculas; o tipo, como foi escrito.
- **Preço promocional desta variação**: cobrado no lugar do preço da variação, que aparece riscado. Exige o preço normal da variação e precisa ser menor que ele.
- No site, cada grupo (Tamanho, Tipo) só aparece se houver opção preenchida. Com Tipo, as opções seguem a ordem cadastrada (a principal já vem marcada) e a cor some quando há uma cor só; a sacola e o WhatsApp mostram o tipo (ex.: "Catálogo"), e o pedido guarda tamanho e tipo juntos.
- A caixa **Produto digital** marca o produto sem entrega: se a sacola tiver só produtos assim, o checkout não pede endereço nem frete e o site mostra "Disponível".

### Página inicial como site

Atalho para o painel da agência (opcional): com a variável `AGENCY_ADMIN_URL` (https) no Worker, o menu do painel ganha **EZER Admin**. Sem ela, nada aparece; as lojas dos clientes não a usam. A Ezer Loja já a tem em `wrangler.ezerloja.jsonc`.

Para quem vende serviço (por exemplo, a própria agência vendendo modelos de loja). Desligada por padrão, em **Configurações › Aparência › Página inicial como site** (`integration_settings.site_home`, migração `0048_site_home.sql`). Ligada, a página inicial (sem busca nem filtros) troca a coleção por:

1. **Abertura**: chamada opcional, título, texto, botão principal (link da loja, como `/#contato`, ou https) e segundo botão que leva aos produtos;
2. **Serviços**: até 3 cartões numerados (opcionais);
3. **Produtos** (`#modelos`): cada produto publicado em cartão grande com foto, resumo, "a partir de" + mensalidade, **Escolher** (página do produto e checkout) e **Ver demonstração** (campo **Link de demonstração** no editor do produto, só https);
4. os blocos de Extras: Vantagens, Portfólio, Como funciona (`#como-funciona`), Planos, Depoimentos, Perguntas (`#perguntas`) e Contato.

O menu (hambúrguer e, no modelo Joias, a faixa do computador) passa a levar às seções que têm conteúdo; categorias, destaques, ofertas e a faixa de avisos somem. Busca, página do produto, sacola e checkout continuam iguais. A prévia dos modelos (`?modelo=`) ignora a opção.

Visual de site (não de catálogo): fundo branco, topo e rodapé pretos, títulos em fonte sem serifa e os produtos como telas de site (moldura de navegador, preço "a partir de" e mensalidade, **Escolher** e **Ver demonstração**). A abertura mostra a tela do primeiro produto com foto. Os blocos de Extras (vantagens, portfólio, como funciona, planos, perguntas e contato) seguem a mesma paleta. Em **Editar** também: **Destaques curtos** (até 4 frases de até 40 letras, embaixo dos botões) e **Cor dos detalhes** (a cor da loja ou Neon, o degradê do logo EZER). Estilos em `src/styles/site.css`.

### Produto sem entrega (serviço ou digital)

Opção desligada por padrão no editor do produto: **Serviço ou produto digital (sem entrega)** (`products.no_delivery`, migração `0047_service_checkout.sql`). Quando **todos** os itens da sacola são assim, o checkout troca "Entrega" por **Seus dados**: pede só nome e contato (quem compra sem conta), não pede endereço nem calcula frete, e o pedido fica com frete zero, "Sem entrega" e `orders.no_delivery = 1`. Com um item que tem entrega, vale o checkout normal. No painel, o pedido segue **Iniciar o trabalho** (Em andamento) e **Marcar como entregue**, sem rastreio.

### Mensalidade automática pelo Asaas

Desligada por padrão, em **Integrações › Asaas › Mensalidade automática** (aparece depois de conectar o Asaas). Ligada, quando um pedido pago no Asaas e com mensalidade é marcado como **entregue** (para serviços, o dia em que a loja do cliente vai ao ar), a loja:

1. busca o cliente do Asaas da cobrança do pedido (`GET /v3/payments/{id}`, ou a primeira parcela no parcelado);
2. cria a assinatura (`POST /v3/subscriptions`, `cycle: MONTHLY`, `billingType: UNDEFINED`, valor = soma de `quantidade × mensalidade` dos itens, primeiro vencimento em **Dias até a primeira mensalidade**, padrão 30, contados da entrega no horário de Brasília);
3. guarda só o código da assinatura em `orders.subscription_id`. Os dados do comprador ficam no Asaas.

As cobranças do mês o Asaas gera e envia sozinho; elas não mexem nos pedidos (o aviso com `subscription` é ignorado). Uma marca no pedido impede criar duas assinaturas; se o Asaas recusar, o pedido continua entregue e o detalhe mostra **Criar mensalidade** para tentar de novo (uma tentativa interrompida libera depois de 10 minutos). Cancelar ou mudar a assinatura é feito no próprio Asaas. Com a opção ligada e o Asaas em uso, a sacola e o checkout explicam a mensalidade como "cobrada todo mês pelo Asaas, a partir da entrega" (senão, "cobrada à parte").

### Parcelas no Asaas

O checkout do Asaas oferece o cartão parcelado com o mesmo número de **Vitrine › Parcelas**, limitado a 12x (vale para todas as bandeiras). Sem parcelas ligadas, fica só à vista. No parcelado, cada parcela tem o próprio valor: a loja soma todas (`GET /v3/installments/{id}/payments`) e confere com o total do pedido antes de marcar como pago; o pedido guarda `asaas:parcelado:{id}` como pagamento. Antes de vender, faça uma compra parcelada no modo teste.

## Cupons

Os cupons ficam em **Extras › Cupons** e valem na Vitrine e na Loja:

- **Tipo**: com código (o comprador digita na sacola) ou automático (aparece sozinho na sacola).
- **Desconto**: em %, em R$ ou **por quantidade** (preço fechado por faixa, como 3 peças por R$ 180,00 e 4 por R$ 225,00).
- **Opcionais**: quantidade liberada (por exemplo, 15), data de validade, compra mínima, mínimo de peças (no % e no R$) e **Vale para** (toda a loja, uma categoria com as subcategorias, ou uma tag). Com "Vale para", só essas peças contam e recebem o desconto.

No desconto por quantidade, as peças mais caras entram nas faixas e as faixas se somam (7 peças = 4 + 3); o que sobra fica com o preço normal. Se faltam peças para um automático, a sacola avisa ("Falta 1 peça para a promoção…").
- **Pausar e retomar** a qualquer momento.

Vale um cupom por pedido. Se o código digitado der menos desconto que o automático, a sacola mantém o automático e avisa o comprador. Quando um cupom automático tem compra mínima, a sacola mostra quanto falta para alcançá-la ("Faltam R$ X…").

O uso é reservado quando o pedido é criado, confirmado quando o pedido é pago e devolvido se o pedido for cancelado. O painel mostra, por exemplo, "8 de 15 usados". Triggers do D1 fazem esse controle, e um cupom esgotado, vencido ou pausado é recusado na criação do pedido. Um cupom que já foi usado não pode ser excluído, só pausado. Não há cupom de frete: o frete grátis fica em **Entregas › Frete grátis**, a partir de um valor (por exemplo, R$ 299,00), para todas as entregas, só a local ou só a de outras cidades. Ele olha a soma dos produtos já com o cupom; a sacola mostra quanto falta ("Faltam R$ X para o frete grátis") e, no checkout, a entrega sai por R$ 0,00. A retirada já é grátis.

## Recursos do painel

- **Fotos otimizadas automaticamente.** O navegador reduz cada foto para até 1800 px, converte para WebP e gera uma miniatura de até 800 px antes de enviar. Uma foto de 10 MB do celular costuma virar algumas centenas de KB. A vitrine usa a miniatura nas listas e a foto completa só quando precisa. As fotos são entregues com ETag: o navegador reaproveita a cópia e a loja continua conferindo a publicação a cada visita. Fotos enviadas antes dessa mudança continuam funcionando, sem miniatura.
- **Envio de várias fotos.** A Mídia aceita até 12 imagens por vez. Os quadros de fotos do produto e da biblioteca aceitam arrastar e soltar, e os envios mostram uma barra de progresso.
- **Duplicar produto.** No editor, **Duplicar este produto** abre uma cópia em rascunho com fotos, preços, categoria, tags, cores e tamanhos. SKU e estoque ficam em branco, porque o SKU é único na loja. O vídeo não é copiado.
- **Observação na peça.** A página de cada produto tem um campo opcional **Observação**, que a cliente pode deixar em branco. O texto aparece na sacola, no resumo do checkout, em **Pedidos** e no histórico da conta. Duas unidades da mesma peça com observações diferentes viram linhas separadas e dividem o mesmo saldo. Para desligar o campo, use `"notes": false` em `loja.config.json`. Se uma loja precisar de algo mais específico, como nome para gravar, ajuste só nela.
- **Checklist de lançamento** no Painel, com link para cada tela e itens conforme o plano.

## Desenvolvimento local

Use Node.js 24.12 ou superior da linha 24 e npm. Os recursos locais de D1 e R2 usam a pasta ignorada `.wrangler/`. Execute na raiz do projeto.

```sh
npm ci
npm run db:local
npm run types
npm run admin:key -- admin@example.com --local
npm run dev
```

Substitua o e-mail de exemplo pelo login local desejado. O comando de geração cria uma chave aleatória de 32 bytes e a exibe uma única vez. Guarde-a no gerenciador de senhas. O modo local grava em `.dev.vars` apenas o verificador do par e-mail e chave. Execute esse comando uma vez por ambiente, em terminal privado.

Abra `http://127.0.0.1:4321/admin/` e use o e-mail e a chave. O servidor funciona em loopback. Para trocar a chave local perdida, remova somente a linha ADMIN_VERIFIER de `.dev.vars`, repita a geração e reinicie o servidor.

| Caminho | Comportamento |
| --- | --- |
| `/` | Vitrine, busca, ordenação e filtros por cor e tamanho |
| `/produto/<id>/` | Produto ativo, fotos ampliáveis e escolha da variação |
| `/fotos/<id>` | Foto vinculada a pelo menos um produto ativo, com verificação no D1 |
| `/carrinho/` | Sacola com subtotal calculado no servidor |
| `/checkout/` | Endereço, frete, resumo e detalhe do pedido |
| `/api/webhooks/infinitepay` | Recebe notificações de pagamento e confirma a transação na InfinitePay |
| `/api/webhooks/asaas` | Recebe os avisos do Asaas (token no cabeçalho `asaas-access-token`) e confirma consultando a cobrança |
| `/api/webhooks/mercado-pago` | Recebe os avisos assinados do Mercado Pago e consulta o pagamento |
| `/versao.json` | `{"app":"loja-base","version":"…"}` (versão do package.json), sem dados da loja; usado pelo EZER Admin para ver se a loja está no ar e atualizada |
| `/conta/` | Cadastro, acesso, recuperação, perfil, endereços e histórico de pedidos |
| `/api/sacola` | Alterações por POST com verificação de origem e estoque |
| `/admin/` | Painel após login, ou 404 se o verificador não estiver configurado |
| `/admin/media/<id>` | Imagem privada no R2, acessível com sessão válida |
| `/api/health` | 200 se as tabelas e o binding R2 existirem, 503 caso contrário |

## Operação

- **Biblioteca** recebe JPG, PNG e WebP. O painel otimiza as fotos antes do envio; o servidor ainda recusa arquivos acima de 5 MB, o que só acontece sem JavaScript. A verificação confere assinatura e tipo declarado. Somente as fotos associadas a produtos ativos têm uma URL pública. O bucket continua privado.
- **Produtos** permite criar e editar nome, preço, descrição, foto de capa, até oito fotos adicionais, situação e variações. O SKU é único em toda a loja. Cada produto aceita até 50 variações. Ativo publica imediatamente, inclusive se o produto estiver esgotado. Use Rascunho ou Arquivado para ocultar a peça, mantendo seu histórico.
- **Estoque** registra entradas e saídas por SKU com motivo e exibe as 12 movimentações mais recentes. O saldo inicial é informado ao criar a variação. Produtos arquivados ficam fora dos saldos e alertas da visão geral.
- **Configurações** altera nome, frase, Instagram e limite do alerta por variação. O limite inicial é de 3 unidades.
- **Painel** mostra quantidades do catálogo e do estoque. A página pública permanece com indexação desativada até o lançamento.

## Vitrine e sacola

O banner da cliente é cadastrado em **Extras › Destaques**; `src/brand/banner.svg` só é usado como imagem de compartilhamento quando não há destaque com imagem. As fotos, quantidades e preços do catálogo devem ser cadastrados no painel. A instalação começa com a coleção vazia. Nenhum dado fictício acompanha as migrações.

Para abastecer a vitrine, envie as fotos em Biblioteca, selecione a capa e as fotos adicionais no produto e confira os saldos por SKU. Salve como Ativo. Os filtros de estoque exigem que a cor e o tamanho estejam disponíveis juntos na mesma variação.

A sacola abre em pop-up lateral pelo ícone do topo e logo depois de adicionar uma peça (compra rápida ou página do produto), com quantidade, remover, subtotal e **Finalizar compra** (no Catálogo, **Ver sacola e enviar**, que leva ao envio pelo WhatsApp). A página `/carrinho/` continua com cupom e envio; sem JavaScript, o ícone leva direto para ela.

Para visitantes, a sacola usa um cookie HTTP-only por até 30 dias, com os códigos das variações e quantidades. Aceita até 50 variações distintas. O servidor reconsulta as peças publicadas no D1 e calcula o subtotal em centavos. Ao abrir a sacola, o sistema remove itens indisponíveis e limita quantidades ao saldo existente. Adicionar à sacola não reserva nem desconta o estoque. O checkout revalida preços e estoque ao criar o pedido.

## Área do cliente

Aplique a migração `0004_customers.sql` junto com as anteriores. O cadastro solicita nome, e-mail e senha de 12 a 128 caracteres. O telefone é opcional. O endereço de e-mail identifica a conta e ainda não passa por confirmação de titularidade. A sessão do comprador dura sete dias e é independente do acesso ao painel.

Ao criar a conta ou entrar, o servidor combina os itens de visitante com a sacola salva no D1, respeitando os saldos e o limite de variações. Sair limpa os cookies de acesso do comprador e da sacola local. Os itens da conta ficam disponíveis no próximo login.

O cliente pode editar nome e telefone, incluir vários endereços e escolher o principal. O histórico mostra somente os pedidos e os itens vinculados ao comprador. A lista começa vazia e é preenchida quando a conta cria pedidos pelo checkout.

### Recuperação de senha

Não existe código de recuperação. A nova senha é sempre criada por um **link de uso único**:

- **Por e-mail (Resend)**: em **Esqueci minha senha**, o comprador informa o e-mail e recebe um link válido por 15 minutos. Só aparece quando a loja (plano Loja) conectou o próprio Resend em **Recursos › Integrações** (veja abaixo).
- **Pela loja**: em **Vendas › Clientes**, abra o contato e clique em **Gerar link de nova senha**. O link vale 24 horas; copie a mensagem e envie pelo WhatsApp. Sem Resend, a tela de recuperação orienta o comprador a falar com a loja.

Toda troca de senha encerra as sessões abertas e invalida links pendentes. O banco guarda apenas hashes da senha e dos links. A senha usa PBKDF2-SHA256 com 20 mil repetições (cerca de 3 ms), dimensionado para o limite de 10 ms de CPU do plano gratuito do Workers; o número de repetições fica gravado em cada hash.

### E-mail da loja (Resend)

Há dois usos do Resend, separados:

- **Resend central (do suporte)**, só para recuperar a senha do **painel**, em todos os planos. Configure no Worker os segredos `PANEL_RESEND_KEY` e `PANEL_MAIL_FROM` (por exemplo, `avisos@seudominio.com.br`). Nunca é usado para marketing. Sem ele, o painel usa o Resend da loja, se houver; sem nenhum, "Esqueci minha senha" fica oculto e o suporte gera um novo convite.
- **Resend da loja** (opcional, plano Loja), para os e-mails aos compradores. Cada loja usa a **própria conta gratuita** e o **próprio domínio** (3.000 e-mails por mês, até 100 por dia). A cliente configura sozinha, em **Recursos › Integrações**:

1. Criar a conta em resend.com e, em *Domains*, adicionar o domínio da loja. Copiar os registros DNS para o Cloudflare e aguardar *Verified*.
2. Em *API Keys*, criar uma chave com permissão *Sending access*, restrita ao domínio.
3. No painel, colar a chave, informar o remetente (ex.: `nao-responda@dominiodaloja.com.br`) e clicar em **Salvar e enviar teste**.

A chave fica criptografada no D1 com `INTEGRATION_ENCRYPTION_KEY`, como as chaves de pagamento. Para trocar de conta, cole outra chave; para desconectar, use **Remover chave**.

## Verificação

```sh
npm run verify
npm run preview
```

A verificação executa os testes do Node com SQLite em memória, gera os tipos dos bindings, verifica o TypeScript e compila. O preview compilado usa a configuração de `dist/server/`. Sem o segredo nesse ambiente, o painel deve retornar 404. Para testar o login normalmente use o servidor de desenvolvimento.

Confira também no navegador se uma variação com saldo 2 recusa a saída de 3 unidades. Abra o mesmo produto em duas abas, altere uma delas e confirme que salvar a versão antiga apresenta um aviso. Ao sair, a URL privada da foto deve deixar de funcionar.

## Configuração para publicação futura

O projeto não provisiona recursos remotos durante os testes. Os nomes do Worker, do D1 (DB) e do R2 (MEDIA) ficam em `wrangler.jsonc` e são preenchidos por `npm run nova-loja`. As sessões do painel e dos clientes são armazenadas no D1. A sessão administrativa tem validade de oito horas.

1. Confirme a conta Cloudflare, associe os recursos e o ID correto do D1 e aplique as migrações ao banco de destino antes de servir a página.
2. Gere a **chave geral** (só sua, de suporte) em um terminal privado com `npm run admin:key -- seu-email`, omitindo a opção local.
3. Cadastre apenas o verificador como segredo ADMIN_VERIFIER no Worker correto. Não registre valores no GitHub, em logs ou em variáveis públicas. A chave geral não é entregue à cliente.
4. Verifique o acesso por HTTPS, a saída da conta, o bloqueio sem credencial e as imagens no bucket de destino. A troca do verificador invalida as sessões vinculadas à chave anterior.
5. Entre com a chave geral e gere o convite da cliente em **Controle › Acesso** (veja abaixo). No plano Loja, peça para ela conectar o Resend da loja em **Recursos › Integrações**.

### Acessos ao painel

- **Chave geral** (`ADMIN_VERIFIER`): só sua. Entre com o e-mail e a chave no campo Senha. É a única que vê **Configurações › Acessos**. Sem ela configurada, `/admin` responde 404.
- **Convite para a cliente**: em Acessos, toque em **+ Novo acesso** e informe nome, e-mail e, se quiser, a validade do acesso (sem prazo, 7, 30, 90 dias, 1 ano ou até uma data). O pop-up mostra **uma vez** um link de convite que vale **24 horas e funciona uma única vez**, com **Copiar** e **WhatsApp**. A cliente abre o link, cria a própria senha (12 a 128 caracteres) e já entra. Ninguém vê a senha.
- Quem entra por convite usa o painel normalmente, inclusive Recursos › Integrações, mas não vê nem abre a área Controle.
- **Esqueci minha senha** (no login): com o Resend conectado, a cliente recebe um link de 15 minutos por e-mail.
- **Renovar link** (no menu ⋯, restaura o acesso): gera um novo link de 24 horas para o mesmo e-mail. A senha antiga deixa de valer e as sessões abertas caem na hora. Use quando a cliente perder a senha sem e-mail configurado ou quando o convite vencer. Dá para manter ou mudar a validade.
- **Revogar** apaga o acesso e encerra as sessões na hora. Ao vencer a validade, o login e as sessões param de valer sozinhos.
- Até 10 acessos por loja; a lista mostra o status do convite e o último acesso.
- Sessões duram 8 horas. Login, convite e "Esqueci minha senha" somam até 8 tentativas a cada 10 minutos por IP.

O login administrativo aceita até oito tentativas por endereço IP em uma janela de dez minutos. Não copie dados, credenciais ou imagens de uma cliente para outra.

## Checkout e pedidos

Os pedidos têm número curto e em sequência: o primeiro é **1001**, depois 1002, 1003… (no painel aparecem como #1001). O contador só avança quando o pedido é gravado, então uma tentativa recusada não pula número. Pedidos antigos mantêm o número longo que já foi enviado ao comprador.

A migração `0005_checkout.sql` acrescenta cotações, reservas e histórico de pedidos. O comprador precisa entrar na conta para finalizar a compra. A cotação é válida por 10 minutos. A criação do pedido reserva os itens por 30 minutos e limpa a sacola correspondente. A migração `0007_infinitepay.sql` registra o provedor de cada pedido. O link da InfinitePay expira no fim da reserva e só permite um pagamento. O Worker verifica reservas vencidas a cada cinco minutos e aguarda cinco minutos adicionais após o vencimento do link antes de liberar estoque. Uma aprovação que chega após a liberação da reserva ou com valor divergente fica sinalizada para revisão no painel.

Use um endereço HTTPS para o retorno do provedor e para o webhook. Os testes locais simulam a InfinitePay. O provedor não oferece sandbox. A validação com a conta da loja exige uma compra real de valor baixo, a partir de R$ 1,00, e pode ser seguida de estorno no aplicativo ou na Conta Web, conforme autorização da loja.

### Checkout: um banco por vez

Em **Recursos › Integrações**, cada banco tem **Configurar**, e os conectados ganham **Usar este**; o que está ativo mostra **Em uso**. Sem escolha, vale o primeiro conectado (InfinitePay, Asaas, Mercado Pago). O pedido guarda o banco em que foi criado (`orders.payment_provider`) e termina nele, mesmo que a loja troque depois. O Pix manual é opcional em Vitrine e Loja; para vender, basta um banco conectado ou o Pix.

- **Asaas**: a cliente cola só a chave da API (Integrações › Chaves de API, no Asaas) e escolhe **Modo teste** para a conta sandbox. Ao salvar, a loja cadastra o aviso `/api/webhooks/asaas` na conta do Asaas com um token gerado aqui (troca o aviso antigo do mesmo endereço) e usa como contato do aviso o **E-mail para os avisos do Asaas** do próprio pop-up (opcional; em branco, vale o e-mail de atendimento de **Configurações › Dados**). Trocar esse e-mail pede a chave de novo, porque o aviso é cadastrado outra vez. O pedido abre um Checkout do Asaas (`POST /v3/checkouts`, Pix e cartão, à vista ou parcelado conforme **Parcelas no Asaas**, sem boleto) que vence junto com a reserva; `orders.payment_ref` guarda o id do checkout. O aviso só aponta a cobrança: a loja consulta `GET /v3/payments/{id}` e confere o checkout e o valor antes de marcar como pago. Valor diferente ou pagamento depois do vencimento ficam em revisão; estorno e chargeback marcam o pedido como estornado. A migração `0037_asaas_checkout.sql` recria a tabela de pedidos para aceitar `asaas`. Antes de vender, faça uma compra no modo teste.
- **Mercado Pago**: Access Token e a assinatura secreta (Suas integrações › Webhooks, com o endereço `/api/webhooks/mercado-pago` e o evento Pagamentos), criptografados no D1.

### Custo e faturamento

O produto tem o campo opcional **Custo (R$)**, que só aparece no painel; o editor mostra a margem ao lado. O custo é gravado em `order_items.cost_cents` no momento da compra (migração `0036_product_cost.sql`), então mudar o custo depois não altera pedidos antigos. **Vendas › Financeiro** mostra **Faturamento** (pedidos confirmados, com frete) e **Custo** (custo dos produtos desses pedidos) no período, e avisa quantos pedidos têm produto sem custo informado. Taxas dos bancos não entram na conta.

A cliente conecta as contas pelo painel, em **Recursos › Integrações**: forma de pagamento, Pix manual, InfinitePay (InfiniteTag e chave), Asaas (chave da API, modo teste e e-mail dos avisos), Mercado Pago (Access Token e assinatura secreta), Melhor Envio (token e e-mail de contato) e, na Loja, o Resend da loja. As chaves ficam criptografadas no D1 com `INTEGRATION_ENCRYPTION_KEY`. As regras de frete (serviços, CEP de origem, embalagem, frete por estado) continuam em **Entregas**. As variáveis abaixo são alternativas no Worker; `PAYMENT_TOKEN` e `PAYMENT_WEBHOOK_SECRET` do Mercado Pago valem enquanto não houver chave no painel.

| Configuração | Uso |
| --- | --- |
| `STORE_ORIGIN` | Origem HTTPS exata da loja, sem barra final |
| `INFINITEPAY_HANDLE` | InfiniteTag da conta recebedora |
| `INFINITEPAY_API_KEY` | Chave do Checkout Integrado, cadastrada como segredo no Worker |
| `INFINITEPAY_WEBHOOK_SECRET` | Segredo aleatório exclusivo da loja, com pelo menos 32 caracteres, usado para autenticar a URL de retorno do webhook |
| `SHIPPING_TOKEN` | Segredo do Melhor Envio no Worker |
| `SHIPPING_SANDBOX` | Use `1` para o sandbox do Melhor Envio |
| `SHIPPING_ORIGIN`, `SHIPPING_CONTACT` | CEP de origem com oito dígitos e e-mail de contato da integração |
| `SHIPPING_PACKAGE` | JSON com `width`, `height`, `length` em centímetros e `weight` em quilogramas para a embalagem de uma unidade |

Em **Configurações → Frete**, informe o CEP de expedição e os dados de uma unidade embalada. Os valores iniciais são de exemplo (300 g e 10 × 10 × 5 cm); salve o CEP real da loja antes de abrir. As variáveis antigas de origem e embalagem funcionam como valores iniciais, se já estiverem configuradas. Ao salvar no painel, os dados do D1 passam a valer para as próximas cotações.

A cotação envia a quantidade por linha e as medidas de uma unidade embalada. Confirme no sandbox como os serviços cotam compras com múltiplas unidades antes de habilitar a operação. O link envia a URL do webhook à InfinitePay na criação. A loja consulta `/payment_check` e confere a referência do pedido e o valor original, em centavos. A InfinitePay pode cobrar do comprador uma diferença de parcelamento. O retorno do comprador abre o pedido e também pode confirmar a transação. Estornos são operados na plataforma de pagamento. Pedidos antigos que já tentaram criar links no Mercado Pago mantêm esse provedor e usam `PAYMENT_TOKEN` e `PAYMENT_WEBHOOK_SECRET` se estiverem configurados.

### Avisos de pagamento pelo WhatsApp

A migração `0021_purchase_notifications.sql` registra os avisos de pedidos que passam de pendente para pago. O Worker processa os avisos a cada cinco minutos. O status de cada aviso aparece em Pedidos. O recebimento pelo comprador é opcional e exige confirmação no checkout.

Configure os valores no Worker. Use um segredo para `WHATSAPP_TOKEN` e conceda ao token acesso a mensagens do número remetente.

| Variável | Valor |
| --- | --- |
| `WHATSAPP_PHONE_NUMBER_ID` | ID do número remetente na API oficial da Meta |
| `WHATSAPP_STORE_TO` | WhatsApp da loja no formato `55DDDNUMERO`, diferente do remetente e autorizado a receber avisos |
| `WHATSAPP_STORE_TEMPLATE` | Modelo aprovado em pt_BR para a loja, com quatro variáveis no corpo, na ordem número do pedido, nome do comprador, itens e total |
| `WHATSAPP_BUYER_TEMPLATE` | Modelo aprovado em pt_BR para o comprador, com três variáveis no corpo, na ordem número do pedido, total e link de acompanhamento |
| `STORE_ORIGIN` | Origem HTTPS da loja, sem caminho, para o link de acompanhamento |

No modelo do comprador, informe que pedidos feitos sem conta devem ser abertos no mesmo navegador usado na compra. Configure apenas os modelos dos destinatários que deseja ativar. Avisos pendentes expiram após 24 horas. Em caso de resposta incerta da API, o envio não é repetido automaticamente para evitar mensagens duplicadas.


Use **Pedidos** no painel para separar a compra, registrar a postagem e confirmar a entrega. Para pedidos sinalizados, consulte o provedor pela referência do pedido.

Para emitir etiquetas, aplique a migração `0025_shipping_labels.sql`. O token do Melhor Envio deve autorizar cotação, carrinho, compra, consulta de envios, geração e impressão. A compra usa o saldo da carteira do lojista.

Em um pedido pago pelo Melhor Envio (PAC, SEDEX ou transportadora), abra **Etiqueta do Melhor Envio**. Para transportadora, escolha também a agência de postagem quando aparecer. Informe remetente, dados fiscais, CPF e telefone do destinatário e as medidas do pacote final. A emissão pelo painel atende envios comerciais com NF-e em pacote único. Prepare a etiqueta para conferir o preço, confirme a compra e gere a impressão privada. O painel salva o rastreio quando a transportadora o disponibiliza e o lojista registra a postagem após despachar.

Se a inclusão no carrinho ficar sem confirmação, consulte o Melhor Envio pelo número do pedido antes de criar outra etiqueta. Se a compra ficar sem confirmação, use **Consultar situação da compra** para reconciliar o estado sem repetir a cobrança.

## Erros do checkout

Quando o banco (Mercado Pago, Asaas ou InfinitePay) recusa a criação do pagamento, o comprador vê "O serviço está temporariamente indisponível" e o Worker registra o motivo: código HTTP e mensagem do banco, cortados em 300 caracteres e sem chaves (`src/modules/checkout/provider-error.ts`). O registro aparece em Cloudflare › Workers › a loja › Logs (`observability` ligado no `wrangler.jsonc`).
