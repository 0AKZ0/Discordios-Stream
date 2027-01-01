# Discordios Stream

Compartilhe sua tela, converse por voz e assista junto com os amigos. Tudo direto no navegador, sem instalar nada.

**[Abrir o Discordios Stream](https://discordios.discloud.dev)**

![Três telas ao mesmo tempo na Grade](docs/grade.jpg)

## Recursos

- Compartilhamento de tela com áudio, resolução, FPS e taxa de bits configuráveis.
- Até quatro transmissões simultâneas na Grade.
- Voz, chat, emojis, GIFs e reações.
- Salas com senha, acesso restrito e controles de moderação.
- Fotos de perfil, avatares e temas animados.
- Login opcional com Discord.

| Sala | Temas |
|---|---|
| ![Sala com quatro pessoas](docs/sala.jpg) | ![Galeria de temas](docs/temas.jpg) |

## Executar localmente

Requisitos: Node.js 20 ou superior.

```bash
git clone https://github.com/0AKZ0/Discordios-Stream.git
cd Discordios-Stream
npm ci
npm start
```

Acesse <http://localhost:8080>. Para testar a comunicação, abra a mesma sala em duas abas.

Execute os testes com:

```bash
npm test
```

## Configuração

As configurações são opcionais e usam variáveis de ambiente. Para começar, copie `.env.example` para `.env` e preencha apenas o que for necessário.

| Variável | Finalidade |
|---|---|
| `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL` | Conectividade WebRTC em redes restritas e modo de privacidade |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | Login com Discord |
| `PUBLIC_URL` | URL pública da aplicação |
| `GIPHY_API_KEY` | Pesquisa de GIFs e figurinhas pelo servidor |

Nunca versione o arquivo `.env`, credenciais, chaves privadas ou backups. Configure os segredos de produção diretamente no painel da hospedagem. A chave GIPHY deve existir somente na variável `GIPHY_API_KEY`, nunca no código do navegador.

Para publicar ou atualizar na Discloud, consulte [PUBLICAR.md](PUBLICAR.md).

## Segurança e privacidade

Consulte [SECURITY.md](SECURITY.md) para orientações de segurança e reporte de vulnerabilidades.

O vídeo e o áudio usam WebRTC e podem trafegar diretamente entre os navegadores. No modo P2P, outros participantes podem descobrir o endereço IP da conexão. O uso de TURN em modo relay é necessário para ocultar o IP dos pares; configure e teste o serviço antes de afirmar que a conexão é privada.

## Créditos

- **Fotos dos temas:** Wikimedia Commons (CC0) e NASA. As fontes de cada imagem estão registradas em [public/fotos.js](public/fotos.js).
- **Emojis e fontes:** Twemoji, Inter e Space Grotesk. Consulte [assets/LICENCAS.md](assets/LICENCAS.md).
- **GIFs e figurinhas:** GIPHY.
