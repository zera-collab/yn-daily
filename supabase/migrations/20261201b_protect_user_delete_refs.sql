-- ============================================================
-- ユーザー削除ガードの修正（20261201_protect_user_delete.sql の置き換え）
--   Supabase SQL Editor に貼り付けて実行してください。
--   何度実行しても安全（冪等）です。前の版を実行済みでもそのまま流せます。
-- ============================================================
--
-- 前の版は daily_reports.user_id と payslips.user_id しか見ていなかった。
-- しかし users は他に2箇所から参照されている:
--
--   daily_reports.approved_by -> users(id)   （承認した人）
--   payslips.created_by       -> users(id)   （明細を作成した人）
--
-- この2つには ON DELETE CASCADE が無いため、該当するユーザーを削除しようとすると
-- 外部キー違反になる。Supabase Auth はそれを "Database error deleting user" という
-- 原因の分からないメッセージに丸めてしまうので、ここで先に止めて理由を伝える。

CREATE OR REPLACE FUNCTION public.prevent_user_delete_with_history()
RETURNS TRIGGER AS $$
DECLARE
  v_reports   INT;
  v_payslips  INT;
  v_approved  INT;
  v_created   INT;
BEGIN
  -- 消すと道連れになるもの（ON DELETE CASCADE）
  SELECT count(*) INTO v_reports  FROM public.daily_reports WHERE user_id = OLD.id;
  SELECT count(*) INTO v_payslips FROM public.payslips      WHERE user_id = OLD.id;

  IF v_reports > 0 OR v_payslips > 0 THEN
    RAISE EXCEPTION
      'このユーザーには日報 % 件・給与明細 % 件が紐づいているため削除できません。支給根拠の記録が失われます。無効化して一覧から隠してください。',
      v_reports, v_payslips
      USING ERRCODE = 'restrict_violation';
  END IF;

  -- 他のデータから参照されているもの（外部キーで拒否される）
  SELECT count(*) INTO v_approved FROM public.daily_reports WHERE approved_by = OLD.id;
  SELECT count(*) INTO v_created  FROM public.payslips      WHERE created_by  = OLD.id;

  IF v_approved > 0 OR v_created > 0 THEN
    RAISE EXCEPTION
      'このユーザーは日報 % 件の承認者・給与明細 % 件の作成者として参照されているため削除できません。無効化して一覧から隠してください。',
      v_approved, v_created
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN OLD;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS prevent_user_delete_with_history ON public.users;
CREATE TRIGGER prevent_user_delete_with_history
  BEFORE DELETE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.prevent_user_delete_with_history();


-- ------------------------------------------------------------
-- ユーザーごとの「削除をブロックしている参照」の件数を返す
--
-- 管理画面で削除ボタンを出し分けるために使う。
-- PostgREST は集計関数（group by）を禁止しているため、
-- 画面側で全件取得して数えるのではなく DB 側でまとめて数える。
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.user_delete_blockers()
RETURNS TABLE (
  user_id          UUID,
  reports          BIGINT,
  payslips         BIGINT,
  approvals        BIGINT,
  created_payslips BIGINT
)
AS $$
BEGIN
  IF NOT public.check_is_admin() THEN
    RAISE EXCEPTION '管理者権限が必要です' USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN QUERY
    SELECT
      u.id,
      (SELECT count(*) FROM public.daily_reports r WHERE r.user_id     = u.id),
      (SELECT count(*) FROM public.payslips      p WHERE p.user_id     = u.id),
      (SELECT count(*) FROM public.daily_reports r WHERE r.approved_by = u.id),
      (SELECT count(*) FROM public.payslips      p WHERE p.created_by  = u.id)
    FROM public.users u;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.user_delete_blockers() FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.user_delete_blockers() TO authenticated;
