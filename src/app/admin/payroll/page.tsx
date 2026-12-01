'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useSearchParams, useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { User, DailyReport, Payslip, formatMinutes, getMonthRange } from '@/lib/types';

// ブラウザ用クライアントはモジュールスコープで1つだけ生成する
// （毎レンダー作り直すと useEffect の依存が毎回変わってしまうため）
const supabase = createClient();

export default function AdminPayrollPage() {
    const searchParams = useSearchParams();
    const router = useRouter();
    const now = new Date();
    const defaultMonth = searchParams.get('month') || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const [month, setMonth] = useState(defaultMonth);
    const [users, setUsers] = useState<User[]>([]);
    const [reportsByUser, setReportsByUser] = useState<Record<string, DailyReport[]>>({});
    const [payslips, setPayslips] = useState<Record<string, Payslip>>({});
    const [loading, setLoading] = useState(true);

    const fetchData = useCallback(async () => {
        setLoading(true);
        // Users
        const { data: usersData } = await supabase.from('users').select('*').order('name');
        setUsers(usersData || []);

        // Approved reports for month
        const { startDate, endDate } = getMonthRange(month);

        const { data: reportsData } = await supabase
            .from('daily_reports')
            .select('*')
            .eq('status', 'approved')
            .gte('work_date', startDate)
            .lte('work_date', endDate)
            .order('work_date');

        const grouped: Record<string, DailyReport[]> = {};
        (reportsData || []).forEach((r: DailyReport) => {
            if (!grouped[r.user_id]) grouped[r.user_id] = [];
            grouped[r.user_id].push(r);
        });
        setReportsByUser(grouped);

        // Payslips for month
        const { data: payslipsData } = await supabase
            .from('payslips')
            .select('*')
            .eq('month', month);

        const payslipMap: Record<string, Payslip> = {};
        (payslipsData || []).forEach((p: Payslip) => {
            payslipMap[p.user_id] = p;
        });
        setPayslips(payslipMap);

        setLoading(false);
    }, [month]);

    useEffect(() => {
        const run = async () => { await fetchData(); };
        run();
    }, [fetchData]);

    const calculateUserPay = (user: User, reports: DailyReport[]) => {
        let totalMinutes = 0;
        let totalPay = 0;
        reports.forEach((r) => {
            totalMinutes += r.work_minutes;
            const rate = r.hourly_rate_override ?? user.hourly_rate_default;
            totalPay += Math.round((r.work_minutes / 60) * rate);
        });
        const payslip = payslips[user.id];
        const adjust = payslip?.other_adjustment || 0;
        const subtotal = totalPay + adjust;
        const miscFee = payslip?.has_misc_fee ? Math.floor(subtotal * 0.10) : 0;
        const dailyPaid = payslip?.daily_paid_amount || 0;
        const finalPay = subtotal - miscFee - dailyPaid;

        return {
            totalMinutes,
            totalPay,
            adjust,
            miscFee,
            dailyPaid,
            finalPay,
        };
    };

    // 無効アカウント（退職者など）は原則隠す。
    // ただしその月に承認済みの日報があるなら、退職月の未払いを見落とさないよう残す。
    const visibleUsers = users.filter(
        (user) => user.is_active || (reportsByUser[user.id]?.length ?? 0) > 0
    );
    const hiddenInactiveCount = users.length - visibleUsers.length;

    const handleMonthChange = (newMonth: string) => {
        setMonth(newMonth);
        router.push(`/admin/payroll?month=${newMonth}`);
    };

    return (
        <div className="animate-fade-in">
            <div className="flex items-center justify-between mb-6">
                <h1 className="text-xl font-bold text-slate-800">月次集計</h1>
                <input
                    type="month"
                    value={month}
                    onChange={(e) => handleMonthChange(e.target.value)}
                    className="px-3 py-2 rounded-lg bg-white border border-slate-200 text-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 transition-all font-medium"
                />
            </div>

            {loading ? (
                <div className="flex justify-center py-16">
                    <svg className="animate-spin h-8 w-8 text-blue-500" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                    </svg>
                </div>
            ) : (
                <div className="glass rounded-2xl overflow-hidden border border-slate-200">
                    {/* スマホ: 列が9つあり横スクロールだと氏名と支給額を同時に見られないため、
                        1人1枚のカードにして氏名と最終支給額を並べる */}
                    <div className="sm:hidden divide-y divide-slate-100">
                        {visibleUsers.map((user) => {
                            const reports = reportsByUser[user.id] || [];
                            const calc = calculateUserPay(user, reports);
                            return (
                                <div key={user.id} className="p-4">
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="min-w-0">
                                            <div className="flex items-center gap-1.5 flex-wrap">
                                                <p className="text-sm font-bold text-slate-800">{user.name}</p>
                                                {!user.is_active && (
                                                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-slate-500/10 border border-slate-400/30 text-slate-500">無効</span>
                                                )}
                                                {!payslips[user.id] && (
                                                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/20 text-amber-600">未保存</span>
                                                )}
                                            </div>
                                            <p className="text-xs text-slate-500 mt-0.5">
                                                ¥{user.hourly_rate_default.toLocaleString()}/h ・ {reports.length}日 ・ {formatMinutes(calc.totalMinutes)}
                                            </p>
                                        </div>
                                        <div className="text-right shrink-0">
                                            <p className="text-[10px] text-slate-500">最終支給額</p>
                                            <p className="text-xl font-bold text-slate-800 font-mono leading-tight">¥{calc.finalPay.toLocaleString()}</p>
                                        </div>
                                    </div>

                                    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                                        <div className="flex justify-between gap-2">
                                            <dt className="text-slate-500">基本報酬</dt>
                                            <dd className="font-mono text-slate-700">¥{calc.totalPay.toLocaleString()}</dd>
                                        </div>
                                        <div className="flex justify-between gap-2">
                                            <dt className="text-slate-500">調整費</dt>
                                            <dd className={`font-mono ${calc.adjust >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                                                {calc.adjust >= 0 ? '+' : ''}¥{calc.adjust.toLocaleString()}
                                            </dd>
                                        </div>
                                        <div className="flex justify-between gap-2">
                                            <dt className="text-slate-500">雑費(10%)</dt>
                                            <dd className="font-mono text-slate-500">-¥{calc.miscFee.toLocaleString()}</dd>
                                        </div>
                                        <div className="flex justify-between gap-2">
                                            <dt className="text-slate-500">日払(控除)</dt>
                                            <dd className="font-mono text-slate-500">-¥{calc.dailyPaid.toLocaleString()}</dd>
                                        </div>
                                    </dl>

                                    <Link
                                        href={`/admin/payslip/${user.id}/${month}`}
                                        className="mt-3 block w-full text-center text-xs px-3 py-2 rounded-lg bg-blue-600 text-white font-semibold hover:bg-blue-700 transition-all"
                                    >
                                        明細
                                    </Link>
                                </div>
                            );
                        })}
                        {visibleUsers.length === 0 && (
                            <p className="p-8 text-center text-sm text-slate-500">表示するユーザーがいません</p>
                        )}
                    </div>

                    {/* デスクトップ: 従来どおりの表 */}
                    <div className="hidden sm:block overflow-x-auto">
                        <table className="w-full data-table">
                            <thead>
                                <tr className="bg-slate-50 border-b border-slate-100">
                                    <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider">従業員</th>
                                    <th className="text-right px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider">勤務日数</th>
                                    <th className="text-right px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider">総勤務時間</th>
                                    <th className="text-right px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider">基本報酬</th>
                                    <th className="text-right px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider">調整費(±)</th>
                                    <th className="text-right px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider">雑費(10%)</th>
                                    <th className="text-right px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider">日払(控除)</th>
                                    <th className="text-right px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider">最終支給額</th>
                                    <th className="text-right px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider">操作</th>
                                </tr>
                            </thead>
                            <tbody>
                                {visibleUsers.map((user) => {
                                    const reports = reportsByUser[user.id] || [];
                                    const calc = calculateUserPay(user, reports);
                                    return (
                                        <tr key={user.id} className="border-b border-slate-100 hover:bg-slate-50 transition-all">
                                            <td className="px-4 py-3">
                                                <div className="flex items-center gap-2">
                                                    <div className="w-8 h-8 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-600 text-xs font-bold">
                                                        {user.name.charAt(0)}
                                                    </div>
                                                    <div>
                                                        <div className="flex items-center gap-1.5">
                                                            <p className="text-sm font-semibold text-slate-800">{user.name}</p>
                                                            {!user.is_active && (
                                                                <span
                                                                    title="無効化済みのアカウントですが、この月に承認済みの日報があるため表示しています。"
                                                                    className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-slate-500/10 border border-slate-400/30 text-slate-500"
                                                                >
                                                                    無効
                                                                </span>
                                                            )}
                                                            {!payslips[user.id] && (
                                                                <span
                                                                    title="この月の明細がまだ保存されていません。雑費などの調整は反映されていません。"
                                                                    className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/20 text-amber-600"
                                                                >
                                                                    未保存
                                                                </span>
                                                            )}
                                                        </div>
                                                        <p className="text-xs text-slate-500">¥{user.hourly_rate_default.toLocaleString()}/h</p>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="px-4 py-3 text-right text-sm text-slate-600">{reports.length}日</td>
                                            <td className="px-4 py-3 text-right text-sm text-slate-600 font-mono">{formatMinutes(calc.totalMinutes)}</td>
                                            <td className="px-4 py-3 text-right text-sm text-slate-800 font-mono font-medium">¥{calc.totalPay.toLocaleString()}</td>
                                            <td className={`px-4 py-3 text-right text-sm font-mono font-medium ${calc.adjust >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                                                {calc.adjust >= 0 ? '+' : ''}¥{calc.adjust.toLocaleString()}
                                            </td>
                                            <td className="px-4 py-3 text-right text-sm font-mono text-slate-500">
                                                -¥{calc.miscFee.toLocaleString()}
                                            </td>
                                            <td className="px-4 py-3 text-right text-sm font-mono text-slate-500">
                                                -¥{calc.dailyPaid.toLocaleString()}
                                            </td>
                                            <td className="px-4 py-3 text-right text-lg font-bold text-slate-800 font-mono">¥{calc.finalPay.toLocaleString()}</td>
                                            <td className="px-4 py-3 text-right">
                                                <Link
                                                    href={`/admin/payslip/${user.id}/${month}`}
                                                    className="text-xs px-3 py-1.5 rounded-lg bg-blue-600/80 text-white hover:bg-blue-600 transition-all"
                                                >
                                                    明細
                                                </Link>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                    {hiddenInactiveCount > 0 && (
                        <p className="px-4 py-3 border-t border-slate-100 text-xs text-slate-500">
                            この月に勤務実績のない無効アカウント {hiddenInactiveCount} 件を非表示にしています。
                        </p>
                    )}
                </div>
            )}
        </div>
    );
}
