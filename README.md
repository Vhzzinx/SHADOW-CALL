# SHADOW LIVE no GitHub Pages

O endereço para os jogadores será o publicado pelo GitHub Pages. A interface gera os convites nesse mesmo domínio e usa um servidor HTTPS separado para autenticar participantes, entregar mensagens e conectar a mídia.

1. Envie o conteúdo desta pasta para a raiz do repositório GitHub na branch main, incluindo a pasta .github. Mantenha as credenciais, arquivos .env e bancos SQLite fora do Git.
2. Publique o servidor HTTPS e o TURN seguindo o LEIA-ME.md. No .env do servidor, adicione PAGES_ORIGIN=https://SEU-USUARIO.github.io (sem barra final, sem o nome do repositório). Reaplique a configuração com docker compose --profile relay up -d --build.
3. No repositório, vá a **Settings → Pages → Source** e escolha **GitHub Actions**. Em **Settings → Secrets and variables → Actions → Variables**, crie API_BASE_URL com o endereço HTTPS público do servidor, sem caminho. Essa variável contém somente o endereço público.
4. Em **Actions → Publicar SHADOW LIVE → Run workflow**, execute na branch main. Após a conclusão, abra a URL em **Settings → Pages**. Crie a sala por esse endereço e clique em **Copiar convite**.

Para verificar as chamadas, abra o convite em dois aparelhos, um no Wi-Fi e outro nos dados móveis. Acesse a mesma sala e confira voz nos dois sentidos, tela e chat.
