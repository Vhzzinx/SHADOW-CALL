# SHADOW LIVE

Calls da SHADOW COMMUNITY por VHZZINX. Cada sala comporta até oito pessoas. Cada navegador envia a mídia individualmente aos demais usando WebRTC. A qualidade depende do upload de quem transmite e da quantidade de espectadores.

## Abrir no Windows

Extraia o ZIP inteiro e dê dois cliques em **Iniciar-SHADOW.cmd**. Mantenha a janela aberta durante o uso. O endereço padrão é http://localhost:3780. O iniciador usa Node.js 24 ou posterior. Se ele solicitar a instalação, obtenha o Node em https://nodejs.org/ e abra o iniciador novamente. Para usar o terminal, execute `node --env-file-if-exists=.env serve.mjs` dentro da pasta extraída. O projeto usa apenas módulos nativos do Node.

## Fazer a primeira call

1. Clique em **Criar sala**, escolha o apelido, o nome e a visibilidade da sala. Salas privadas exigem o código ou o convite. Você também pode definir uma senha.
2. Confira o medidor do microfone e a prévia da câmera. A câmera começa desligada. Selecione a opção de apenas assistir para entrar sem abrir os dispositivos.
3. Com o site publicado, clique em **Copiar convite** e envie o link no Discord. O amigo abre no navegador e escolhe seu apelido. Convites com localhost funcionam apenas no computador que hospeda a sala.
4. Use **Transmitir tela**, escolha o jogo no seletor do navegador e habilite áudio se essa opção aparecer. O espectador escolhe a prévia que quer assistir e pode abrir em tela cheia. Parar o compartilhamento mantém a conversa.
5. No painel da sala, o dono pode bloquear entradas, remover um participante ou encerrar a call. Ao sair sem encerrar, o controle passa a outro participante ativo.

## Publicar em HTTPS para a guilda

O pacote inclui o aplicativo, Caddy para HTTPS e coturn para retransmitir mídia quando dois participantes não conseguem uma conexão direta. Para a configuração incluída, use um servidor Linux com IPv4 público na interface de rede, Docker Compose e OpenSSL.

1. Crie um registro DNS A do seu domínio apontando diretamente para o IPv4 do servidor. Se usar um provedor DNS com proxy HTTP, mantenha esse registro em modo apenas DNS para permitir o tráfego do TURN.
2. Libere no servidor e no firewall da hospedagem as portas TCP 80 e 443 para o site, TCP e UDP 3478 para TURN e UDP 49160–49260 para o retransmissor.
3. No servidor, dentro da pasta extraída, execute o comando abaixo substituindo o domínio e o IPv4 pelos seus.

```sh
sh publicar.sh call.seudominio.com.br 203.0.113.10
```

O script gera o segredo de TURN, grava as configurações locais e inicia os três serviços. Caddy solicita o certificado automaticamente. Confira o resultado com `docker compose --profile relay logs --tail=80`. Quando o certificado estiver pronto, abra o domínio com HTTPS e crie o convite nele. Em uma instalação existente, atualize os serviços usando `docker compose --profile relay up -d --build`.

Para usar um coturn externo compatível com credenciais temporárias, copie `.env.example` para `.env`, defina DOMAIN, TURN_SECRET e TURN_URLS e execute `docker compose up -d --build`. Para redes que restringem TURN a TLS na porta 443, configure um serviço TURN/TLS com certificado e endereço dedicados e inclua sua URL turns em TURN_URLS.

| Variável | Uso |
| --- | --- |
| DOMAIN | Domínio público usado pelo Caddy para HTTPS. |
| TURN_URLS | URLs turn ou turns separadas por vírgula. |
| TURN_SECRET | Segredo compartilhado com coturn. O servidor emite credenciais temporárias para os participantes. |
| STUN_URLS | Servidores STUN separados por vírgula. O padrão usa o STUN público do Google. |
| HOST, PORT | Interface e porta do servidor Node. Padrão local 127.0.0.1 e 3780. |
| DB_PATH | Caminho do SQLite. No Compose, os dados ficam em volume persistente. |
| TRUST_PROXY | O Compose usa 1 atrás do Caddy, que substitui o cabeçalho de IP. Mantenha a porta do aplicativo acessível somente pelo proxy. |

## Verificação

Execute `node --test backend.test.mjs` para verificar criação, senha, sessões, chat, sinalização, estado de mídia, alteração do dono, bloqueio, remoção, encerramento e geração de credenciais TURN. Esse teste passou com três sessões independentes.

O lobby abriu no navegador. Um teste separado com duas conexões WebRTC no mesmo navegador recebeu pacotes de áudio e quadros de vídeo de fontes sintéticas, incluindo duas transmissões simultâneas. O áudio da chamada continuou após parar uma transmissão.

Para o aceite final, abra o convite HTTPS no PC por Wi-Fi e no telefone por 4G/5G. Confira voz nos dois sentidos, texto no chat, captura do jogo real, seleção da live, tela cheia e continuidade da voz depois de parar a tela. A publicação pública, o retransmissor externo, os dispositivos físicos e a chamada entre essas duas redes ainda precisam ser validados.
