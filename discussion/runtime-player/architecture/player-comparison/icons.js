'use strict';
const glyphs={
  system:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  logic:'M9 3h6v5H9z M12 8v4 M5 16v-4h14v4 M2 16h6v5H2z M16 16h6v5h-6z',
  flows:'M3 5h3v3H3z M18 16h3v3h-3z M6 6.5h10a3 3 0 0 1 0 6H8a2.5 2.5 0 0 0 0 5h9 M14 15l3 2.5-3 2.5',
  files:'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M3 10h18',
  aim:'M3 8V4h4 M17 4h4v4 M21 16v4h-4 M7 20H3v-4 M8 9v1 M16 9v1 M9 14q3 3 6 0',
  chat:'M20 14a3 3 0 0 1-3 3H9l-5 4v-4a3 3 0 0 1-2-3V7a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3z M6 9h10M6 13h6',
  file:'M5 3h9l5 5v13H5z M14 3v6h5 M9 13h6 M9 17h4',
  book:'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14',
  expand:'M3 9V3h6 M15 3h6v6 M21 15v6h-6M9 21H3v-6',
  collapse:'M9 3v6H3 M15 3v6h6 M15 21v-6h6M9 21v-6H3',
  close:'m6 6 12 12M6 18 18 6',arrow:'M4 12h15m-6-6 6 6-6 6',link:'M7 17 19 5 M8 5h11v11',
  box:'m12 2 9 5v10l-9 5-9-5V7z M3 7l9 5 9-5 M12 12v10',
  stack:'M2 7l10-5 10 5-10 5z M2 12l10 5 10-5 M2 17l10 5 10-5',
  stage:'M3 5h18v14H3z M7 9h10v6H7z',
  screen:'M2 4h20v13H2z M12 17v3 M7 20h10',
  control:'M3 7h5 M12 7h9 M3 17h10 M17 17h4 M8 4h4v6H8z M13 14h4v6h-4z',
  image:'M3 4h18v16H3z M3 17l6-6 5 5 3-3 4 4 M15 8h.2v.2H15z',
  chip:'M5 5h14v14H5z M9 9h6v6H9z M9 2v3 M15 2v3 M9 19v3 M15 19v3 M2 9h3 M2 15h3 M19 9h3 M19 15h3',
  cast:'M4 4h16v16h-5 M4 10a10 10 0 0 1 10 10 M4 15a5 5 0 0 1 5 5 M4 20h.3',
  globe:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M2 12h20 M12 2q-8 10 0 20 8-10 0-20',
  window:'M2 4h20v16H2z M2 9h20 M6 6.5h.2 M9 6.5h.2',
  catalog:'M3 5h18v14H3z M14 10h4 M14 14h4 M10 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M5 16q3-6 6 0',
  person:'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M4 21a8 7 0 0 1 16 0',
  power:'M12 2v10 M6 5a9 9 0 1 0 12 0',
  pin:'M12 21s7-7 7-12A7 7 0 1 0 5 9c0 5 7 12 7 12z M14 9a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  code:'m8 7-5 5 5 5 M16 7l5 5-5 5 M14 4l-4 16',
  swap:'M3 8h17l-4-4 M21 16H4l4 4',
  search:'M17 10A7 7 0 1 1 3 10a7 7 0 1 1 14 0 M15 15l6 6',
  bulb:'M9 17c0-4-4-4-4-9a7 7 0 1 1 14 0c0 5-4 5-4 9z M10 21h4',
  check:'M4 12l5 5L20 6',
  route:'M5 20V4m0 4h9a4 4 0 0 1 4 4v8m-4-4 4 4 4-4',
  dot:'M12 3a9 9 0 1 0 .01 0 M12 7v5l3 2',
};
function icon(k,size=18){
  return '<svg width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+(glyphs[k]||glyphs.box)+'"/></svg>';
}
function portrait(remie){
  const hair=remie?'#f8f8ff':'#fffbfa',line=remie?'#565164':'#8e829e',iris=remie?'#cc4052':'#7155cd';
  return `<svg viewBox="0 0 64 64" width="54" height="54" aria-hidden="true">
  <circle cx="32" cy="32" r="31" fill="${remie?'#dddff8':'#e3dbfd'}"/>
  <g stroke="${line}" stroke-width="1.05" stroke-linejoin="round" stroke-linecap="round">
  <path d="M14 49Q8 52 6 50C13 45 5 25 17 17Q31 5 46 15C60 23 50 44 58 50L49 53 48 49 41 57 20 56Z" fill="${hair}"/>
  <path d="M14 57Q32 40 50 57Q33 69 14 57Z" fill="${remie?'#29293a':'#fff'}"/>
  <path d="M27 47l5 8 5-8 M29 58l3-3 3 3" fill="#afa1ec"/>
  <path d="M14 31Q16 13 32 14Q50 16 50 31Q50 49 32 51Q14 49 14 31Z" fill="#fff0e8"/>
  <path d="M13 36Q6 47 16 54L14 48 21 53Q15 43 20 32L25 24 24 32Q32 29 33 21Q32 27 30 34Q38 32 39 24L45 32Q48 47 43 53L51 47 50 52Q57 46 51 34Q58 15 38 10Q8 7 13 36Z" fill="${hair}"/>
  <path d="M17 24q4-8 10-9 M40 17q10 5 10 14" fill="none" opacity=".58"/>
  <path d="M20 42h5m14 0h5" stroke="#ffb2b4" stroke-width="2.5"/>
  ${[24,40].map(x=>`<ellipse cx="${x}" cy="37.5" rx="2.9" ry="3.8" fill="${iris}" stroke="none"/><path d="M${x-4} 35q4-2.9 7.5 0" stroke="#3a3240" stroke-width="1.8" fill="none"/><circle cx="${x-1}" cy="36" r="1" fill="white" stroke="none"/>`).join('')}
  <path d="M30 45q2 1.5 4 0" fill="none"/>
  ${remie?`<path d="M17 37a6.8 5.5 0 1 0 13.6 0 M33.4 37a6.8 5.5 0 1 0 13.6 0 M30.6 37q1.5-1.8 2.8 0" fill="none" stroke="#393749"/>
  <path d="M10 23 14 4 23 9Q32 6 40 9L51 4 54 23Q34 16 10 23Z" fill="#292735" stroke="#262535"/><path d="M11 17q20-7 42 0l1 7q-23-7-44 0Z" fill="#393847" stroke="#272536"/>
  <path d="M43 14l2 2h3l2-2q2 8-4 7-4 0-3-7Z" stroke="none" fill="white"/>`:`<path d="M32 12Q28-2 39 5q5 3 0 4" stroke-width="1.8" fill="none"/><path d="M50 21l9-2-4 9 2 8-8-5Z" fill="#393551"/><circle cx="49" cy="23" r="5.5" fill="#3a334c"/><path d="M49 19q-6 2-2 6t5-2q0-4-4-2l1 2" stroke="white" fill="none"/>`}
  </g></svg>`;
}
function obs(){
 return '<svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true"><circle fill="#292b38" cx="16" cy="16" r="15"/>'+[0,120,240].map(d=>'<path fill="#fff" transform="rotate('+d+' 16 16)" d="M7 11c3-7 12-8 16-2 2 4 1 8-2 11 3-9-7-15-14-9Z"/>').join('')+'</svg>';
}
