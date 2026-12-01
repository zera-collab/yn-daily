-- ============================================================
-- ユーザー削除時に給与の根拠データが巻き添えで消えるのを防ぐ
--   Supabase SQL Editor に貼り付けて実行してください。
--   何度実行しても安全（冪等）です。
-- ============================================================
--
-- daily_reports.user_id と payslips.user_id は ON DELETE CASCADE のため、
-- ユーザーを1件削除するだけで、その人の日報と給与明細が警告なく全部消える。
-- アプリ側でもチェックするが、Supabase のダッシュボードから直接削除した場合など
-- どの経路から消そうとしても止まるよう、DB 側に最後の砦を置く。
--
-- 紐づくデータが無いユーザー（テスト用アカウント等）の削除は通常どおり可能。

CREATE OR REPLACE FUNCTION public.prevent_user_delete_with_history()
RETURNS TRIGGER AS $$
DECLARE
  v_reports  INT;
  v_payslips INT;
BEGIN
  SELECT count(*) INTO v_reports  FROM public.daily_reports WHERE user_id = OLD.id;
  SELECT count(*) INTO v_payslips FROM public.payslips      WHERE user_id = OLD.id;

  IF v_reports > 0 OR v_payslips > 0 THEN
    RAISE EXCEPTION
      'このユーザーには日報 % 件・給与明細 % 件が紐づいているため削除できません。支給根拠の記録が失われます。無効化して一覧から隠してください。',
      v_reports, v_payslips
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN OLD;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS prevent_user_delete_with_history ON public.users;
CREATE TRIGGER prevent_user_delete_with_history
  BEFORE DELETE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.prevent_user_delete_with_history();
