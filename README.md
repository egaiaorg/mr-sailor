# Mr. Sailor

Planejador náutico **estático**, orientado a celular, sem backend, conta ou API de roteamento. Marque vários pontos no mapa de Ubatuba para estimar distância, duração, chegada e combustível.

## Executar

Requer Node.js 22.12+ (ou 20.19+) e npm. O `.npmrc` usa `https://packagefeedproxy.microsoft.io/npm`.

```powershell
npm ci
npm run dev
```

Para a versão de produção, inclusive o service worker:

```powershell
npm run build
npm run preview
```

Abra o endereço que o terminal informar. `npm run dev` não prepara a interface offline; use produção para isso. Não abra `index.html` por `file://`.

Para testes locais no endereço `http://127.0.0.1:4173/`:

```powershell
npm run build
npm run preview -- --port 4173 --strictPort
```

O menu **PT · EN · ES** troca a interface sem recarregar a página, mantendo rota, valores físicos e painéis. A preferência fica no IndexedDB e também funciona offline. Português é o padrão; inglês usa `en-US` e espanhol `es-ES` para números e datas. Nomes de rotas informados pelo usuário não são traduzidos. Traduções geradas por IA devem ser revisadas antes da publicação.

## Como usar

1. Use **Minha localização** para centralizar o mapa, ou planeje manualmente. GPS é opcional e nunca adiciona pontos à rota automaticamente.
2. Ative **Marcar pontos**, toque nos locais desejados e arraste os marcadores para ajustar. A lista permite editar coordenadas e remover pontos; também é possível desfazer e limpar.
3. Na engrenagem de configurações, informe velocidade e consumo do motor. Lancha sugere 20 nós; veleiro, 5 nós. São referências editáveis, não médias garantidas.
4. Nas configurações, escolha a reserva adicional (20% inicialmente) e a partida, agora ou em uma data/horário local. As alterações são aplicadas automaticamente.
5. Dê um nome e salve no dispositivo. O rascunho também é mantido automaticamente. Abrir uma rota salva pede confirmação antes de substituir o rascunho.

As unidades de velocidade e combustível podem ser alteradas sem modificar os valores físicos. O consumo é comum a lanchas e veleiros e deve ser informado pelo usuário. Consumo zero exige confirmação.

## Offline: preparar antes de sair

### Download automático ao navegar

Arrastar o mapa, rolar para dar zoom ou usar os botões de zoom carrega automaticamente os tiles necessários dos pacotes publicados: **Ubatuba e ilhas**, **São Sebastião/Ilhabela** e **Paraty/Angra**. Ao sair da visualização regional, o catálogo combina os pacotes vizinhos sem alterar a rota. As requisições usam HTTP Range no próprio site estático: não há backend, API de rota ou chamada direta ao arquivo mundial do Protomaps.

Os tiles descomprimidos e seus cabeçalhos ficam no IndexedDB, com limite de **32 MiB ou 4.096 tiles**, removendo os menos recentemente utilizados. Uma revisita reutiliza o cache; posição e zoom também são restaurados ao reabrir. O cache usa a versão do catálogo na chave para não misturar arquivos de versões diferentes. Falhas de persistência são informadas sem interromper o mapa online.

**Cache de exploração não é um pacote completo:** somente os trechos e níveis de zoom efetivamente carregados podem ser revisitados offline. Uma área não visitada ou um novo zoom sem conexão apresenta aviso, sem substituir cartografia ausente por dados fictícios. Um pacote completo já salvo tem prioridade dentro de sua cobertura.

### Minha localização fora dos pacotes locais

Ao escolher **Minha localização**, o app mantém o pacote local quando ele cobre o ponto. Quando não existe um pacote disponível para a região, busca automaticamente o índice global e os tiles visíveis do [OpenFreeMap](https://openfreemap.org/), centralizando o mapa na posição encontrada. Arrastar e rolar continuam carregando tiles a partir desse novo ponto, sem apagar a rota ou adicionar um waypoint. Negar GPS não dispara consultas ao serviço global.

Continua sendo um site estático, sem backend próprio, conta ou chave de API. Esta alternativa depende de um serviço externo online, sem SLA. Os tiles usam o schema OpenMapTiles; não são novos arquivos PMTiles completos. O índice validado e os tiles salvos ficam no IndexedDB, com chaves por versão para não misturar atualizações do provedor. A posição e o zoom globais são restaurados ao reabrir.

Cada busca explícita de localização inicia uma preparação limitada a **3.000 tiles ou 32 MiB**, com **até quatro requisições simultâneas**, respeitando os [termos do OpenFreeMap](https://openfreemap.org/tos/). Ao atingir o limite, o app avisa e a navegação continua online sem novos salvamentos; outra busca explícita inicia uma nova preparação. O cache total continua limitado a 32 MiB ou 4.096 tiles, com remoção LRU. Reabrir uma visualização não inicia outra preparação automaticamente. Offline, apenas áreas e níveis já salvos funcionam; o app informa ausência de conexão, falhas do provedor e problemas de armazenamento.

O provedor recebe a área dos tiles solicitados e pode inferir a região aproximada. A lista de waypoints e as coordenadas GPS não são enviadas diretamente. Para evitar consultas cartográficas externas e ter cobertura completa previsível, importe um PMTiles compatível antes de sair.

### Pacote completo

Abra **Levar offline**, aguarde a confirmação da interface e baixe o mapa inteiro de Ubatuba. O arquivo regional tem **3.264.575 bytes (3,11 MiB)**, zoom 0–14 e cobertura:

| Limite | Coordenada |
|---|---|
| Oeste / leste | -45,25° / -44,55° |
| Sul / norte | -23,85° / -23,15° |

O pacote inclui referências de costa, ilhas e cidades. Dados OSM: **25/12/2026, 04:00 UTC**. O navegador guarda o arquivo completo como Blob no IndexedDB; PMTiles lê intervalos locais, sem servidor de tiles. A interface, fontes e scripts essenciais ficam no Cache Storage e não dependem de CDN. O Google Tag Manager é carregado separadamente quando disponível e não é necessário para o funcionamento offline. O cache de exploração é separado e não remove o pacote completo nem as rotas salvas.

É possível importar **PMTiles v3/MVT, schema Protomaps v4**, com as camadas `earth`, `water`, `roads` e `places`. Limite por arquivo: 100 MiB. O estilo não aceita qualquer arquivo PMTiles, cartas raster ou MBTiles. Fontes locais cobrem principalmente caracteres latinos e os blocos empacotados; rótulos em outros alfabetos podem não estar disponíveis.

Download/importação verifica cabeçalho, seções, metadados e uma amostra de tile. O download oficial também verifica tamanho e SHA-256. Isso não certifica a exatidão cartográfica nem inspeciona individualmente todos os tiles de um arquivo importado. A gravação é atômica: falhas ou cancelamento antes da gravação mantêm o mapa anterior. Depois que a gravação começa, o cancelamento fica desabilitado.

**Teste desligando a rede e reabrindo a página antes de embarcar.** A primeira abertura e o download exigem internet. Navegador, sistema, modo privado ou limpeza dos dados podem remover mapas e rotas. Solicitar armazenamento persistente ajuda, mas não garante backup. Nem todo dispositivo consegue obter GPS offline.

## Publicação estática

Publique **todo o conteúdo de `dist`**, mantendo diretórios e nomes. GitHub Pages ou outro host HTTPS é suficiente; não é necessário executar Node.js no servidor. Funciona na raiz e em subdiretório, por exemplo `/mr-sailor/`.

Para o GitHub Pages, selecione **Settings → Pages → Build and deployment → Source → GitHub Actions**. O workflow `.github/workflows/pages.yml` gera e publica `dist` em cada push para `main`; publicar a raiz do repositório diretamente não processa o TypeScript nem disponibiliza corretamente o manifesto.

O host deve servir `.pmtiles` com **HTTP Range** para leitura online e GET completo para preparação offline. Para este arquivo, o tipo recomendado é `application/vnd.pmtiles`. Se mover o pacote para outra origem, configure CORS e exponha `Content-Range`/`ETag`; a versão padrão é mesma origem.

`sw.js` deve poder ser revalidado (`Cache-Control: no-cache` é adequado); assets com hash podem ter cache longo. Não aplique fallback HTML a pedidos de arquivos `.pmtiles`, `.pbf`, `.js` ou `.css`. Geolocalização e service worker precisam de HTTPS; localhost é aceito para desenvolvimento.

O build gera um service worker versionado, sem armazenar respostas Range parciais como pacotes completos. Cache da interface, tiles de exploração e IndexedDB de rotas/pacotes têm ciclos separados. Publique os três `.pmtiles` de `public/maps`, incluídos em `dist/maps`; a interface não os baixa inteiros na instalação.

### Proteção do código e dados

O build de produção minifica JavaScript e CSS e não gera source maps. Isso dificulta a leitura, mas não impede a cópia ou análise por pessoas ou ferramentas de IA. Os cálculos e validações executados no navegador continuam acessíveis; preservá-los fora do cliente exigiria um backend e afetaria o funcionamento offline.

Não coloque segredos em código, variáveis `VITE_` ou arquivos de `public`: eles podem ser publicados no navegador. O `.gitignore` reduz o risco de adicionar arquivos locais sensíveis ao Git, mas não impede sua publicação caso estejam em `public`, nem remove arquivos já rastreados. Revise o conteúdo de `dist` antes de publicar. Aplique HTTPS e cabeçalhos de segurança no host, verificando a compatibilidade com mapas, service worker e uso offline.

## Atualizar ou reproduzir o mapa regional

A distribuição Protomaps oferece arquivos licenciados e permite extração parcial; não use prefetch de `tile.openstreetmap.org`, cujo serviço público proíbe mapas offline.

Obtenha a CLI oficial [go-pmtiles](https://github.com/protomaps/go-pmtiles/releases). Com `pmtiles` no PATH:

```powershell
pmtiles extract https://build.protomaps.com/20261225.pmtiles public\maps\ubatuba-new.pmtiles --bbox=-45.25,-23.85,-44.55,-23.15 --maxzoom=14 --download-threads=4
pmtiles verify public\maps\ubatuba-new.pmtiles
pmtiles show public\maps\ubatuba-new.pmtiles --metadata
Get-FileHash public\maps\ubatuba-new.pmtiles -Algorithm SHA256
```

A fonte mundial não é baixada inteira: a CLI busca intervalos e produz apenas o recorte. URLs diárias antigas podem expirar; consulte [builds disponíveis](https://maps.protomaps.com/builds/), use um build v4 e registre a fonte real. Verifique costa e ilhas antes de substituir o pacote publicado.

Atualize `public\maps\ubatuba.json` com tamanho, SHA-256, cobertura, zoom, fonte e data OSM dos metadados; substitua o arquivo somente após validar o novo. Atualize também a descrição visível do pacote em `src/main.ts`, as traduções em `src/i18n.ts` e estes avisos quando a data ou a cobertura mudar. Mantenha atribuições e licenças. Rode `npm run map:verify`, rebuild e teste offline.

Os pacotes vizinhos são extraídos da mesma fonte, com zoom máximo 14:

```powershell
pmtiles extract https://build.protomaps.com/20261225.pmtiles public\maps\sao-sebastiao.pmtiles --bbox=-46.15,-24.25,-45.15,-23.25 --maxzoom=14 --download-threads=4
pmtiles extract https://build.protomaps.com/20261225.pmtiles public\maps\paraty-angra.pmtiles --bbox=-44.65,-23.65,-43.9,-22.65 --maxzoom=14 --download-threads=4
```

Para publicar outra região, extraia e verifique o arquivo, acrescente seu manifesto e a entrada em `src/map/catalog.ts`, ajuste a cobertura do catálogo e avance `CATALOG_KEY`. Atualize as descrições e a verificação de tiles. URLs de distribuição do Protomaps são destinadas à cópia/extração e podem não oferecer CORS; não as use como hotlinks de runtime.

## Cálculos e limites

Distâncias são somadas por Haversine em uma esfera de raio médio de 6.371.008,8 m. As linhas usam amostras dos mesmos arcos geodésicos, incluindo o antimeridiano. Não é navegação loxodrômica nem cálculo elipsoidal de precisão.

- 1 NM = 1.852 m; 1 nó = 1 NM/h.
- 1 galão **americano** = 3,785411784 litros.
- Tempo = distância / velocidade constante.
- Combustível = horas × consumo constante.
- Recomendado com reserva = combustível × (1 + reserva/100).

Exemplo: 10 NM a 5 nós e 10 L/h → 18,52 km, 2 horas, 20 L estimados e 24 L com reserva de 20%.

**Não substitui cartas oficiais ou instrumentos de navegação.** Trechos diretos podem atravessar terra e perigos. Não há detecção de obstáculos, profundidade, restrições, maré, vento, ondas ou corrente. A velocidade e o consumo reais variam; a reserva é uma margem adicional, não uma garantia de autonomia.

Rotas e coordenadas GPS não são enviadas diretamente. Consultas cartográficas online revelam a área ao host do site e, no modo global, ao OpenFreeMap; os tiles permitem inferir a região. Usar o pacote local evita essas consultas. Dados permanecem por origem e dispositivo, sem sincronização.

Quando online, a página carrega o contêiner Google Tag Manager `GTM-T4Q85V3F`, que pode carregar tags de análise e enviar dados de acesso a terceiros conforme sua configuração. Rotas e coordenadas não são enviadas explicitamente pelo código do aplicativo, mas tags configuradas no contêiner podem coletar dados adicionais. Revise as tags, a política de privacidade e as exigências de consentimento aplicáveis antes de publicar. Para registrar dados no Google Analytics, configure e publique a tag correspondente no contêiner; o identificador GTM, por si só, não configura uma propriedade Analytics.

## Verificação

```powershell
npm test
npm run map:verify
npm run build
npx playwright install chromium
npm run test:e2e
```

Os testes de navegador usam servidores locais de preview apenas para validação. Cobrem mapa real, edição, unidades, restauração, download/importação, quota, GPS negado, viewport mobile, reabertura offline e hospedagem em subdiretório. O fluxo global usa fixtures reais do OpenFreeMap e respostas vazias para tiles auxiliares, sem depender da disponibilidade externa: verifica busca por GPS, preservação da rota, scroll, concorrência, restauração e falhas. O mapa exige WebGL; há mensagem explícita se indisponível.

## Organização

`src/domain`: cálculos e validação. `src/map`: estilo, catálogo, cache de tiles e leitor local de pacotes. `src/storage`: IndexedDB de rotas e configurações. `src/main.ts`: interface. `public`: pacotes reais, manifestos e fontes. `scripts/build-offline.mjs`: cache de produção. Consulte `THIRD-PARTY-NOTICES.md` e os avisos locais em `public/NOTICE.txt`.

- Guia rápido na primeira visita (reabrível pelo ícone de ajuda ou nas configurações).
