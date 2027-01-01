# Publicar na Discloud, para poucos amigos

Conferido na documentação da Discloud em 29/12/2026. Quem publica é você: nada daqui envia algo sozinho.

## Antes de começar

- **Plano Platinum ou superior.** A Discloud exige isso para qualquer site. Veja o preço em
  <https://discloud.com/plans>.
- **O arquivo `discordios-deploy.zip`**, que está na pasta do projeto. É ele que você envia.
- **Nunca mande para ninguém** senhas, o Client Secret do Discord ou a credencial do TURN. Eles
  vão só no painel da Discloud.

Já tem uma versão do Discordios na Discloud? Não crie outra: confira o endereço em **Domínios**,
faça os passos 3 a 5 se faltar algo e siga "Atualizar depois".

## 1. Reservar o endereço

1. Entre em <https://discloud.com/dashboard> e abra **Domínios**.
2. Clique em **+ Criar subdomínio** e digite `discordios`.
3. Anote o endereço completo que aparecer. A Discloud escolhe o final (`.discloud.app`,
   `.discloud.dev` ou outro). Neste guia ele é o `SEU-ENDERECO`.

**Se o nome já estiver ocupado,** escolha outro, abra o `discloud.config` do projeto, troque a linha
`ID=discordios` pelo nome novo (só o nome, sem o final) e monte o pacote de novo. No PowerShell,
dentro da pasta do projeto:

```powershell
C:\Windows\System32\tar.exe -a -cf discordios-deploy.zip server.js package.json package-lock.json discloud.config .discloudignore .env.example public lib assets
```

## 2. Enviar o site

1. No painel, abra **Apps** e clique em **+ Upload**.
2. Escolha **Upload ZIP** e selecione o `discordios-deploy.zip`.
3. Espere terminar **sem atualizar a página**.
4. Abra `https://SEU-ENDERECO/health`. Tem que aparecer `"status":"ok"`.

Se não abrir, vá em **Logs** dentro da aplicação e veja a tabela "Se der problema".

## 3. Preencher as variáveis

Dentro da aplicação, abra **Variáveis de ambiente** e adicione:

| Nome | Valor | Precisa? |
|---|---|---|
| `PUBLIC_URL` | `https://SEU-ENDERECO` (sem barra no fim) | Sim |
| `TURN_URLS` | os endereços `turn:` do provedor, separados por vírgula | Recomendado (passo 4) |
| `TURN_USERNAME` | o usuário que o provedor mostrar | Junto com o de cima |
| `TURN_CREDENTIAL` | a senha que o provedor mostrar | Junto com o de cima |
| `DISCORD_CLIENT_ID` | passo 5 | Só para o login com Discord |
| `DISCORD_CLIENT_SECRET` | passo 5 | Só para o login com Discord |

Clique em **Salvar** e depois em **Rebuild**. Só salvar não basta: o site continua com os valores
antigos até o rebuild.

## 4. TURN: para quem está no 4G conseguir assistir

O vídeo vai direto de uma pessoa para a outra. Em algumas redes, principalmente 4G, isso não é
possível e o vídeo precisa passar por um servidor TURN. Sem ele o site funciona, mas alguns amigos
podem ficar com a tela preta, e o modo privado fica desligado.

O site aceita provedores que dão **usuário e senha fixos**. O Metered é um candidato (ainda não
testei com uma conta de verdade):

1. Crie a conta em <https://www.metered.ca/tools/openrelay/>.
2. No painel deles, crie uma credencial e copie endereços, usuário e senha para o passo 3.
3. **Confira a franquia grátis no painel.** O site deles anuncia 20 GB por mês numa página e
   500 MB em outra.

Uma tela a 5 Mbps gasta uns 2,25 GB por hora para cada pessoa que assiste, e o Metered diz que conta
entrada e saída, o que dobra. 500 MB acabam em poucos minutos. Só gasta quem passa pelo TURN, mas
com o modo privado ligado são todos.

O TURN da Cloudflare tem franquia maior (1.000 GB por mês), mas **ainda não funciona aqui**: ele
exige que o servidor peça senhas temporárias a eles, e isso não está programado.

## 5. Login com Discord (opcional)

1. Em <https://discord.com/developers/applications>, clique em **New Application**.
2. Na aba **OAuth2**, copie o **Client ID** e gere o **Client Secret**.
3. Em **Redirects**, adicione exatamente `https://SEU-ENDERECO/auth/discord/callback`.
4. Coloque os dois valores nas variáveis do passo 3, salve e faça **Rebuild**.

## 6. Testar antes de chamar os amigos

- [ ] A página abre no computador e no celular.
- [ ] Em **Logs** aparece `Primeira conexão: via proxy, 1 endereço(s)`. Se o número for outro, ou se
      aparecer `direta, sem proxy`, guarde a linha e me mostre: isso muda como o site reconhece o IP
      das pessoas.
- [ ] Você cria a sala. **Quem cria vira o dono**, então crie antes de mandar o convite.
- [ ] Um amigo em **outra internet** entra, vê sua tela e ouve sua voz.
- [ ] Vocês dois compartilham ao mesmo tempo e um assiste o outro.
- [ ] Alguém entra pelo celular **no 4G, com o Wi-Fi desligado**, e assiste.
- [ ] Se configurou o TURN: nas configurações, em **Privacidade**, ligue **Esconder meu IP** e veja
      se o vídeo volta. Se voltar, o TURN está funcionando.
- [ ] Se configurou o Discord: o botão **Conectar Discord** traz seu nome e sua foto.
- [ ] Reinicie a aplicação no painel. A sala tem que continuar existindo, com você como dono.

## 7. Manter só entre amigos

O site em si é aberto: quem souber o endereço consegue abrir a página e criar salas. O que você
protege é a **sua sala**:

1. Ao criar, coloque **senha** e marque **Não mostrar na lista de salas**.
2. Mande o convite só no privado, nunca em grupo grande.
3. Quando todos entrarem, clique no **cadeado** e tranque a sala.

Comece com 3 a 5 pessoas por alguns dias. Quem compartilha envia uma cópia do vídeo para cada um
que assiste, então o limite costuma ser a internet de quem transmite.

## Atualizar depois

1. Dentro da aplicação, clique em **Backup** e baixe o arquivo. É a sua volta, se algo der errado.
2. Envie o `discordios-deploy.zip` novo como **commit**, não como aplicação nova. A documentação
   mostra dois jeitos fáceis: o comando `/commit` do bot no servidor da Discloud, ou a extensão da
   Discloud no VS Code.
3. O commit troca só os arquivos enviados. As salas e as visitas não vão no pacote, então ficam.
4. Repita o passo 6.

**Para voltar atrás:** envie por commit o conteúdo do backup, tirando `rooms.json` e `visits.json`
para não perder as salas novas. Emergência? Pare a aplicação no painel e o site sai do ar.

**Não exclua a aplicação para atualizar:** as salas saem do ar junto.

## Se der problema

| O que aparece | O que fazer |
|---|---|
| Página branca "Site em manutenção" | É da Discloud, não do Discordios: a aplicação está parada ou reiniciando. No painel, veja **Atividade** e **Logs** na hora (os logs antigos somem ao religar) e clique em **Iniciar** |
| O site não abre | Confira o plano, se `ID` é igual ao subdomínio e se a aplicação está ligada |
| Abre, mas não conecta; log `origem ... é diferente do site` | `PUBLIC_URL` está errado. Copie o endereço exato, salve e faça Rebuild |
| Log `Sem servidor TURN` | Normal sem o passo 4. Se já fez, faltou salvar ou dar Rebuild |
| Tela preta só para um amigo | Quase sempre é a rede dele: precisa do TURN |
| Log `limite atingido` com pouca gente | Crie a variável `TRUST_PROXY` com valor `1` e faça Rebuild |
| Discord diz `redirect_uri` inválido | O endereço em Redirects tem que ser idêntico ao do passo 5 |
