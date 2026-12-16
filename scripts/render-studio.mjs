// Generate the two offline light fields sampled by both panels. Smooth
// displaced ribbons deliberately put detail at the perimeter and leave
// a quiet region for text. No external image, font or renderer is needed.
import { deflateSync, crc32 } from 'node:zlib';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const width = 1488, height = 1071;
const folder = path.resolve(process.argv[2] ?? 'art');
const bell = v => Math.exp(-v*v);
const ramp = v => 0.5 + 0.5*Math.tanh(v);
const mix = (pixel, color, weight) => {
  for (let i = 0; i < 3; i++) pixel[i] += (color[i] - pixel[i]) * Math.min(1, weight);
};

function paint(x, y, night) {
  const p = night ? [34,33,32] : [250,249,245];
  const amber = night ? [173,86,51] : [225,161,123];
  const peach = night ? [235,163,111] : [251,220,195];
  const glint = night ? [255,208,166] : [255,255,253];
  const umber = night ? [21,16,18] : [140,128,119];
  const haze = night ? [81,75,78] : [217,214,207];
  const side = bell((x-.02)/.30), right = bell((x-.90)/.32);
  mix(p, haze, .39*bell((x-.16)/.54)*bell((y-.04)/.42));
  mix(p, peach, .24*right*bell((y-.23)/.35));
  mix(p, amber, .24*side*bell((y-.64)/.33));
  mix(p, glint, (night ? .052 : .75)*bell((x-.44)/.43)*bell((y-.50)/.53));

  // A wide sweep passes behind the side rail and the launch controls.
  const crest = .47 + .215*Math.sin(5.2*x-1.98) + .115*Math.sin(x*3.8+.68);
  const h = y-crest;
  const weight = Math.min(1, (.38+side)*(.94-.70*ramp((x-.28)/.07)));
  mix(p, amber, .72*weight*bell((h+.08)/.17));
  mix(p, umber, .19*weight*bell((h+.021)/.067));
  mix(p, peach, .66*weight*bell((h+.038)/.052));
  mix(p, glint, weight*(night ? .47 : .98)*bell((h+.007)/.011));
  mix(p, glint, weight*.65*bell(h/.0018));
  mix(p, amber, weight*.83*ramp(h/.004)*bell((h-.018)/.109));
  mix(p, umber, weight*.27*bell((h-.014)/.014));
  mix(p, glint, (night ? .15 : .77)*weight*bell((h-.205)/.115));

  // The return of the fold bends under the desktop cards.
  const bank = .786 + .071*Math.sin(6*x-1.92) - .103*bell((x-1.05)/.13);
  const b = y-bank;
  const f = .12+.68*right+.49*side;
  mix(p, haze, .36*f*bell((b+.016)/.19));
  mix(p, amber, .69*f*bell((b-.053)/.135));
  mix(p, umber, .41*f*bell((b+.008)/.039));
  mix(p, peach, .66*f*bell((b-.018)/.034));
  mix(p, glint, f*(night ? .4 : .9)*bell((b+.011)/.009));
  mix(p, glint, .84*f*bell(b/.0024));
  mix(p, amber, .94*f*ramp(b/.0035)*bell((b-.048)/.072));
  mix(p, peach, .83*f*bell((b-.105)/.07));
  mix(p, glint, f*(night ? .21 : .73)*bell((b-.143)/.038));

  // A thinner, diagonal arc crosses the window tools at the upper right.
  const u = y + .094 - .60*ramp((x-.993)/.195);
  const corner = bell((x-.99)/.32);
  mix(p, amber, .64*corner*bell((u+.05)/.124));
  mix(p, peach, .8*corner*bell((u+.019)/.04));
  mix(p, glint, corner*(night ? .37 : .99)*bell((u+.005)/.008));
  mix(p, glint, .95*corner*bell(u/.0016));
  mix(p, amber, .77*corner*ramp(u/.002)*bell((u-.014)/.084));
  mix(p, haze, .32*corner*bell((u-.088)/.046));
  // Fade out the brightest areas under small metadata at the lower edge.
  const base = night ? [37,35,34] : [250,249,245];
  const focus = ramp((y-.35)/.10)*bell((x-.53)/.32);
  mix(p,base,(night ? .30 : .26)+.14*focus);
  if (!night) {
    // Pearl-white paper and warm greys occupy the reading surface.
    // Keep the amber spill close to the two refracting edges.
    const lip = Math.max(bell(h/.047)*side, bell(b/.052)*right, bell(u/.035)*corner);
    const intensity = .24+.38*lip;
    const neutral = .25*p[0]+.62*p[1]+.13*p[2];
    mix(p,[neutral+2,neutral+1,neutral-3],1-intensity);
    mix(p,base,.16+.36*focus-.22*lip);
  }
  mix(p,base,(night ? .65 : .56)*ramp((y-.795)/.037));
  mix(p,haze,.23*bell((x-.20)/.21)*bell((y-.95)/.19));
  return p.map(n => Math.min(255,n));
}

function chunk(kind, bytes) {
  const result = Buffer.alloc(12+bytes.length);
  result.writeUInt32BE(bytes.length);
  result.write(kind,4);
  bytes.copy(result,8);
  result.writeUInt32BE(crc32(result.subarray(4,-4)),result.length-4);
  return result;
}

await mkdir(folder,{recursive:true});
for(const night of [false,true]) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width);
  ihdr.writeUInt32BE(height,4);
  ihdr[8]=8;
  ihdr[9]=2;
  const stride=1+3*width, pixels=Buffer.alloc(stride*height);
  for(let j=0;j<height;j++) {
    const row=j*stride;
    pixels[row]=1;
    const last=[0,0,0];
    for(let i=0;i<width;i++) {
      const pixel=paint((i+.5)/width,(j+.5)/height,night);
      for(let k=0;k<3;k++){
        const value=Math.round(pixel[k]);
        pixels[row+1+3*i+k]=value-last[k];
        last[k]=value;
      }
    }
  }
  const png=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',ihdr),
    chunk('IDAT',deflateSync(pixels,{level:9})),chunk('IEND',Buffer.alloc(0))]);
  await writeFile(path.join(folder,night?'studio-night.png':'studio.png'),png);
}
