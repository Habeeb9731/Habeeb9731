import { readFile } from "node:fs/promises";

const faces = await Promise.all([400, 500].map(async weight => {
  const file = new URL(`../fonts/dm-sans-${weight}.woff2`, import.meta.url);
  const data = await readFile(file, "base64");
  return `@font-face{font-family:"DM Sans";font-weight:${weight};src:url(data:font/woff2;base64,${data}) format("woff2")}`;
}));

export const yellow = "#ffda22";
const ink = "#000";
const repeat = (count, draw) => Array.from({length: count}, (_, i) => draw(i)).join("");
const rect = (x,y,w,h,r,color) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${color}"/>`;
const dot = (x,y,r,color) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}"/>`;
function panel(width,height,body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<style>
${faces.join("")}
text{font-family:"DM Sans",Arial,Helvetica,sans-serif;fill:currentColor}
.title{font-weight:500;letter-spacing:-1.5px}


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
      <text x="91" y="348" font-size="26" font-weight="500">${esc(cfg.website)}</text>
      ${button(719,312,"Visit portfolio",218)}
    </g>`);
}

function button(x,y,label,width) {
  return `<g transform="translate(${x} ${y})">
    ${rect(0,0,width,54,27,yellow)}
    <text x="${width/2}" text-anchor="middle" y="35" font-size="22" font-weight="500" color="black">${label}</text>

  </g>`;
}
