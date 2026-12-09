-- =====================================================================
--  RPCONTROL 2 · Exército de Solano
--  Banco do sistema novo (mesmo projeto Supabase dos painéis atuais).
--  Tabelas novas com prefixo rc_ — nada do rpcontrol, do painel do TEN-GEN
--  ou do NPM é alterado. Os dados antigos são COPIADOS pelo botão
--  "Importar dados antigos" (função rc_importar), só quando o ADM quiser.
--
--  Como usar: Supabase → SQL Editor → New query → cole TODO este arquivo → Run.
--  Pode rodar de novo quando o arquivo for atualizado: os dados não se perdem.
--
--  Cargos: pendente · adm (Administrador, sem patente, edita tudo) · defm ·
--          cmd (1º/2º Comando de um setor) · tengen · celgen (Coronel) ·
--          adjunto · federal.  A marca "adm" também pode ser dada a outro cargo.
--  A PRIMEIRA conta criada vira Administrador. As outras ficam
--  "pendente" até o ADM liberar e escolher o cargo.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Contas
-- ---------------------------------------------------------------------
create table if not exists public.rc_contas (
  user_id   uuid primary key references auth.users on delete cascade,
  email     text not null default '',
  qra       text not null check (length(qra) between 1 and 40),
  dc        text not null default '',
  cargo     text not null default 'pendente'
            check (cargo in ('pendente','adm','defm','cmd','tengen','celgen','adjunto','federal')),
  funcao    text check (funcao in ('1CMD','2CMD')),
  setor     text check (setor in ('Sul','Norte','Leste','Centro')),
  adm       boolean not null default false,
  criado_em timestamptz not null default now()
);

alter table public.rc_contas add column if not exists bloqueado boolean not null default false;

-- Acessos de cada cargo (o Administrador muda na área de Administração).
-- Abas: defm, setores, mov, sol, geral.
-- Capacidades: todos_setores (ver a base toda), presenca_todos (marcar presença em qualquer setor),
--              setorizar (setorizar e transferir), editar_efetivos (cadastrar/editar/tirar efetivos).
-- O Comando sempre vê e marca presença no PRÓPRIO setor. O Administrador pode tudo.
create table if not exists public.rc_acessos (
  cargo text primary key check (cargo in ('defm','cmd','tengen','celgen','adjunto','federal')),
  perms jsonb not null default '{}'::jsonb,
  atualizado_em timestamptz not null default now()
);
insert into public.rc_acessos (cargo, perms) values
  ('defm',    '{"defm":true}'),
  ('cmd',     '{"setores":true,"sol":true,"tirar_proprio":true}'),
  ('tengen',  '{"defm":true,"setores":true,"mov":true,"sol":true,"geral":true,"todos_setores":true,"presenca_todos":true,"setorizar":true}'),
  ('celgen',  '{"sol":true,"geral":true,"todos_setores":true}'),
  ('adjunto', '{"sol":true,"geral":true,"todos_setores":true}'),
  ('federal', '{"defm":true,"setores":true,"mov":true,"sol":true,"geral":true,"todos_setores":true,"presenca_todos":true,"setorizar":true}')
on conflict (cargo) do nothing;
-- Migração: o Comando pode tirar efetivo do próprio setor (só liga se o ADM ainda não decidiu)
update public.rc_acessos set perms = perms || '{"tirar_proprio":true}' where cargo = 'cmd' and not (perms ? 'tirar_proprio');

-- Registro de atividades (só o Administrador lê)
create table if not exists public.rc_log (
  id      bigserial primary key,
  quando  timestamptz not null default now(),
  quem    text not null default '',
  acao    text not null,
  detalhe text not null default ''
);
create index if not exists rc_log_quando_idx on public.rc_log (quando desc);

-- Migração: cargo "adm" (administrador, sem patente)
do $$ begin
  alter table public.rc_contas drop constraint if exists rc_contas_cargo_check;
  alter table public.rc_contas add constraint rc_contas_cargo_check
    check (cargo in ('pendente','adm','defm','cmd','tengen','celgen','adjunto','federal'));
end $$;

create or replace function public.rc_eu() returns public.rc_contas
language sql stable security definer set search_path = public as $$
  select * from public.rc_contas where user_id = auth.uid();
$$;
create or replace function public.rc_cargo() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select case when bloqueado then 'bloqueado' else cargo end from public.rc_contas where user_id = auth.uid()), 'nenhum');
$$;
create or replace function public.rc_adm() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select (adm or cargo = 'adm') and not bloqueado from public.rc_contas where user_id = auth.uid()), false);
$$;
-- Pode usar uma aba/capacidade? (lê a tabela de acessos do cargo)
create or replace function public.rc_pode(p_chave text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select case when c.bloqueado then false
                               when c.adm or c.cargo = 'adm' then true
                               else coalesce((a.perms ->> p_chave)::boolean, false) end
                     from public.rc_contas c left join public.rc_acessos a on a.cargo = c.cargo
                    where c.user_id = auth.uid()), false);
$$;
-- Enxerga a base toda (todos os setores)
create or replace function public.rc_alto() returns boolean
language sql stable security definer set search_path = public as $$
  select public.rc_pode('todos_setores');
$$;
-- Pode ver o setor: quem vê a base toda, ou o comando daquele setor
create or replace function public.rc_ve_setor(p_setor text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.rc_alto() or coalesce((select cargo = 'cmd' and setor = p_setor and not bloqueado
                   from public.rc_contas where user_id = auth.uid()), false);
$$;
-- Pode marcar presença no setor: o comando dele, ou quem tem "presenca_todos"
create or replace function public.rc_marca_setor(p_setor text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.rc_pode('presenca_todos') or coalesce((select cargo = 'cmd' and setor = p_setor and not bloqueado
                   from public.rc_contas where user_id = auth.uid()), false);
$$;
create or replace function public.rc_ve_defm() returns boolean
language sql stable security definer set search_path = public as $$
  select public.rc_pode('defm');
$$;
-- Anota no registro de atividades (uso interno das funções)
create or replace function public.rc_anotar(p_acao text, p_detalhe text) returns void
language sql security definer set search_path = public as $$
  insert into public.rc_log (quem, acao, detalhe)
  values (coalesce((select qra from public.rc_contas where user_id = auth.uid()), 'sistema'), p_acao, coalesce(p_detalhe, ''));
$$;

-- Chamada logo após criar a conta. A primeira conta vira ADM / Tenente General.
create or replace function public.rc_registrar(p_qra text, p_dc text) returns text
language plpgsql security definer set search_path = public as $$
declare q text := trim(coalesce(p_qra, '')); em text;
begin
  if auth.uid() is null then raise exception 'Entre primeiro.'; end if;
  if length(q) < 1 or length(q) > 40 then raise exception 'QRA inválido.'; end if;
  if exists (select 1 from rc_contas where user_id = auth.uid()) then return (select cargo from rc_contas where user_id = auth.uid()); end if;
  select email into em from auth.users where id = auth.uid();
  lock table rc_contas in exclusive mode;
  if not exists (select 1 from rc_contas) then
    insert into rc_contas (user_id, email, qra, dc, cargo, adm) values (auth.uid(), coalesce(em,''), q, trim(coalesce(p_dc,'')), 'adm', true);
    return 'adm';
  end if;
  insert into rc_contas (user_id, email, qra, dc) values (auth.uid(), coalesce(em,''), q, trim(coalesce(p_dc,'')));
  return 'pendente';
end $$;

-- ADM define o cargo de uma conta (e libera quem está pendente)
create or replace function public.rc_definir_conta(p_user uuid, p_cargo text, p_funcao text, p_setor text, p_adm boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not rc_adm() then raise exception 'Só o ADM.'; end if;
  if p_cargo = 'cmd' and (p_setor is null or p_funcao is null) then raise exception 'Comando precisa de setor e função.'; end if;
  if p_user = auth.uid() and not coalesce(p_adm, false) and (select count(*) from rc_contas where adm and user_id <> auth.uid()) = 0 then
    raise exception 'O sistema precisa de pelo menos um ADM.';
  end if;
  if p_cargo = 'adm' then p_adm := true; end if;
  update rc_contas set cargo = p_cargo,
         funcao = case when p_cargo = 'cmd' then p_funcao end,
         setor  = case when p_cargo = 'cmd' then p_setor end,
         adm    = coalesce(p_adm, false)
   where user_id = p_user;
  perform rc_sync_comando(p_user);
  perform rc_anotar('Definiu cargo', (select qra from rc_contas where user_id = p_user) || ' → ' || case p_cargo when 'adm' then 'Administrador' when 'defm' then 'DEFM' when 'cmd' then 'Comando' when 'tengen' then 'Tenente General'
          when 'celgen' then 'Coronel General' when 'adjunto' then 'General Adjunto' when 'federal' then 'Federal' else p_cargo end
          || coalesce(' ' || p_funcao, '') || coalesce(' · ' || p_setor, '') || case when coalesce(p_adm,false) then ' · ADM' else '' end);
end $$;

create or replace function public.rc_remover_conta(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not rc_adm() then raise exception 'Só o ADM.'; end if;
  if p_user = auth.uid() then raise exception 'Você não pode remover a própria conta.'; end if;
  perform rc_anotar('Removeu conta', (select qra from rc_contas where user_id = p_user));
  delete from rc_contas where user_id = p_user;
end $$;

-- ---------------------------------------------------------------------
-- Administração: bloquear, redefinir senha, salvar acessos
-- ---------------------------------------------------------------------
create or replace function public.rc_bloquear(p_user uuid, p_bloquear boolean) returns void
language plpgsql security definer set search_path = public, auth as $$
begin
  if not rc_adm() then raise exception 'Só o Administrador.'; end if;
  if p_user = auth.uid() then raise exception 'Você não pode bloquear a própria conta.'; end if;
  update public.rc_contas set bloqueado = p_bloquear where user_id = p_user;
  -- impede também o login (quando a coluna existe no Supabase)
  if exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'users' and column_name = 'banned_until') then
    execute 'update auth.users set banned_until = $1 where id = $2'
      using (case when p_bloquear then 'infinity'::timestamptz else null end), p_user;
  end if;
  perform rc_anotar(case when p_bloquear then 'Bloqueou conta' else 'Desbloqueou conta' end, (select qra from public.rc_contas where user_id = p_user));
end $$;

create or replace function public.rc_redefinir_senha(p_user uuid, p_senha text) returns void
language plpgsql security definer set search_path = public, extensions, auth as $$
begin
  if not rc_adm() then raise exception 'Só o Administrador.'; end if;
  if length(coalesce(p_senha,'')) < 6 then raise exception 'A senha precisa ter pelo menos 6 caracteres.'; end if;
  update auth.users set encrypted_password = crypt(p_senha, gen_salt('bf')), updated_at = now() where id = p_user;
  perform rc_anotar('Redefiniu senha', (select qra from public.rc_contas where user_id = p_user));
end $$;

create or replace function public.rc_salvar_acessos(p_cargo text, p_perms jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not rc_adm() then raise exception 'Só o Administrador.'; end if;
  insert into rc_acessos (cargo, perms, atualizado_em) values (p_cargo, p_perms, now())
  on conflict (cargo) do update set perms = excluded.perms, atualizado_em = now();
  perform rc_anotar('Mudou acessos', case p_cargo when 'defm' then 'DEFM' when 'cmd' then 'Comando' when 'tengen' then 'Tenente General'
          when 'celgen' then 'Coronel General' when 'adjunto' then 'General Adjunto' when 'federal' then 'Federal' else p_cargo end);
end $$;

-- ---------------------------------------------------------------------
-- Efetivos dos setores
-- ---------------------------------------------------------------------
create table if not exists public.rc_efetivos (
  id         uuid primary key default gen_random_uuid(),
  qra        text not null check (length(qra) between 1 and 60),
  dc         text not null default '',
  patente    int  not null default 0 check (patente between 0 and 13),
  setor      text not null check (setor in ('Sul','Norte','Leste','Centro')),
  funcao     text check (funcao in ('1CMD','2CMD','1AUX','2AUX')),
  ativo      boolean not null default true,
  origem     text not null default 'rc',
  origem_id  uuid unique,
  criado_em  timestamptz not null default now()
);
create index if not exists rc_efetivos_setor_idx on public.rc_efetivos (setor) where ativo;

-- DEFM (antigo NPM): efetivos em formação
create table if not exists public.rc_defm (
  id             uuid primary key default gen_random_uuid(),
  qra            text not null check (length(qra) between 1 and 60),
  dc             text not null default '',
  nivel          text not null default 'ini' check (nivel in ('ini','ava','set','off')),
  entrada        date not null default current_date,
  recrutado_por  text not null default '',
  obs            text not null default '',
  setorizado     boolean not null default false,
  setor_destino  text check (setor_destino in ('Sul','Norte','Leste','Centro')),
  setorizado_em  timestamptz,
  origem_id      uuid unique,
  criado_em      timestamptz not null default now()
);

-- Migração: auxiliares da DEFM (equipe que ajuda na formação, separada dos recrutas)
alter table public.rc_defm add column if not exists auxiliar boolean not null default false;

-- Migração: nível OFF na DEFM (efetivo há dias sem entrar no RP) e desde quando
alter table public.rc_defm add column if not exists off_desde date;
do $$ begin
  alter table public.rc_defm drop constraint if exists rc_defm_nivel_check;
  alter table public.rc_defm add constraint rc_defm_nivel_check check (nivel in ('ini','ava','set','off'));
end $$;
create or replace function public.rc_defm_off() returns trigger
language plpgsql as $$
begin
  if new.nivel = 'off' then
    if tg_op = 'INSERT' then new.off_desde := coalesce(new.off_desde, current_date);
    elsif old.nivel <> 'off' then new.off_desde := current_date; end if;
  else
    new.off_desde := null;
  end if;
  return new;
end $$;
drop trigger if exists rc_defm_off on public.rc_defm;
create trigger rc_defm_off before insert or update of nivel on public.rc_defm for each row execute function public.rc_defm_off();


-- Lista de presença do Roubo do Arsenal (p = presente, j = justificado, o = off)
create table if not exists public.rc_presencas (
  data        date not null,
  hora        int  not null check (hora in (11,13,15,17,19)),
  setor       text not null check (setor in ('Sul','Norte','Leste','Centro')),
  efetivo_id  uuid not null references public.rc_efetivos on delete cascade,
  status      text not null check (status in ('p','j','o')),
  marcado_por text not null default '',
  marcado_em  timestamptz not null default now(),
  primary key (data, hora, efetivo_id)
);
create index if not exists rc_presencas_data_idx on public.rc_presencas (data);

-- Solicitações dos comandos (farda, punição, férias) com o caminho de aprovação
create table if not exists public.rc_solicitacoes (
  id           uuid primary key default gen_random_uuid(),
  tipo         text not null check (tipo in ('farda','punicao','ferias')),
  efetivo_id   uuid references public.rc_efetivos on delete set null,
  efetivo_nome text not null default '',
  setor        text not null,
  de_patente   int,
  para_patente int,
  dias         int check (dias in (1,3,7)),
  motivo       text not null default '',
  etapa        text not null check (etapa in ('ten','cel','adj')),
  status       text not null default 'pend' check (status in ('pend','ok','rec')),
  trilha       jsonb not null default '[]'::jsonb,
  pedido_por   uuid,
  pedido_nome  text not null default '',
  criado_em    timestamptz not null default now()
);
create index if not exists rc_solicitacoes_status_idx on public.rc_solicitacoes (status, etapa);

-- Histórico de movimentações (setorização, transferência, subida de farda)
create table if not exists public.rc_movimentacoes (
  id           uuid primary key default gen_random_uuid(),
  tipo         text not null check (tipo in ('setor','transf','farda','saida')),
  efetivo_nome text not null default '',
  de           text not null default '',
  para         text not null default '',
  motivo       text not null default '',
  por_nome     text not null default '',
  criado_em    timestamptz not null default now()
);
-- Migração: tipo "saida" (efetivo tirado do setor)
do $$ begin
  alter table public.rc_movimentacoes drop constraint if exists rc_movimentacoes_tipo_check;
  alter table public.rc_movimentacoes add constraint rc_movimentacoes_tipo_check check (tipo in ('setor','transf','farda','saida'));
end $$;

-- ---------------------------------------------------------------------
-- Ações (validam o cargo de quem chama)
-- ---------------------------------------------------------------------
-- Setorizar quem a DEFM marcou como "set": vira efetivo do setor
create or replace function public.rc_setorizar(p_defm uuid, p_setor text) returns void
language plpgsql security definer set search_path = public as $$
declare d rc_defm; eu rc_contas := rc_eu();
begin
  if not rc_pode('setorizar') then raise exception 'Sem permissão.'; end if;
  if p_setor not in ('Sul','Norte','Leste','Centro') then raise exception 'Setor inválido.'; end if;
  select * into d from rc_defm where id = p_defm for update;
  if not found or d.setorizado then raise exception 'Efetivo não está aguardando setorização.'; end if;
  insert into rc_efetivos (qra, dc, patente, setor, origem) values (d.qra, d.dc, 0, p_setor, 'defm');
  update rc_defm set setorizado = true, setor_destino = p_setor, setorizado_em = now() where id = p_defm;
  insert into rc_movimentacoes (tipo, efetivo_nome, de, para, por_nome) values ('setor', d.qra, 'DEFM', p_setor, eu.qra);
  perform rc_anotar('Setorizou', d.qra || ' → Setor ' || p_setor);
end $$;

-- Transferir um efetivo de setor
create or replace function public.rc_transferir(p_efetivo uuid, p_setor text, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare e rc_efetivos; eu rc_contas := rc_eu();
begin
  if not rc_pode('setorizar') then raise exception 'Sem permissão.'; end if;
  if p_setor not in ('Sul','Norte','Leste','Centro') then raise exception 'Setor inválido.'; end if;
  select * into e from rc_efetivos where id = p_efetivo for update;
  if not found then raise exception 'Efetivo não encontrado.'; end if;
  if e.setor = p_setor then raise exception 'O efetivo já está nesse setor.'; end if;
  update rc_efetivos set setor = p_setor, funcao = null where id = p_efetivo;
  insert into rc_movimentacoes (tipo, efetivo_nome, de, para, motivo, por_nome)
  values ('transf', e.qra, e.setor, p_setor, trim(coalesce(p_motivo,'')), eu.qra);
  perform rc_anotar('Transferiu', e.qra || ': ' || e.setor || ' → ' || p_setor);
end $$;

-- Caminho de cada tipo de solicitação (a última etapa decide)
create or replace function public.rc_fluxo(p_tipo text) returns text[]
language sql immutable as $$
  select case p_tipo when 'farda' then array['ten','adj']
                     when 'punicao' then array['ten','cel']
                     else array['ten','cel','adj'] end;
$$;
create or replace function public.rc_cargo_da_etapa(p_etapa text) returns text
language sql immutable as $$
  select case p_etapa when 'ten' then 'tengen' when 'cel' then 'celgen' else 'adjunto' end;
$$;

-- Comando abre uma solicitação para um efetivo do próprio setor
create or replace function public.rc_solicitar(p_tipo text, p_efetivo uuid, p_para int, p_dias int, p_motivo text) returns uuid
language plpgsql security definer set search_path = public as $$
declare e rc_efetivos; eu rc_contas := rc_eu(); novo uuid; m text := trim(coalesce(p_motivo,''));
begin
  if eu.user_id is null or eu.bloqueado then raise exception 'Sem acesso.'; end if;
  select * into e from rc_efetivos where id = p_efetivo and ativo;
  if not found then raise exception 'Efetivo não encontrado.'; end if;
  if not ((eu.cargo = 'cmd' and eu.setor = e.setor) or rc_alto()) then raise exception 'Você só pode pedir para o seu setor.'; end if;
  if p_tipo not in ('farda','punicao','ferias') then raise exception 'Tipo inválido.'; end if;
  if p_tipo = 'farda' and (p_para is null or p_para <= e.patente or p_para > 13) then raise exception 'Escolha uma patente acima da atual.'; end if;
  if p_tipo in ('punicao','ferias') and m = '' then raise exception 'Informe o motivo.'; end if;
  if p_tipo = 'ferias' and coalesce(p_dias, 0) not in (1,3,7) then raise exception 'Escolha 1, 3 ou 7 dias.'; end if;
  insert into rc_solicitacoes (tipo, efetivo_id, efetivo_nome, setor, de_patente, para_patente, dias, motivo, etapa, pedido_por, pedido_nome)
  values (p_tipo, e.id, e.qra, e.setor,
          case when p_tipo = 'farda' then e.patente end, case when p_tipo = 'farda' then p_para end,
          case when p_tipo = 'ferias' then p_dias end, m, (rc_fluxo(p_tipo))[1], auth.uid(), eu.qra)
  returning id into novo;
  perform rc_anotar('Pediu ' || case p_tipo when 'farda' then 'subida de farda' when 'punicao' then 'punição' else 'férias' end, e.qra || ' · Setor ' || e.setor);
  return novo;
end $$;

-- Quem está na etapa repassa ('fwd'), aprova ('ok') ou recusa ('rec')
create or replace function public.rc_responder(p_id uuid, p_acao text) returns text
language plpgsql security definer set search_path = public as $$
declare s rc_solicitacoes; eu rc_contas := rc_eu(); f text[]; pos int; prox text; nome_etapa text;
begin
  select * into s from rc_solicitacoes where id = p_id for update;
  if not found or s.status <> 'pend' then raise exception 'Solicitação não está pendente.'; end if;
  if eu.user_id is null or eu.bloqueado then raise exception 'Sem acesso.'; end if;
  if not (eu.cargo = rc_cargo_da_etapa(s.etapa) or eu.cargo in ('federal','adm') or eu.adm) then raise exception 'Esta solicitação não está com você.'; end if;
  f := rc_fluxo(s.tipo); pos := array_position(f, s.etapa); prox := f[pos + 1];
  nome_etapa := case s.etapa when 'ten' then 'Tenente' when 'cel' then 'Coronel' else 'Adjunto' end;
  if p_acao = 'fwd' then
    if prox is null then raise exception 'Esta é a última etapa: aprove ou recuse.'; end if;
    update rc_solicitacoes set etapa = prox,
      trilha = trilha || jsonb_build_array(jsonb_build_array(nome_etapa, eu.qra, 'repassou', now())) where id = p_id;
    perform rc_anotar('Repassou solicitação', s.tipo || ' · ' || s.efetivo_nome);
    return 'repassada';
  elsif p_acao in ('ok','rec') then
    if p_acao = 'ok' and prox is not null then raise exception 'Repasse para a próxima etapa.'; end if;
    update rc_solicitacoes set status = p_acao,
      trilha = trilha || jsonb_build_array(jsonb_build_array(nome_etapa, eu.qra, case when p_acao = 'ok' then 'aprovou' else 'recusou' end, now())) where id = p_id;
    if p_acao = 'ok' and s.tipo = 'farda' and s.efetivo_id is not null then
      update rc_efetivos set patente = s.para_patente where id = s.efetivo_id;
      insert into rc_movimentacoes (tipo, efetivo_nome, de, para, por_nome)
      values ('farda', s.efetivo_nome, s.de_patente::text, s.para_patente::text, eu.qra);
    end if;
    perform rc_anotar(case when p_acao = 'ok' then 'Aprovou solicitação' else 'Recusou solicitação' end, s.tipo || ' · ' || s.efetivo_nome);
    return p_acao;
  end if;
  raise exception 'Ação inválida.';
end $$;

-- ---------------------------------------------------------------------
-- Importar os dados dos painéis antigos (só copia; roda quantas vezes quiser)
-- ---------------------------------------------------------------------
create or replace function public.rc_importar() returns text
language plpgsql security definer set search_path = public as $$
declare n_ef int := 0; n_defm int := 0; n_pres int := 0; x int;
begin
  if not rc_adm() then raise exception 'Só o ADM.'; end if;
  -- efetivos ativos do rpcontrol nos 4 setores
  if to_regclass('public.membros') is not null and to_regclass('public.setores') is not null then
    execute $q$
      insert into rc_efetivos (qra, dc, patente, setor, funcao, origem, origem_id)
      select m.nome, coalesce(m.discord,''), m.patente, initcap(lower(trim(s.nome))), m.funcao, 'rpcontrol', m.id
        from membros m join setores s on s.id = m.setor_id
       where m.status = 'ativo' and initcap(lower(trim(s.nome))) in ('Sul','Norte','Leste','Centro')
      on conflict (origem_id) do nothing $q$;
    get diagnostics n_ef = row_count;
  end if;
  if to_regclass('public.npm_efetivos') is not null then
    -- já setorizados pelo painel do TEN-GEN viram efetivos do setor
    execute $q$
      insert into rc_efetivos (qra, dc, setor, origem, origem_id)
      select n.qra, n.dc, n.setor_destino, 'npm', n.id from npm_efetivos n
       where n.setor_destino is not null
         and not exists (select 1 from rc_efetivos r where r.setor = n.setor_destino and lower(r.qra) = lower(n.qra))
      on conflict (origem_id) do nothing $q$;
    get diagnostics x = row_count; n_ef := n_ef + x;
    -- quem ainda está em formação vai para a DEFM
    execute $q$
      insert into rc_defm (qra, dc, nivel, entrada, recrutado_por, obs, origem_id)
      select n.qra, n.dc, case n.nivel when 'avancado' then 'ava' when 'setorizar' then 'set' else 'ini' end,
             coalesce(n.data_entrada, n.criado_em::date), coalesce(n.recrutado_por,''), n.obs, n.id
        from npm_efetivos n where n.setor_destino is null
      on conflict (origem_id) do nothing $q$;
    get diagnostics n_defm = row_count;
  end if;
  -- presenças do Arsenal do rpcontrol
  if to_regclass('public.arsenal_presencas') is not null and to_regclass('public.arsenal') is not null then
    execute $q$
      insert into rc_presencas (data, hora, setor, efetivo_id, status, marcado_por)
      select a.data, a.hora, r.setor, r.id, case ap.status when 'justificado' then 'j' when 'inativo' then 'o' else 'p' end, 'importado'
        from arsenal_presencas ap join arsenal a on a.id = ap.arsenal_id join rc_efetivos r on r.origem_id = ap.membro_id
      on conflict do nothing $q$;
    get diagnostics n_pres = row_count;
  end if;
  -- presenças marcadas no painel do TEN-GEN
  if to_regclass('public.tg_presencas') is not null then
    execute $q$
      insert into rc_presencas (data, hora, setor, efetivo_id, status, marcado_por)
      select t.data, t.horario, r.setor, r.id, 'p', 'importado'
        from tg_presencas t join rc_efetivos r
          on r.origem_id::text = case when t.efetivo_key like 'npm-%' then substr(t.efetivo_key, 5) else t.efetivo_key end
      on conflict do nothing $q$;
    get diagnostics x = row_count; n_pres := n_pres + x;
  end if;
  perform rc_anotar('Importou dados antigos', format('%s efetivos, %s DEFM, %s presenças', n_ef, n_defm, n_pres));
  return format('%s efetivos, %s na DEFM e %s presenças importados.', n_ef, n_defm, n_pres);
end $$;

-- ---------------------------------------------------------------------
-- DEFM: importar efetivos de uma planilha (Excel)
-- Recebe uma lista [{qra, dc, nivel, entrada, recrutado_por, obs}, ...].
-- Quem já está na DEFM ou num setor (mesmo DC ou mesmo QRA) é ignorado.
-- ---------------------------------------------------------------------
create or replace function public.rc_defm_importar(p_linhas jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare r jsonb; n_ok int := 0; n_dup int := 0; n_inv int := 0;
        v_qra text; v_dc text; v_niv text; v_ent date;
begin
  if not rc_pode('defm') then raise exception 'Sem permissão.'; end if;
  if jsonb_typeof(p_linhas) <> 'array' then raise exception 'Planilha inválida.'; end if;
  if jsonb_array_length(p_linhas) > 2000 then raise exception 'Máximo de 2000 linhas por vez.'; end if;
  perform set_config('rc.sem_log', '1', true);
  for r in select * from jsonb_array_elements(p_linhas) loop
    v_qra := left(trim(coalesce(r->>'qra', '')), 60);
    v_dc  := left(trim(coalesce(r->>'dc', '')), 60);
    if v_qra = '' then n_inv := n_inv + 1; continue; end if;
    if exists (select 1 from rc_defm where lower(qra) = lower(v_qra) or (v_dc <> '' and lower(dc) = lower(v_dc)))
       or exists (select 1 from rc_efetivos where ativo and (lower(qra) = lower(v_qra) or (v_dc <> '' and lower(dc) = lower(v_dc)))) then
      n_dup := n_dup + 1; continue;
    end if;
    v_niv := case when r->>'nivel' in ('ini','ava','set','off') then r->>'nivel' else 'ini' end;
    begin v_ent := nullif(r->>'entrada', '')::date; exception when others then v_ent := null; end;
    insert into rc_defm (qra, dc, nivel, entrada, recrutado_por, obs)
    values (v_qra, v_dc, v_niv, coalesce(v_ent, current_date),
            left(trim(coalesce(r->>'recrutado_por', '')), 60), left(trim(coalesce(r->>'obs', '')), 300));
    n_ok := n_ok + 1;
  end loop;
  perform set_config('rc.sem_log', '', true);
  perform rc_anotar('DEFM: importou planilha', format('%s novos · %s já existiam · %s sem QRA', n_ok, n_dup, n_inv));
  return format('%s importados · %s já estavam no sistema · %s linhas sem QRA', n_ok, n_dup, n_inv);
end $$;

-- ---------------------------------------------------------------------
-- Perfil: foto, banner de fundo e nome (QRA/DC) de cada conta
-- As imagens chegam já reduzidas pelo navegador (JPEG em texto).
-- ---------------------------------------------------------------------
create table if not exists public.rc_perfis (
  user_id       uuid primary key references public.rc_contas(user_id) on delete cascade,
  foto          text check (foto is null or (foto ~ '^data:image/(jpeg|png|webp);base64,' and length(foto) <= 250000)),
  banner        text check (banner is null or (banner ~ '^data:image/(jpeg|png|webp);base64,' and length(banner) <= 600000)),
  atualizado_em timestamptz not null default now()
);

-- conta ativa (liberada e não bloqueada)
create or replace function public.rc_ativo() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select cargo <> 'pendente' and not bloqueado from public.rc_contas where user_id = auth.uid()), false);
$$;

-- muda o próprio nome no painel (QRA) e o DC
create or replace function public.rc_meu_nome(p_qra text, p_dc text) returns void
language plpgsql security definer set search_path = public as $$
declare antigo text;
begin
  if not rc_ativo() then raise exception 'Sem acesso.'; end if;
  p_qra := trim(coalesce(p_qra, '')); p_dc := trim(coalesce(p_dc, ''));
  if length(p_qra) < 2 or length(p_qra) > 40 then raise exception 'O nome precisa ter de 2 a 40 caracteres.'; end if;
  if length(p_dc) > 60 then raise exception 'DC muito longo.'; end if;
  if exists (select 1 from rc_contas where lower(qra) = lower(p_qra) and user_id <> auth.uid()) then raise exception 'Já existe uma conta com esse nome.'; end if;
  select qra into antigo from rc_contas where user_id = auth.uid();
  update rc_contas set qra = p_qra, dc = p_dc where user_id = auth.uid();
  if antigo is distinct from p_qra then perform rc_anotar('Mudou o nome', antigo || ' → ' || p_qra); end if;
end $$;

-- troca a própria foto ou banner (p_dados nulo = remover)
create or replace function public.rc_minha_imagem(p_tipo text, p_dados text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not rc_ativo() then raise exception 'Sem acesso.'; end if;
  if p_tipo not in ('foto', 'banner') then raise exception 'Tipo inválido.'; end if;
  insert into rc_perfis (user_id) values (auth.uid()) on conflict (user_id) do nothing;
  if p_tipo = 'foto' then update rc_perfis set foto = p_dados, atualizado_em = now() where user_id = auth.uid();
  else update rc_perfis set banner = p_dados, atualizado_em = now() where user_id = auth.uid(); end if;
end $$;

-- perfil público de alguém: pela conta, ou pelo nome/DC (para efetivos que têm conta)
create or replace function public.rc_ver_perfil(p_user uuid, p_qra text, p_dc text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c rc_contas;
begin
  if not rc_ativo() then raise exception 'Sem acesso.'; end if;
  if p_user is not null then select * into c from rc_contas where user_id = p_user; end if;
  if c.user_id is null and coalesce(p_dc, '') <> '' then select * into c from rc_contas where lower(dc) = lower(trim(p_dc)) and cargo <> 'pendente' limit 1; end if;
  if c.user_id is null and coalesce(p_qra, '') <> '' then select * into c from rc_contas where lower(qra) = lower(trim(p_qra)) and cargo <> 'pendente' limit 1; end if;
  if c.user_id is null then return null; end if;
  return jsonb_build_object('user_id', c.user_id, 'qra', c.qra, 'dc', c.dc, 'cargo', c.cargo, 'funcao', c.funcao, 'setor', c.setor,
    'adm', c.adm, 'bloqueado', c.bloqueado, 'criado_em', c.criado_em,
    'foto', (select foto from rc_perfis where user_id = c.user_id), 'banner', (select banner from rc_perfis where user_id = c.user_id));
end $$;

-- ---------------------------------------------------------------------
-- Conta de Comando = efetivo do setor com a função de 1º/2º Comando,
-- para aparecer na lista de presença e no relatório.
-- Liga pelo mesmo DC (ou mesmo QRA); se não houver, cria o efetivo.
-- ---------------------------------------------------------------------
create or replace function public.rc_sync_comando(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c rc_contas; e rc_efetivos;
begin
  select * into c from rc_contas where user_id = p_user;
  if c.user_id is null or c.cargo <> 'cmd' or c.setor is null or c.funcao is null then return; end if;
  select * into e from rc_efetivos x
   where (coalesce(c.dc, '') <> '' and lower(x.dc) = lower(c.dc)) or lower(x.qra) = lower(c.qra)
   order by x.ativo desc, (coalesce(c.dc, '') <> '' and lower(x.dc) = lower(c.dc)) desc, x.criado_em desc limit 1;
  if e.id is null then
    insert into rc_efetivos (qra, dc, patente, setor, funcao, origem) values (c.qra, coalesce(c.dc, ''), 9, c.setor, c.funcao, 'conta');
    insert into rc_movimentacoes (tipo, efetivo_nome, de, para, motivo, por_nome) values ('setor', c.qra, 'Conta de Comando', c.setor, 'Comando do setor', 'ADM');
  elsif not (e.ativo and e.setor = c.setor and e.funcao is not distinct from c.funcao) then
    if not e.ativo or e.setor <> c.setor then
      insert into rc_movimentacoes (tipo, efetivo_nome, de, para, motivo, por_nome)
      values ('transf', e.qra, case when e.ativo then e.setor else 'Fora dos setores' end, c.setor, 'Comando do setor', 'ADM');
    end if;
    update rc_efetivos set setor = c.setor, funcao = c.funcao, ativo = true,
           dc = case when coalesce(dc, '') = '' then coalesce(c.dc, '') else dc end
     where id = e.id;
  end if;
end $$;
revoke all on function public.rc_sync_comando(uuid) from public, anon, authenticated;

-- liga as contas de Comando que já existem
do $$ declare u uuid; begin
  for u in select user_id from public.rc_contas where cargo = 'cmd' loop perform public.rc_sync_comando(u); end loop;
end $$;

-- ---------------------------------------------------------------------
-- Tirar efetivo do setor (com motivo). O Comando só no próprio setor.
-- ---------------------------------------------------------------------
create or replace function public.rc_tirar_efetivo(p_efetivo uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare eu rc_contas; e rc_efetivos;
begin
  select * into eu from rc_contas where user_id = auth.uid();
  select * into e from rc_efetivos where id = p_efetivo and ativo for update;
  if e.id is null then raise exception 'Efetivo não encontrado.'; end if;
  if not (rc_pode('editar_efetivos')
          or (eu.cargo = 'cmd' and eu.setor = e.setor and not eu.bloqueado and rc_pode('tirar_proprio'))) then
    raise exception 'Você só pode tirar efetivos do seu setor.';
  end if;
  p_motivo := trim(coalesce(p_motivo, ''));
  if length(p_motivo) < 3 then raise exception 'Escreva o motivo.'; end if;
  insert into rc_movimentacoes (tipo, efetivo_nome, de, para, motivo, por_nome)
  values ('saida', e.qra, e.setor, 'Saiu do setor', left(p_motivo, 200), eu.qra);
  update rc_efetivos set ativo = false, funcao = null where id = e.id;
end $$;

-- ---------------------------------------------------------------------
-- Registro automático de mudanças em efetivos e DEFM
-- ---------------------------------------------------------------------
create or replace function public.rc_log_efetivo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then perform rc_anotar('Cadastrou efetivo', new.qra || ' · Setor ' || new.setor);
  elsif tg_op = 'DELETE' then perform rc_anotar('Apagou efetivo', old.qra);
  elsif old.ativo and not new.ativo then perform rc_anotar('Tirou do setor', new.qra || ' · Setor ' || new.setor
          || coalesce(' · ' || (select motivo from rc_movimentacoes where tipo = 'saida' and efetivo_nome = new.qra order by criado_em desc limit 1), ''));
  elsif old.patente <> new.patente or coalesce(old.funcao,'') <> coalesce(new.funcao,'') or old.qra <> new.qra or old.dc <> new.dc then
    perform rc_anotar('Editou efetivo', new.qra);
  end if;
  return null;
end $$;
drop trigger if exists rc_efetivos_log on public.rc_efetivos;
create trigger rc_efetivos_log after insert or update or delete on public.rc_efetivos
  for each row when (pg_trigger_depth() < 2) execute function public.rc_log_efetivo();

create or replace function public.rc_log_defm() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('rc.sem_log', true), '') = '1' then return null; end if;
  if tg_op = 'INSERT' then perform rc_anotar('DEFM: cadastrou', new.qra);
  elsif tg_op = 'DELETE' then perform rc_anotar('DEFM: apagou', old.qra);
  elsif old.nivel <> new.nivel and not new.setorizado then perform rc_anotar('DEFM: mudou nível', new.qra || ' → ' || case new.nivel when 'ini' then 'Iniciante' when 'ava' then 'Avançado' when 'off' then 'OFF' else 'Setorizar' end);
  end if;
  return null;
end $$;
drop trigger if exists rc_defm_log on public.rc_defm;
create trigger rc_defm_log after insert or update or delete on public.rc_defm
  for each row execute function public.rc_log_defm();

-- ---------------------------------------------------------------------
-- Segurança (RLS)
-- ---------------------------------------------------------------------
alter table public.rc_contas        enable row level security;
alter table public.rc_efetivos      enable row level security;
alter table public.rc_defm          enable row level security;
alter table public.rc_presencas     enable row level security;
alter table public.rc_solicitacoes  enable row level security;
alter table public.rc_movimentacoes enable row level security;
alter table public.rc_acessos       enable row level security;
alter table public.rc_log           enable row level security;
alter table public.rc_perfis        enable row level security;
drop policy if exists rc_perfis_ler on public.rc_perfis;
create policy rc_perfis_ler on public.rc_perfis for select to authenticated using (user_id = auth.uid() or public.rc_ativo());
drop policy if exists rc_acessos_ler on public.rc_acessos;
create policy rc_acessos_ler on public.rc_acessos for select to authenticated using (true);
drop policy if exists rc_log_ler on public.rc_log;
create policy rc_log_ler on public.rc_log for select to authenticated using (public.rc_adm());

drop policy if exists rc_contas_ler on public.rc_contas;
create policy rc_contas_ler on public.rc_contas for select to authenticated using (user_id = auth.uid() or public.rc_adm());

drop policy if exists rc_efetivos_ler on public.rc_efetivos;
create policy rc_efetivos_ler on public.rc_efetivos for select to authenticated using (public.rc_ve_setor(setor));
drop policy if exists rc_efetivos_criar on public.rc_efetivos;
create policy rc_efetivos_criar on public.rc_efetivos for insert to authenticated with check (public.rc_pode('editar_efetivos'));
drop policy if exists rc_efetivos_editar on public.rc_efetivos;
create policy rc_efetivos_editar on public.rc_efetivos for update to authenticated using (public.rc_pode('editar_efetivos')) with check (public.rc_pode('editar_efetivos'));
drop policy if exists rc_efetivos_apagar on public.rc_efetivos;
create policy rc_efetivos_apagar on public.rc_efetivos for delete to authenticated using (public.rc_pode('editar_efetivos'));

-- DEFM: quem tem a aba DEFM vê e edita; quem tem Movimentação/Setorizar também VÊ (para setorizar)
drop policy if exists rc_defm_tudo on public.rc_defm;
drop policy if exists rc_defm_ler on public.rc_defm;
create policy rc_defm_ler on public.rc_defm for select to authenticated
  using (public.rc_ve_defm() or public.rc_pode('mov') or public.rc_pode('setorizar'));
drop policy if exists rc_defm_criar on public.rc_defm;
create policy rc_defm_criar on public.rc_defm for insert to authenticated with check (public.rc_ve_defm());
drop policy if exists rc_defm_editar on public.rc_defm;
create policy rc_defm_editar on public.rc_defm for update to authenticated using (public.rc_ve_defm()) with check (public.rc_ve_defm());
drop policy if exists rc_defm_apagar on public.rc_defm;
create policy rc_defm_apagar on public.rc_defm for delete to authenticated using (public.rc_ve_defm());

drop policy if exists rc_presencas_tudo on public.rc_presencas;
drop policy if exists rc_presencas_ler on public.rc_presencas;
create policy rc_presencas_ler on public.rc_presencas for select to authenticated using (public.rc_ve_setor(setor));
drop policy if exists rc_presencas_criar on public.rc_presencas;
create policy rc_presencas_criar on public.rc_presencas for insert to authenticated with check (public.rc_marca_setor(setor));
drop policy if exists rc_presencas_editar on public.rc_presencas;
create policy rc_presencas_editar on public.rc_presencas for update to authenticated using (public.rc_marca_setor(setor)) with check (public.rc_marca_setor(setor));
drop policy if exists rc_presencas_apagar on public.rc_presencas;
create policy rc_presencas_apagar on public.rc_presencas for delete to authenticated using (public.rc_marca_setor(setor));

drop policy if exists rc_solicitacoes_ler on public.rc_solicitacoes;
create policy rc_solicitacoes_ler on public.rc_solicitacoes for select to authenticated using (public.rc_ve_setor(setor) or public.rc_pode('sol'));

drop policy if exists rc_movimentacoes_ler on public.rc_movimentacoes;
create policy rc_movimentacoes_ler on public.rc_movimentacoes for select to authenticated using (public.rc_pode('mov') or public.rc_pode('geral'));

grant select on public.rc_contas, public.rc_solicitacoes, public.rc_movimentacoes, public.rc_acessos, public.rc_log, public.rc_perfis to authenticated;
grant select, insert, update, delete on public.rc_efetivos, public.rc_defm, public.rc_presencas to authenticated;
revoke all on public.rc_contas, public.rc_efetivos, public.rc_defm, public.rc_presencas,
              public.rc_solicitacoes, public.rc_movimentacoes, public.rc_acessos, public.rc_log, public.rc_perfis from anon;
revoke all on function public.rc_anotar(text,text) from public, anon, authenticated;

revoke all on function public.rc_registrar(text,text), public.rc_definir_conta(uuid,text,text,text,boolean),
  public.rc_remover_conta(uuid), public.rc_setorizar(uuid,text), public.rc_transferir(uuid,text,text),
  public.rc_solicitar(text,uuid,int,int,text), public.rc_responder(uuid,text), public.rc_importar(), public.rc_defm_importar(jsonb), public.rc_tirar_efetivo(uuid,text),
  public.rc_bloquear(uuid,boolean), public.rc_redefinir_senha(uuid,text), public.rc_salvar_acessos(text,jsonb),
  public.rc_meu_nome(text,text), public.rc_minha_imagem(text,text), public.rc_ver_perfil(uuid,text,text), public.rc_ativo() from public, anon;
grant execute on function public.rc_registrar(text,text), public.rc_definir_conta(uuid,text,text,text,boolean),
  public.rc_remover_conta(uuid), public.rc_setorizar(uuid,text), public.rc_transferir(uuid,text,text),
  public.rc_solicitar(text,uuid,int,int,text), public.rc_responder(uuid,text), public.rc_importar(), public.rc_defm_importar(jsonb), public.rc_tirar_efetivo(uuid,text),
  public.rc_bloquear(uuid,boolean), public.rc_redefinir_senha(uuid,text), public.rc_salvar_acessos(text,jsonb),
  public.rc_eu(), public.rc_cargo(), public.rc_adm(), public.rc_alto(), public.rc_ve_setor(text), public.rc_ve_defm(),
  public.rc_pode(text), public.rc_marca_setor(text),
  public.rc_meu_nome(text,text), public.rc_minha_imagem(text,text), public.rc_ver_perfil(uuid,text,text), public.rc_ativo()
  to authenticated;
