/** A small, purely decorative plate in the workbench title. Inherits the active paper and ink. */
export function BookVignette() {
  return <svg className="book-vignette" viewBox="0 0 242 116" fill="none" aria-hidden="true" focusable="false">
    <g stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
      <g opacity=".44" strokeWidth=".9">
        <ellipse cx="132" cy="56" rx="89" ry="23" transform="rotate(-21 132 56)" />
        <path d="M14 101h211m-197 4h33m107 0h41M70 87a68 68 0 0 1 136 0" strokeDasharray="1 4" />
        <path d="M40 101h163m-190 0h18m181 0h13M90 93C38 28 162 0 184 84" />
      </g>
      <ellipse cx="127" cy="100" rx="83" ry="3" fill="currentColor" stroke="none" opacity=".09" />
      <g fill="var(--ui-gold)" stroke="none">
        <circle cx="191" cy="23" r="5.7" />
        <circle cx="49" cy="65" r="2.6" />
        <path d="M107 10c1.1 8 2.4 9.4 10 11-7.6 1.5-8.9 3-10 11-1.2-8-2.5-9.5-10-11 7.5-1.6 8.8-3 10-11Z" />
      </g>
      <path d="M66 32v9m-4.5-4.5h9m141 29v10m-5-5h10m-69-58v6m-3-3h6" />
      <g fill="var(--ui-sheet)">
        <path d="m55 70 54-12 86 14-48 15Z" fill="var(--ui-soft)" />
        <path d="m193 73-48 11v16l50-14q-6-6-2-13Z" />
        <path d="m55 70 92 14c-4 4-4 12 0 16L55 86c-5-2-5-13 0-16Z" fill="currentColor" />
        <path d="m147 85 48-13m-48 28 49-14" strokeWidth="2.3" />
        <path d="m150 90 36-10m-31 13 35-10m-41 8 17-4" strokeWidth=".65" opacity=".7" />
        <path d="M64 73q-3 5-1 12m4-11q-3 5-1 12m67-2q-3 5-1 12m4-11q-3 5-1 11M88 82l23 3.5" stroke="var(--ui-gold)" />
        <path d="m68 52 89 12 26-6v12q1 3-4 4l-72 9-39-16q4-9 0-15Z" />
        <path d="m67 52 79-10 35 14q4 2-1 4l-73 9Z" fill="var(--ui-soft)" />
        <path d="m107 69 73-9c5-1 5 13-1 14l-72 9q3-8 0-14Z" fill="var(--ui-soft)" />
        <path d="m68 52 39 17m-40-2 40 16" strokeWidth="2.1" />
        <path d="m72 59 29 12m-25-6 28 12m-31-11 12 5m-4-18 63-8 23 10-59 9Z" strokeWidth=".7" opacity=".65" />
        <path d="m116 70q2 5 0 10m56-17q3 4 0 10m-40-1 23-3" />
        <path d="m93 67-9-4-2 17 5-2 4 6Z" fill="var(--ui-gold)" strokeWidth=".9" />
      </g>
      <circle cx="30" cy="82" r="1" fill="currentColor" /><circle cx="208" cy="47" r="1.5" />
    </g>
  </svg>;
}
