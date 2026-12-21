-- Executar uma vez no SQL Editor do Supabase, após publicar o código.
-- A mudança é aditiva: nunca renumera nem altera IDs ou palpites existentes.
BEGIN;
ALTER TABLE public.rodadas ADD COLUMN IF NOT EXISTS ordem_jogos jsonb;
ALTER TABLE public.rodadas ADD COLUMN IF NOT EXISTS ordem_bloqueada boolean NOT NULL DEFAULT false;
ALTER TABLE public.bilhetes ADD COLUMN IF NOT EXISTS ordem_jogos_snapshot jsonb;

-- Rodadas históricas com qualquer bilhete ficam bloqueadas permanentemente.
UPDATE public.rodadas r SET ordem_bloqueada=true
WHERE NOT r.ordem_bloqueada AND EXISTS (SELECT 1 FROM public.bilhetes b WHERE b.rodada_id=r.id);

-- Lista de IDs reais na ordem efetiva. Novos jogos entram no final.
CREATE OR REPLACE FUNCTION public.gdp_ordem_efetiva(p_rodada bigint, p_ordem jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=public AS $$
  SELECT COALESCE(jsonb_agg(j.id::text ORDER BY o.pos NULLS LAST,j.id),'[]'::jsonb)
  FROM public.jogos j
  LEFT JOIN LATERAL (
    SELECT min(a.n) AS pos FROM jsonb_array_elements_text(COALESCE(p_ordem,'[]'::jsonb)) WITH ORDINALITY a(v,n)
    WHERE a.v=j.id::text
  ) o ON true
  WHERE j.rodada_id=p_rodada;
$$;
REVOKE ALL ON FUNCTION public.gdp_ordem_efetiva(bigint,jsonb) FROM PUBLIC, anon, authenticated;

-- Não permitir que clientes públicos alterem a ordenação nem desfaçam a trava.
CREATE OR REPLACE FUNCTION public.gdp_proteger_ordem() RETURNS trigger
LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
  IF current_user NOT IN ('postgres','supabase_admin','service_role') THEN
    IF TG_OP='INSERT' THEN
      IF NEW.ordem_jogos IS NOT NULL OR NEW.ordem_bloqueada THEN RAISE EXCEPTION 'Ordenação protegida.'; END IF;
    ELSIF NEW.ordem_jogos IS DISTINCT FROM OLD.ordem_jogos OR NEW.ordem_bloqueada IS DISTINCT FROM OLD.ordem_bloqueada THEN
      RAISE EXCEPTION 'Ordenação protegida.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS gdp_proteger_ordem ON public.rodadas;
CREATE TRIGGER gdp_proteger_ordem BEFORE INSERT OR UPDATE ON public.rodadas
FOR EACH ROW EXECUTE FUNCTION public.gdp_proteger_ordem();

-- Mesmo lock da rodada na gravação de bilhetes e na reordenação.
CREATE OR REPLACE FUNCTION public.gdp_travar_ordem_bilhete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_ordem jsonb;
BEGIN
  SELECT ordem_jogos INTO v_ordem FROM public.rodadas WHERE id=NEW.rodada_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF v_ordem IS NOT NULL AND NEW.ordem_jogos_snapshot IS DISTINCT FROM public.gdp_ordem_efetiva(NEW.rodada_id,v_ordem) THEN
    RAISE EXCEPTION 'A ordem dos jogos mudou. Atualize a página e refaça os palpites antes de confirmar.' USING ERRCODE='P0001';
  END IF;
  UPDATE public.rodadas SET ordem_bloqueada=true WHERE id=NEW.rodada_id AND NOT ordem_bloqueada;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS gdp_travar_ordem_bilhete ON public.bilhetes;
CREATE TRIGGER gdp_travar_ordem_bilhete BEFORE INSERT ON public.bilhetes
FOR EACH ROW EXECUTE FUNCTION public.gdp_travar_ordem_bilhete();

CREATE OR REPLACE FUNCTION public.gdp_reordenar_jogos(p_rodada bigint,p_ordem jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_bloqueada boolean; v_esperada jsonb; v_atual jsonb; v_n integer;
BEGIN
  SELECT ordem_bloqueada, ordem_jogos INTO v_bloqueada,v_atual FROM public.rodadas WHERE id=p_rodada FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Rodada não encontrada.'; END IF;
  IF v_bloqueada OR EXISTS(SELECT 1 FROM public.bilhetes WHERE rodada_id=p_rodada) THEN
    RAISE EXCEPTION 'A rodada já possui bilhetes. A ordem dos jogos está bloqueada.';
  END IF;
  IF p_ordem IS NULL OR jsonb_typeof(p_ordem)<>'array' THEN RAISE EXCEPTION 'Lista inválida.'; END IF;
  v_esperada:=public.gdp_ordem_efetiva(p_rodada,p_ordem);
  v_n:=jsonb_array_length(v_esperada);
  IF v_n<2 OR jsonb_array_length(p_ordem)<>v_n OR v_esperada IS DISTINCT FROM p_ordem THEN
    RAISE EXCEPTION 'A lista de jogos mudou. Atualize a rodada e tente novamente.';
  END IF;
  UPDATE public.rodadas SET ordem_jogos=p_ordem WHERE id=p_rodada;
  RETURN jsonb_build_object('ok',true,'ordem',p_ordem);
END;
$$;
REVOKE ALL ON FUNCTION public.gdp_reordenar_jogos(bigint,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gdp_reordenar_jogos(bigint,jsonb) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
