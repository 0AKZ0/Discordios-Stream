# Publicar na Discloud

Este guia descreve como publicar ou atualizar o Discordios Stream. Nenhum passo envia arquivos ou altera sua aplicação sem sua ação.

## Antes de começar

- Verifique no painel da Discloud se seu plano permite hospedar aplicações web.
- Tenha o arquivo `discordios-deploy.zip` gerado a partir da versão atual do projeto.
- Não inclua `.env`, credenciais, chaves privadas, certificados ou backups no ZIP.
- Mantenha os segredos somente nas variáveis de ambiente da aplicação.

Se já existe uma aplicação do Discordios na Discloud, atualize-a. Não crie outra aplicação para substituir a atual.

## 1. Configurar o domínio

1. Acesse <https://discloud.com/dashboard> e abra **Domínios**.
2. Crie ou selecione o subdomínio da aplicação.
3. Anote a URL completa. Ela será usada como `PUBLIC_URL`.

Se alterar o identificador da aplicação, atualize também a linha `ID` em `discloud.config` e gere o ZIP novamente.

## 2. Enviar a aplicação

1. No painel, abra **Apps** e escolha a opção de upload.
2. Envie `discordios-deploy.zip`.
3. Aguarde a conclusão do envio.
4. Abra `https://SEU-ENDERECO/health` e confirme que a resposta indica `"status":"ok"`.

Se a aplicação não iniciar, consulte os logs no painel da Discloud.

## 3. Configurar variáveis de ambiente

No painel da aplicação, abra **Variáveis de ambiente** e configure os valores necessários:

| Variável | Valor | Obrigatória |
|---|---|---|
| `PUBLIC_URL` | URL pública completa, sem barra no final | Sim |
| `TURN_URLS` | Endereços TURN, separados por vírgula | Recomendado |
| `TURN_USERNAME` | Usuário fornecido pelo serviço TURN | Se usar TURN |
| `TURN_CREDENTIAL` | Credencial fornecida pelo serviço TURN | Se usar TURN |
| `DISCORD_CLIENT_ID` | Client ID da aplicação Discord | Se usar login Discord |
| `DISCORD_CLIENT_SECRET` | Client Secret da aplicação Discord | Se usar login Discord |
| `GIPHY_API_KEY` | Chave da aplicação GIPHY | Opcional |

Salve as variáveis e execute **Rebuild** para aplicar as alterações. Não coloque valores secretos neste arquivo, no repositório, em issues ou em mensagens públicas.

## 4. Configurar TURN

O WebRTC tenta conectar os navegadores diretamente. Algumas redes, especialmente redes móveis e corporativas, bloqueiam esse tipo de conexão. Um servidor TURN pode retransmitir o tráfego quando a conexão direta falhar.

1. Escolha um provedor TURN que ofereça URLs, usuário e credencial compatíveis com as variáveis acima.
2. Cadastre os valores em `TURN_URLS`, `TURN_USERNAME` e `TURN_CREDENTIAL`.
3. Confira os limites de tráfego, custos e regras de uso do provedor.
4. Salve e execute **Rebuild**.
5. Teste a conexão em redes diferentes e confirme que o relay está realmente sendo utilizado.

Não presuma que o TURN está funcionando apenas porque as variáveis foram preenchidas. Sem relay ativo, o tráfego pode continuar P2P e o IP dos participantes pode ficar visível para os pares.

## 5. Configurar login com Discord

1. Acesse <https://discord.com/developers/applications> e selecione ou crie uma aplicação.
2. Na configuração OAuth2, copie o **Client ID** e gere o **Client Secret**.
3. Cadastre como URL de redirecionamento:
   `https://SEU-ENDERECO/auth/discord/callback`
4. Configure `DISCORD_CLIENT_ID` e `DISCORD_CLIENT_SECRET` no painel da Discloud.
5. Salve e execute **Rebuild**.

A URL de redirecionamento cadastrada no Discord deve corresponder exatamente à URL pública da aplicação.

## 6. Validar a publicação

Antes de compartilhar o endereço:

- [ ] A página abre no computador e no celular.
- [ ] O endpoint `/health` retorna status `ok`.
- [ ] É possível criar uma sala e entrar nela por outro navegador.
- [ ] Áudio, chat e compartilhamento de tela funcionam.
- [ ] Duas pessoas conseguem transmitir e assistir simultaneamente.
- [ ] A conexão funciona entre redes diferentes, incluindo uma rede móvel.
- [ ] Se configurou TURN, confirme nas ferramentas de diagnóstico do navegador que a conexão está usando relay quando esperado.
- [ ] Se configurou Discord, o fluxo de login e retorno OAuth funciona.
- [ ] Após reiniciar a aplicação, os dados persistentes esperados continuam disponíveis.

## 7. Restringir o acesso à sala

O site é público: qualquer pessoa que conheça o endereço pode abrir a página. Para manter uma sala entre amigos:

1. Defina uma senha para a sala.
2. Oculte a sala da listagem, se essa opção estiver disponível.
3. Compartilhe o convite somente com as pessoas autorizadas.
4. Tranque a sala depois que todos entrarem.

A senha da sala não substitui controles de segurança da aplicação ou da hospedagem.

## Atualizar uma aplicação existente

1. Gere um novo `discordios-deploy.zip` com os arquivos da versão atual.
2. Atualize a aplicação existente pelo método de commit/upload suportado pela Discloud.
3. Não exclua a aplicação para atualizá-la.
4. Confirme os logs, teste `/health` e repita a validação da seção 6.

Antes de atualizar, faça backup dos dados persistentes pelo mecanismo disponibilizado pela aplicação. Guarde o backup em local privado e nunca o envie ao GitHub.

## Diagnóstico rápido

| Problema | Verificação |
|---|---|
| Página branca "Site em manutenção" | É da Discloud: a aplicação está parada ou reiniciando. Veja **Atividade** e **Logs** antes de religar, porque os logs antigos podem sumir, e inicie a aplicação. |
| O site não abre | Confira se a aplicação está ativa, se o domínio está correto e se o plano permite hospedar o serviço. |
| Erro de origem ou domínio | Verifique se `PUBLIC_URL` corresponde exatamente à URL pública, incluindo HTTPS. |
| Conexão de vídeo falha em algumas redes | Verifique a configuração e o funcionamento do TURN. |
| Login Discord retorna erro de redirecionamento | Compare a URL cadastrada no Discord com `https://SEU-ENDERECO/auth/discord/callback`. |
| Alterações não aparecem | Confirme que salvou as variáveis e executou Rebuild ou o processo de atualização. |
| Limite de requisições parece incorreto | Revise a configuração de proxy confiável da aplicação e os logs antes de alterar `TRUST_PROXY`. |
