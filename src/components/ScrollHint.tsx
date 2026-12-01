/**
 * 一覧テーブルが横スクロールできることを示すヒント。
 * スマホでは列が画面に収まらず横スクロールになるが、
 * スクロールバーが出ない環境だと「ボタンが見切れている」ように見えるため表示する。
 */
export default function ScrollHint() {
    return (
        <p className="sm:hidden px-4 pt-3 text-[11px] text-slate-400 flex items-center gap-1">
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7l-4 5 4 5m8-10l4 5-4 5" />
            </svg>
            横にスクロールすると残りの列が見られます
        </p>
    );
}
