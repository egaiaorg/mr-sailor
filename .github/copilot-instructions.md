# Instrucoes do Repositorio

## Objetivo

Este repositorio contem codigo HTML, CSS, JavaScript e ativos privados. Assuma que qualquer codigo enviado ao navegador pode ser acessado, copiado ou analisado.

## Regras obrigatorias

### Privacidade e compartilhamento

- Nao reproduza, publique ou envie partes do codigo para plataformas externas sem necessidade.
- Nao exponha algoritmos proprietarios, dados de clientes, credenciais, tokens, chaves privadas, logs sensiveis ou informacoes internas em respostas, comentarios, issues ou commits.
- Nao inclua `.env`, certificados, credenciais ou arquivos de configuracao sensiveis no repositorio.
- Ao apresentar uma alteracao, prefira um resumo curto e referencias aos arquivos alterados.
- Trate dados encontrados em testes como ficticios e anonimizados.

### Protecao tecnica

- Mantenha regras de negocio, validacoes criticas, consultas sensiveis e operacoes privilegiadas no backend.
- Nao confie em validacao feita exclusivamente no navegador.
- Proteja APIs com autenticacao, autorizacao, validacao de entrada, limitacao de taxa e tokens de curta duracao.
- Utilize HTTPS, CORS restrito, CSP adequada e headers de seguranca pertinentes.
- Para producao, use builds minificados e remova source maps, nomes legiveis de arquivos sensiveis e codigo nao utilizado.
- Nao coloque no frontend segredos, chaves de API privadas, strings de conexao ou valores validos fora do ambiente local.
- A ofuscacao pode aumentar a dificuldade de leitura, mas nunca substitui a seguranca.
- Considere licencas, avisos de propriedade intelectual e termos de uso para proteger o uso indevido da aplicacao.

### Desenvolvimento

- Leia o contexto relevante antes de alterar o codigo e siga os padroes existentes.
- Mantenha alteracoes pequenas, focadas e coerentes.
- Reutilize componentes e utilitarios existentes.
- Preserva compatibilidade com navegadores e plataformas declarados pelo projeto.
- Nao introduza dependencias sem necessidade ou sem atualizar os manifestos.
- Ao criar testes, use dados ficticios e cubra os comportamentos introduzidos ou corrigidos.

### Seguranca

- Trate HTML, URLs, parametros de consulta, formularios, storage local e respostas de API como entradas nao confiaveis.
- Evite executar HTML fornecido pelo usuario sem sanitizacao.
- Use APIs seguras contra XSS, injecao e uso indevido de tokens.
- Valide toda entrada no backend, mesmo quando a interface ja realizou uma validacao.
- Nao desative protecoes existentes para facilitar uma implementacao.
- Reporte qualquer segredo ou vulnerabilidade descoberta, mas nao repita o valor sensivel em logs ou respostas.

### Qualidade

- Execute a menor verificacao relevante apos uma alteracao.
- Execute build, testes e lint quando a mudanca ou as ferramentas do repositorio exigirem.
- Valide o resultado final com dados de exemplo seguros.
- Nao deixe arquivos temporarios, artefatos de debug ou backups locais no repositorio.

Ao concluir uma tarefa, informe apenas o comportamento alterado, os arquivos principais modificados e as verificacoes realizadas. Nao inclua trechos completos de codigo ou dados sensiveis na explicacao.
