/** 共通の切り欠きと斜体を持つ専用のロゴタイプ。 */
export const logo = `<svg viewBox="0 0 647 100" aria-hidden="true">
  <g transform="translate(23 6) skewX(-14)" fill="currentColor" fill-rule="evenodd">
    <path d="M19 0H69L81 13V69L62 88H12L0 75V19ZM27 19 22 24V65L26 69H54L59 64V23L55 19Z"/>
    <path d="M89 0H156L169 13V42L154 55 171 88H145L129 57H111V88H89ZM111 19V39H142L147 34V22L144 19Z"/>
    <path d="M178 0H245L257 12V34L247 43 258 53V75L245 88H178ZM200 18V35H231L235 31V21L232 18ZM200 53V70H232L236 66V56L233 53Z"/>
    <path d="M267 0H290V88H267ZM298 0H375L370 20H345V88H322V20H298Z"/>
    <g fill="#52f6ff">
      <path d="M383 0H454L449 20H406V36H436L428 55H406V88H383Z"/>
      <path d="M468 0H497L521 88H498L494 71H459L449 88H424ZM481 21 468 53H490Z"/>
      <path d="M527 0H550V68H590L585 88H527ZM596 0H619V68H644L639 88H596Z"/>
    </g>
  </g>
</svg>`;

const paths = [
  "M3 17 12 3l9 14-9-4Zm4 3 5-3 5 3",
  "m3 8 9-5 9 5-9 5Zm0 4 9 5 9-5M3 16l9 5 9-5",
  "M6 5h12l3 3 1 10-2 1-4-4H8l-4 4-2-1L3 8Zm2 3v5m-2.5-2.5h5M15 12h2m0-3h2",
];

export function icon(index: number): string {
  return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-linejoin="round" stroke-width="1.7" aria-hidden="true"><path d="${paths[index]}"/></svg>`;
}
