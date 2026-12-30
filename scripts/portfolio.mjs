const ink = "#161922";

const repeat = (count, draw) => Array.from({length: count}, (_, i) => draw(i)).join("");
const rect = (x,y,w,h,r,color) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${color}"/>`;
const dot = (x,y,r,color) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}"/>`;
const arrow = (x,y) => `<path d="M${x} ${y}l18 -18m-17 0h17v17" stroke="currentColor" fill="none" stroke-width="3" stroke-linecap="round"/>`;

function panel(width,height,body,animation="") {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<style>
text{font-family:Arial,Helvetica,sans-serif;fill:currentColor}
.title{font-weight:bold;letter-spacing:-1.5px}
.label{font-family:monospace;font-size:15px;letter-spacing:1px;font-weight:bold}
${animation}
@media (prefers-reduced-motion: reduce){*{animation:none!important}}
</style>
${body}
</svg>`;
}

export function headerCard(cfg,esc) {
  const mesh = repeat(29, row => repeat(32, col => {
    const x = 570 + col*13;
    const y = row*12 - 15;
    const wave = Math.sin(row*.25 + Math.sin(col*.16)*2.6);
    const radius = (0.32 + 5.3*((wave+1)/2)**2)*Math.min(1,col/14);
    return dot(x,y,radius.toFixed(1),row===13?"#cbfb51":"#f2f5fc");
  }));
  return panel(960,382,`
    <clipPath id="hero">${rect(0,0,960,284,18,"white")}</clipPath>
    <g clip-path="url(#hero)" color="white">
      ${rect(0,0,960,284,0,"#151a20")}${mesh}
      <text x="44" y="115" font-size="68" class="title">${esc(cfg.displayName)}</text>
      <text x="46" y="165" font-size="27">${esc(cfg.tagline.split(" · ")[0])}</text>
      <text x="46" y="207" font-size="23" color="#bdc7d2">M.Sc. student at Saarland University</text>
      <text x="46" y="239" font-size="23" color="#bdc7d2">Research assistant at FGVT, htw saar</text>
    </g>
    ${rect(0,296,960,86,15,"#191f27")}
    <g color="white">
      ${rect(23,314,50,50,12,"#cbfb51")}
      <g stroke="${ink}" stroke-width="2" fill="none"><circle cx="48" cy="339" r="15"/><ellipse cx="48" cy="339" rx="7" ry="15"/><path d="M33 339h30"/></g>
      <text x="91" y="348" font-size="26" font-weight="bold">${esc(cfg.website)}</text>
      <text x="762" y="346" font-size="21">Visit portfolio</text>${arrow(907,348)}
    </g>`);
}


export function projectCard(project,index,esc,wrap,desktop,mobile) {
  const featured = index === 0;
  const width = featured ? 960 : 470;
  const height = featured ? 380 : 230;
  const gutter = featured ? 51 : 24;
  const screen = width - 2*gutter;
  const phone = featured ? 178 : 104;
  const left = width - phone - gutter/1.5;
  const top = featured ? 32 : 20;
  const lines = wrap(project.description,featured ? 84 : 43,2);
  const footer = featured ? 118 : 128;
  const label = featured ? "Visit website" : "";
  return panel(featured ? width : 480,height+footer,`
    <defs>
      <clipPath id="frame">${rect(0,0,width,height+footer,16,"white")}</clipPath>
      <clipPath id="stage">${rect(0,0,width,height,0,"white")}</clipPath>
      <clipPath id="screen">${rect(gutter,top,screen,screen,10,"white")}</clipPath>
      <clipPath id="phone">${rect(left,top+14,phone,phone*1.8,phone*.095,"white")}</clipPath>
    </defs>
    <g transform="translate(${index && index%2===0 ? 10 : 0} 0)" clip-path="url(#frame)" color="white">
      ${rect(0,0,width,height+footer,0,"#171c23")}
      <g clip-path="url(#stage)">
        ${rect(0,0,width,height,0,project.color??"#7868ec")}
        <g class="desktop">
          ${rect(gutter-4,top-4,screen+8,screen+8,14,"#11151b")}
          <image clip-path="url(#screen)" x="${gutter}" y="${top}" width="${screen}" height="${screen}" preserveAspectRatio="xMidYMin meet" href="data:image/jpeg;base64,${desktop}"/>
        </g>
        <g class="mobile">
          ${rect(left-5,top+9,phone+10,phone*1.8+10,phone*.095+5,"#101217")}
          <image clip-path="url(#phone)" x="${left}" y="${top+14}" width="${phone}" height="${phone*1.8}" preserveAspectRatio="xMidYMin slice" href="data:image/jpeg;base64,${mobile}"/>
        </g>
      </g>
      <text x="23" y="${height+43}" class="title" font-size="${featured?34:29}">${esc(project.title??project.repo)}</text>
      <text x="${width-172}" y="${height+40}" font-size="19">${label}</text>
      ${arrow(width-46,height+41)}
      ${lines.map((line,i)=>`<text x="23" y="${height+76+i*25}" font-size="${featured?22:19}" color="#c6ced9">${esc(line)}</text>`).join("")}
    </g>`,`
      .desktop{transform-origin:50% 35%;animation:pan 9s ease-in-out infinite}
      .mobile{animation:reveal 9s ease-in-out infinite}
      @keyframes pan{
        0%,12%,92%,100%{transform:none}
        38%{transform:translateY(-8%) scale(1.13)}
        60%,78%{transform:translateX(-2%)}
      }
      @keyframes reveal{
        0%,40%,94%,100%{transform:translateY(80%)}
        59%,78%{transform:none}
      }`);
}
