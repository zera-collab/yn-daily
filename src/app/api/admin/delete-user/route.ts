import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { NextResponse } from 'next/server';

/**
 * ユーザーを完全に削除する。
 *
 * daily_reports / payslips は user_id が ON DELETE CASCADE のため、
 * 紐づくデータがあるユーザーを消すと支給根拠の記録まで失われる。
 * ここで件数を確認し、1件でもあれば削除を拒否する
 * （DB 側にも同じ内容の BEFORE DELETE トリガーを置いてある）。
 */
export async function POST(request: Request) {
    try {
        // 1. 呼び出し元の権限チェック
        const supabase = await createClient();
        const { data: { user: currentUser } } = await supabase.auth.getUser();

        if (!currentUser) {
            return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
        }

        const { data: roleData } = await supabase
            .from('users')
            .select('role')
            .eq('id', currentUser.id)
            .single();

        if (roleData?.role !== 'admin') {
            return NextResponse.json({ error: '管理者権限が必要です' }, { status: 403 });
        }

        const { userId } = await request.json();
        if (!userId) {
            return NextResponse.json({ error: 'userId が指定されていません' }, { status: 400 });
        }
        if (userId === currentUser.id) {
            return NextResponse.json({ error: '自分自身は削除できません' }, { status: 400 });
        }

        const adminClient = createAdminClient();

        const { data: target } = await adminClient
            .from('users')
            .select('name, is_active')
            .eq('id', userId)
            .single();

        if (!target) {
            return NextResponse.json({ error: '対象のユーザーが見つかりません' }, { status: 404 });
        }
        if (target.is_active) {
            return NextResponse.json({
                error: '有効なアカウントは削除できません。先に無効化してください。',
            }, { status: 400 });
        }

        // 2. 紐づくデータの確認
        const [reports, payslips, approvals] = await Promise.all([
            adminClient.from('daily_reports').select('id', { count: 'exact', head: true }).eq('user_id', userId),
            adminClient.from('payslips').select('id', { count: 'exact', head: true }).eq('user_id', userId),
            adminClient.from('daily_reports').select('id', { count: 'exact', head: true }).eq('approved_by', userId),
        ]);

        const reportCount = reports.count ?? 0;
        const payslipCount = payslips.count ?? 0;
        const approvalCount = approvals.count ?? 0;

        if (reportCount > 0 || payslipCount > 0) {
            return NextResponse.json({
                error: `${target.name} には日報 ${reportCount} 件・給与明細 ${payslipCount} 件が紐づいているため削除できません。削除すると支給根拠の記録が失われます。無効のままにしておいてください。`,
            }, { status: 409 });
        }
        if (approvalCount > 0) {
            return NextResponse.json({
                error: `${target.name} は日報 ${approvalCount} 件の承認者として記録されているため削除できません。`,
            }, { status: 409 });
        }

        // 3. 削除（auth.users を消すと public.users も CASCADE で消える）
        const { error: deleteError } = await adminClient.auth.admin.deleteUser(userId);
        if (deleteError) {
            console.error('User delete error:', deleteError);
            return NextResponse.json({ error: `削除に失敗しました: ${deleteError.message}` }, { status: 500 });
        }

        return NextResponse.json({ success: true, name: target.name });

    } catch (err) {
        console.error('System error:', err);
        return NextResponse.json({ error: 'システムエラーが発生しました' }, { status: 500 });
    }
}
