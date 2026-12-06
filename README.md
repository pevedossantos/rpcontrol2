# RPControl 2 · Exército de Solano

Sistema único da base: cada pessoa entra com a própria conta e vê só o que o cargo dela permite.
Front-end estático (GitHub Pages) + Supabase (banco e login). As regras de acesso ficam **no banco**.

## Abas por cargo
| Cargo | Vê |
|---|---|
| DEFM | DEFM (cadastro, níveis, relatório) |
| 1º / 2º Comando | Meu setor (efetivos, atividade, lista de presença) e Solicitações |
| Tenente General | DEFM, Setores, Movimentação, Solicitações, Geral |
| Coronel General / General Adjunto | Solicitações e Geral |
| Federal | Tudo |
| **Administrador** (sem patente) | Tudo + edita efetivos, libera contas e define cargos (toque na sua foto) |

## Caminho das solicitações
- **Subida de farda:** Comando → Tenente → **Adjunto** (aprovada, a patente muda sozinha)
- **Punição:** Comando → Tenente → **Coronel**
- **Férias (1, 3 ou 7 dias):** Comando → Tenente → Coronel → **Adjunto** (aprovadas, o efetivo fica azul "Férias")

## Atividade (últimos 7 dias, Roubo do Arsenal)
3 ou mais presenças = **Ativo** · 1 a 2 = **Meio ativo** · nenhuma = **Inativo**

## Colocar no ar
1. **Banco:** Supabase → SQL Editor → New query → cole `supabase/schema.sql` → **Run**. (Pode rodar de novo quando atualizar.)
2. **Site:** repositório → Settings → Pages → *Deploy from a branch* → **main** / **(root)** → Save.
3. **Conta ADM:** rode no SQL Editor o script **criar-conta-ADM.sql** (enviado à parte, *não* fica no GitHub). Entre com o usuário **ADM** e troque a senha em *sua foto → Trocar minha senha*.
   (Sem o script, a primeira conta criada pelo botão **Criar conta** vira Administrador.)
4. **Dados antigos:** toque na sua foto → **Importar dados antigos** (copia efetivos do rpcontrol, recrutas do NPM e presenças; não duplica).
5. **Login:** a equipe cria conta com e-mail; na tela de entrar, o campo aceita **usuário ou e-mail**.
6. Peça para a equipe criar as contas e libere cada uma em **toque na sua foto → Contas aguardando**.

> Se o Supabase estiver exigindo confirmação de e-mail, a pessoa recebe um link no e-mail antes de conseguir entrar.
> Para desligar: Supabase → Authentication → Sign In / Providers → Email → **Confirm email**.

## Arquivos
- `index.html`, `style.css`, `app.js` — o sistema
- `config.js` — URL e chave publishable do Supabase (pública por natureza)
- `sw.js`, `manifest.webmanifest`, `icone-*.png` — abre como app no celular
- `supabase/schema.sql` — tabelas (prefixo `rc_`), regras de acesso e funções
