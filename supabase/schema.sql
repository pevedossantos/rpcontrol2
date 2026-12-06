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
  select coalesce((select cargo from public.rc_contas where user_id = auth.uid()), 'nenhum');
$$;
create or replace function public.rc_adm() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select adm from public.rc_contas where user_id = auth.uid()), false);
$$;
-- Tenente General para cima (ou ADM): enxerga a base toda
create or replace function public.rc_alto() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select adm or cargo in ('adm','tengen','celgen','adjunto','federal')
                   from public.rc_contas where user_id = auth.uid()), false);
$$;
-- Pode ver/mexer no setor: alto comando, ou comando daquele setor
create or replace function public.rc_ve_setor(p_setor text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.rc_alto() or coalesce((select cargo = 'cmd' and setor = p_setor
                   from public.rc_contas where user_id = auth.uid()), false);
$$;
create or replace function public.rc_ve_defm() returns boolean
language sql stable security definer set search_path = public as $$
  select public.rc_alto() or public.rc_cargo() = 'defm';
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
end $$;

create or replace function public.rc_remover_conta(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not rc_adm() then raise exception 'Só o ADM.'; end if;
  if p_user = auth.uid() then raise exception 'Você não pode remover a própria conta.'; end if;
  delete from rc_contas where user_id = p_user;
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
  nivel          text not null default 'ini' check (nivel in ('ini','ava','set')),
  entrada        date not null default current_date,
  recrutado_por  text not null default '',
  obs            text not null default '',
  setorizado     boolean not null default false,
  setor_destino  text check (setor_destino in ('Sul','Norte','Leste','Centro')),
  setorizado_em  timestamptz,
  origem_id      uuid unique,
  criado_em      timestamptz not null default now()
);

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
  tipo         text not null check (tipo in ('setor','transf','farda')),
  efetivo_nome text not null default '',
  de           text not null default '',
  para         text not null default '',
  motivo       text not null default '',
  por_nome     text not null default '',
  criado_em    timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Ações (validam o cargo de quem chama)
-- ---------------------------------------------------------------------
-- Setorizar quem a DEFM marcou como "set": vira efetivo do setor
create or replace function public.rc_setorizar(p_defm uuid, p_setor text) returns void
language plpgsql security definer set search_path = public as $$
declare d rc_defm; eu rc_contas := rc_eu();
begin
  if not rc_alto() then raise exception 'Sem permissão.'; end if;
  if p_setor not in ('Sul','Norte','Leste','Centro') then raise exception 'Setor inválido.'; end if;
  select * into d from rc_defm where id = p_defm for update;
  if not found or d.setorizado then raise exception 'Efetivo não está aguardando setorização.'; end if;
  insert into rc_efetivos (qra, dc, patente, setor, origem) values (d.qra, d.dc, 0, p_setor, 'defm');
  update rc_defm set setorizado = true, setor_destino = p_setor, setorizado_em = now() where id = p_defm;
  insert into rc_movimentacoes (tipo, efetivo_nome, de, para, por_nome) values ('setor', d.qra, 'DEFM', p_setor, eu.qra);
end $$;

-- Transferir um efetivo de setor
create or replace function public.rc_transferir(p_efetivo uuid, p_setor text, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare e rc_efetivos; eu rc_contas := rc_eu();
begin
  if not rc_alto() then raise exception 'Sem permissão.'; end if;
  if p_setor not in ('Sul','Norte','Leste','Centro') then raise exception 'Setor inválido.'; end if;
  select * into e from rc_efetivos where id = p_efetivo for update;
  if not found then raise exception 'Efetivo não encontrado.'; end if;
  if e.setor = p_setor then raise exception 'O efetivo já está nesse setor.'; end if;
  update rc_efetivos set setor = p_setor, funcao = null where id = p_efetivo;
  insert into rc_movimentacoes (tipo, efetivo_nome, de, para, motivo, por_nome)
  values ('transf', e.qra, e.setor, p_setor, trim(coalesce(p_motivo,'')), eu.qra);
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
  if eu.user_id is null then raise exception 'Entre primeiro.'; end if;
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
  return novo;
end $$;

-- Quem está na etapa repassa ('fwd'), aprova ('ok') ou recusa ('rec')
create or replace function public.rc_responder(p_id uuid, p_acao text) returns text
language plpgsql security definer set search_path = public as $$
declare s rc_solicitacoes; eu rc_contas := rc_eu(); f text[]; pos int; prox text; nome_etapa text;
begin
  select * into s from rc_solicitacoes where id = p_id for update;
  if not found or s.status <> 'pend' then raise exception 'Solicitação não está pendente.'; end if;
  if not (eu.cargo = rc_cargo_da_etapa(s.etapa) or eu.cargo = 'federal' or eu.adm) then raise exception 'Esta solicitação não está com você.'; end if;
  f := rc_fluxo(s.tipo); pos := array_position(f, s.etapa); prox := f[pos + 1];
  nome_etapa := case s.etapa when 'ten' then 'Tenente' when 'cel' then 'Coronel' else 'Adjunto' end;
  if p_acao = 'fwd' then
    if prox is null then raise exception 'Esta é a última etapa: aprove ou recuse.'; end if;
    update rc_solicitacoes set etapa = prox,
      trilha = trilha || jsonb_build_array(jsonb_build_array(nome_etapa, eu.qra, 'repassou', now())) where id = p_id;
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
  return format('%s efetivos, %s na DEFM e %s presenças importados.', n_ef, n_defm, n_pres);
end $$;

-- ---------------------------------------------------------------------
-- Segurança (RLS)
-- ---------------------------------------------------------------------
alter table public.rc_contas        enable row level security;
alter table public.rc_efetivos      enable row level security;
alter table public.rc_defm          enable row level security;
alter table public.rc_presencas     enable row level security;
alter table public.rc_solicitacoes  enable row level security;
alter table public.rc_movimentacoes enable row level security;

drop policy if exists rc_contas_ler on public.rc_contas;
create policy rc_contas_ler on public.rc_contas for select to authenticated using (user_id = auth.uid() or public.rc_adm());

drop policy if exists rc_efetivos_ler on public.rc_efetivos;
create policy rc_efetivos_ler on public.rc_efetivos for select to authenticated using (public.rc_ve_setor(setor));
drop policy if exists rc_efetivos_criar on public.rc_efetivos;
create policy rc_efetivos_criar on public.rc_efetivos for insert to authenticated with check (public.rc_alto());
drop policy if exists rc_efetivos_editar on public.rc_efetivos;
create policy rc_efetivos_editar on public.rc_efetivos for update to authenticated using (public.rc_alto()) with check (public.rc_alto());
drop policy if exists rc_efetivos_apagar on public.rc_efetivos;
create policy rc_efetivos_apagar on public.rc_efetivos for delete to authenticated using (public.rc_alto());

drop policy if exists rc_defm_tudo on public.rc_defm;
create policy rc_defm_tudo on public.rc_defm for all to authenticated using (public.rc_ve_defm()) with check (public.rc_ve_defm());

drop policy if exists rc_presencas_tudo on public.rc_presencas;
create policy rc_presencas_tudo on public.rc_presencas for all to authenticated
  using (public.rc_ve_setor(setor)) with check (public.rc_ve_setor(setor));

drop policy if exists rc_solicitacoes_ler on public.rc_solicitacoes;
create policy rc_solicitacoes_ler on public.rc_solicitacoes for select to authenticated using (public.rc_ve_setor(setor));

drop policy if exists rc_movimentacoes_ler on public.rc_movimentacoes;
create policy rc_movimentacoes_ler on public.rc_movimentacoes for select to authenticated using (public.rc_alto());

grant select on public.rc_contas, public.rc_solicitacoes, public.rc_movimentacoes to authenticated;
grant select, insert, update, delete on public.rc_efetivos, public.rc_defm, public.rc_presencas to authenticated;
revoke all on public.rc_contas, public.rc_efetivos, public.rc_defm, public.rc_presencas,
              public.rc_solicitacoes, public.rc_movimentacoes from anon;

revoke all on function public.rc_registrar(text,text), public.rc_definir_conta(uuid,text,text,text,boolean),
  public.rc_remover_conta(uuid), public.rc_setorizar(uuid,text), public.rc_transferir(uuid,text,text),
  public.rc_solicitar(text,uuid,int,int,text), public.rc_responder(uuid,text), public.rc_importar() from public, anon;
grant execute on function public.rc_registrar(text,text), public.rc_definir_conta(uuid,text,text,text,boolean),
  public.rc_remover_conta(uuid), public.rc_setorizar(uuid,text), public.rc_transferir(uuid,text,text),
  public.rc_solicitar(text,uuid,int,int,text), public.rc_responder(uuid,text), public.rc_importar(),
  public.rc_eu(), public.rc_cargo(), public.rc_adm(), public.rc_alto(), public.rc_ve_setor(text), public.rc_ve_defm()
  to authenticated;
