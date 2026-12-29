# Discordios Stream

Compartilhe sua tela, converse por voz e assista junto com os amigos. Direto no navegador, sem instalar nada.

**[Abrir o site](https://discordios.discloud.dev)**

![Três telas ao mesmo tempo na Grade](docs/grade.jpg)

## O que dá para fazer

- **Compartilhar a tela** com som, escolhendo resolução, quadros por segundo e taxa de bits.
- **Assistir enquanto transmite:** várias pessoas compartilham ao mesmo tempo, e a Grade mostra até 4 telas juntas.
- **Conversar** por voz e por chat, com emojis, GIFs e reações.
- **Cuidar da sala:** senha, sala trancada ou fora da lista. O dono pode expulsar e bloquear.
- **Deixar com a sua cara:** foto de perfil, avatares prontos e 604 temas animados, 50 deles com fotos reais.
- **Entrar com o Discord** para usar seu nome e sua foto (opcional).

| Sala | Temas |
|---|---|
| ![Sala com quatro pessoas](docs/sala.jpg) | ![Galeria de temas](docs/temas.jpg) |

## Rodar no seu computador

Precisa do [Node.js](https://nodejs.org) 20 ou mais novo.

```bash
git clone https://github.com/0AKZ0/Discordios-Stream.git
cd Discordios-Stream
npm install
npm start
```

Abra <http://localhost:8080>. Para testar sozinho, entre na mesma sala em duas abas.

Os testes rodam com `npm test`.

## Configurar

Tudo é opcional. Copie o `.env.example` para `.env` e preencha o que precisar:

| Variável | Para que serve |
|---|---|
| `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL` | Ajuda quem está no 4G ou em redes fechadas a conseguir assistir |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | Liga o login com Discord |
| `PUBLIC_URL` | Endereço público do site |
| `GIPHY_API_KEY` | Busca de GIFs e figurinhas pelo servidor (opcional) |

As outras opções estão explicadas no próprio `.env.example`. Nunca envie `.env`, arquivos de chave ou backups com credenciais para o GitHub. A chave GIPHY é usada apenas no servidor; configure `GIPHY_API_KEY` nas variáveis de ambiente.

Para colocar no ar na Discloud, siga o [PUBLICAR.md](PUBLICAR.md).

## Segurança

Consulte [`SECURITY.md`](SECURITY.md) para as práticas de segurança, reporte de vulnerabilidades e configuração de proteção do repositório.

## Como funciona

O servidor (Express e `ws`) cuida das salas, do chat e de apresentar uma pessoa à outra. O vídeo e a voz
vão direto entre os navegadores, por WebRTC, sem passar pelo servidor do site.

Isso tem dois efeitos:

- **Quem transmite envia uma cópia para cada pessoa que assiste.** O limite costuma ser a internet de quem
  compartilha.
- **Quem está na sala pode descobrir o seu IP.** O modo privado evita isso, mas precisa de um servidor TURN.

## Créditos

- **Fotos dos temas:** Wikimedia Commons (CC0) e NASA. Autor e página de cada uma em
  [`public/fotos.js`](public/fotos.js).
- **Emojis e fontes:** Twemoji, Inter e Space Grotesk. Licenças em [`assets/LICENCAS.md`](assets/LICENCAS.md).
- **GIFs:** GIPHY.
