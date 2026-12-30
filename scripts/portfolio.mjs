export const yellow = "#ffda22";
const ink = "#000";
const repeat = (count, draw) => Array.from({length: count}, (_, i) => draw(i)).join("");
const rect = (x,y,w,h,r,color) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${color}"/>`;
const dot = (x,y,r,color) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}"/>`;
const arrow = (x,y) => `<path d="M${x} ${y}l18 -18m-17 0h17v17" stroke="black" fill="none" stroke-width="3" stroke-linecap="round"/>`;

function panel(width,height,body,animation="") {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<style>
text{font-family:Arial,Helvetica,sans-serif;fill:currentColor}
.title{font-weight:bold;letter-spacing:-1.5px}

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
    return dot(x,y,radius.toFixed(1),row===13?yellow:"white");
  }));
  return panel(960,382,`
    <clipPath id="hero">${rect(0,0,960,284,18,"white")}</clipPath>
    <g clip-path="url(#hero)" color="white">
      ${rect(0,0,960,284,0,"#000")}${mesh}
      <text x="44" y="115" font-size="68" class="title">${esc(cfg.displayName)}</text>
      <text x="46" y="165" font-size="27">${esc(cfg.tagline.split(" · ")[0])}</text>
      <text x="46" y="207" font-size="23" color="#fff">M.Sc. student at Saarland University</text>
      <text x="46" y="239" font-size="23" color="#fff">Research assistant at FGVT, htw saar</text>
    </g>
    ${rect(0,296,960,86,15,"#000")}
    <g color="white">
      ${rect(23,314,50,50,12,yellow)}
      <g stroke="${ink}" stroke-width="2" fill="none"><circle cx="48" cy="339" r="15"/><ellipse cx="48" cy="339" rx="7" ry="15"/><path d="M33 339h30"/></g>
      <text x="91" y="348" font-size="26" font-weight="bold">${esc(cfg.website)}</text>
      ${button(719,312,"Visit portfolio",218)}
    </g>`);
}

function button(x,y,label,width) {
  return `<g transform="translate(${x} ${y})">
    ${rect(0,0,width,54,27,yellow)}
    <text x="22" y="35" font-size="22" font-weight="bold" color="black">${label}</text>
    ${arrow(width-43,36)}
  </g>`;
}

// Each screen and its caption share one four-second slot.
const timeline = `
  .scene { opacity:0 }
  .first { opacity:1 }
  @media (prefers-reduced-motion:no-preference) {
    .scene { animation:show 12s step-end infinite }
    .second { animation-delay:-8s }
    .third { animation-delay:-4s }
    .progress { animation:read 4s linear infinite;transform-box:fill-box;transform-origin:left }
  }
  @keyframes show { 0%{opacity:1} 33.333333%,100%{opacity:0} }
  @keyframes read { from{transform:scaleX(0)} to{transform:scaleX(1)} }
`;

export function projectCard(project,index,esc,wrap,images) {
  const featured = index === 0;
  const width = featured ? 960 : 470;
  const screenHeight = featured ? 472 : 265;
  const inset = featured ? 26 : 15;
  const screenWidth = width - 2*inset;
  const top = 84;
  const baseline = top + screenHeight;
  const height = baseline + (featured ? 100 : 112);
  const segment = (screenWidth - 12) / 3;
  const slots = ["first","second","third"];
  const scenes = project.scenes.map(({caption},i) => {
    const lines = wrap(caption,featured ? 67 : 36,2);
    if (lines.join(" ") !== caption) throw new Error("Caption too long: " + caption);
    return `<g class="scene ${slots[i]}">
      <image clip-path="url(#screen)" x="${inset}" y="${top}" width="${screenWidth}" height="${screenHeight}"
        preserveAspectRatio="xMinYMid slice" href="data:image/jpeg;base64,${images[i]}"/>
      ${lines.map((line,row)=>`<text x="${inset+4}" y="${baseline+43+row*28}" font-size="${featured?28:22}">${esc(line)}</text>`).join("")}
      <g transform="translate(${inset} ${height-19})">
        ${repeat(3,j=>rect(j*(segment+6),0,segment,5,2,j<i?yellow:"#474747"))}
        <g transform="translate(${i*(segment+6)} 0)">
          <rect class="progress" width="${segment}" height="5" rx="2" fill="${yellow}"/>
        </g>
      </g>
    </g>`;
  });
  return panel(featured ? width : 480,height,`
    <clipPath id="screen">${rect(inset,top,screenWidth,screenHeight,11,"white")}</clipPath>
    <g transform="translate(${!featured && index%2===0 ? 10 : 0} 0)" color="white">
      ${rect(0,0,width,height,18,ink)}
      <text x="${inset+4}" y="55" class="title" font-size="${featured?40:31}">${esc(project.title)}</text>
      ${button(width-inset-136,15,"Open",136)}
      ${scenes.join("")}
    </g>`,timeline);
}
