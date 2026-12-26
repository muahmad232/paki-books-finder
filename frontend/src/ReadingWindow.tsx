/** Original architectural line drawing, inspired by Lahore's arched windows. */
export function ReadingWindow() {
  return (
    <svg
      className="reading-window"
      viewBox="0 0 480 490"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <pattern id="jali" width="34" height="34" patternUnits="userSpaceOnUse">
          <path
            d="m17 0 5 12 12 5-12 5-5 12-5-12L0 17l12-5Z"
            stroke="currentColor"
            strokeWidth=".65"
          />
          <circle
            cx="17"
            cy="17"
            r="5"
            stroke="currentColor"
            strokeWidth=".65"
          />
        </pattern>
        <clipPath id="arch">
          <path d="M93 385V185c0-47 28-78 69-84 8-36 49-49 78-74 29 25 70 38 78 74 41 6 69 37 69 84v200Z" />
        </clipPath>
      </defs>
      <g stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        <path
          d="M79 394V186c0-52 28-87 71-96 13-36 55-52 90-81 35 29 77 45 90 81 43 9 71 44 71 96v208"
          strokeWidth="1.7"
        />
        <path
          d="M86 394V186c0-49 29-82 71-89 10-36 52-51 83-77 31 26 73 41 83 77 42 7 71 40 71 89v208"
          strokeWidth=".65"
        />
        <path
          d="M93 385V185c0-47 28-78 69-84 8-36 49-49 78-74 29 25 70 38 78 74 41 6 69 37 69 84v200Z"
          strokeWidth="1.6"
        />
        <g clipPath="url(#arch)">
          <path d="M90 27h300v166H90Z" fill="url(#jali)" stroke="none" />
          <path
            d="M91 193h298M91 201h298M163 103v282m8-294v294m138-282v282m8-294v294"
            strokeWidth="1.5"
          />
          <path d="M171 193c10 0 10 16 19 16m119-16c-10 0-10 16-19 16m-197-16c8 0 8 16 16 16m54-16c-8 0-8 16-16 16m170-16c8 0 8 16 16 16m54-16c-8 0-8 16-16 16" />
          <g opacity=".38" strokeWidth=".9">
            <path d="M105 384V338h10v-43h8v43h9v46m-17-89 4-9 4 9m-2-9v-10m5 62h25v46m40 0v-51h14v-8h58v8h16v51m-65-59c0-16 13-22 20-29 7 7 20 13 20 29m-20-29v-9m-22 47v39m44-39v39m-44-22h44m-57-5v26m65-51v-39h9v39m-11-39h13l-7-12-6 12m7-12v-9m67 121v-98h10v98m-13-98h16l-8-14-8 14m4-14v-44h8v44m-10-44h13l-7-10-6 10m7-10v-8m-30 124h24m-24 9h24" />
            <path d="M98 374c10-25 12-24 17-8 12-31 17-41 25-14 7-22 14-13 20 7m170 14c6-33 11-32 17-12 6-26 15-24 19-1 7-18 16-16 21 6" />
            <path d="M107 369v16m37-25v25m198-20v20m31-20v20" />
          </g>
          <path d="M103 375h274m-274 5h274" strokeWidth=".8" />
        </g>
        <path
          d="m63 397 23-12h307l25 12v10H63Zm0 0h355m-344 10v8h332v-8"
          strokeWidth="1.4"
        />
        <g strokeWidth="1.3">
          <path
            d="m106 390-15-69 20-4 16 73Zm-9-68 14 62m-9-52 9-2m-7 8 8-2m15 54-5-82 20-1 5 83m-19-76 12-1m-10 61 12-1m8 17v-64h21v64m-17-56h12m-12 4h12m-12 43h12"
            fill="var(--paper)"
          />
          <path
            d="M179 389v-12h76v12Zm5-12v-13h78v13m-76-10h71m-76 15h69m-56-18v-14h69v14m-64-10h59"
            fill="var(--paper)"
          />
          <path
            d="m335 365 6 31h37l7-31Zm-3 0h56v-6h-56Zm28-6c-1-17 1-33 10-48m-11 37c-17-8-24-15-26-28 15 0 24 10 26 28Zm3-12c5-20 16-24 30-23-3 14-13 21-30 23Zm-4-17c-15-9-20-21-17-32 13 5 18 14 17 32Zm14-14c-3-16 1-26 11-31 6 12 3 23-11 31Z"
            fill="var(--paper)"
          />
          <path d="M367 396c17 28-5 35 11 58m-8-35c-16 0-19-10-16-18 12 0 18 5 16 18m5 10c14-3 21 1 24 11-11 6-20 1-24-11m1 18c-13-1-17 6-14 17 11 0 17-6 14-17m-9-29-9-11m21 25 13 5m-17 16-8 5" />
        </g>
        <g opacity=".4" strokeWidth=".7">
          <path d="M56 428h271m-247 6h185m30 0h49m-229 8h102" />
        </g>
        <g opacity=".55">
          <path d="m419 215 3 7 7 3-7 3-3 7-3-7-7-3 7-3Zm-369 49 2 5 5 2-5 2-2 5-2-5-5-2 5-2Z" />
          <circle cx="425" cy="264" r="1.5" />
          <circle cx="50" cy="235" r="1" />
        </g>
      </g>
    </svg>
  );
}
