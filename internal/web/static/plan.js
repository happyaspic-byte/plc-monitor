// Illustrative axonometric floor, in model units. All moving parts, rail ends
// and leader anchors share a projection; labels stay horizontal in screen space.
export const slope = .425;
const point = (x,y,z=0) => [440+x-y, 109+(x+y)*slope-z];
const xy = (x,y,z) => point(x,y,z).join(' ');
const series = (n,fn) => Array.from({length:n},(_,i) => fn(i)).join('');
const path = (cls,d) => `<path class="${cls}" d="${d}"/>`;
const use = (id,x,y,z=0) => `<use href="#${id}" x="${x-y}" y="${(x+y)*slope-z}"/>`;

// Three lit faces. Local symbols are drawn at model origin and reused without
// a second projection. Small bevels come from the highlight along the top face.
function box(cls,x,y,z,w,d,h) {
  const [u,v] = point(x,y,z+h);
  const a = w*slope, b = d*slope;
  return `<g class="${cls}">
    ${path('west',`M${u-d} ${v+b}l${w} ${a}v${h}l${-w} ${-a}Z`)}
    ${path('east',`M${u+w} ${v+a}l${-d} ${b}v${h}l${d} ${-b}Z`)}
    ${path('cap',`M${u} ${v}l${w} ${a}l${-d} ${b}l${-w} ${-a}Z`)}
  </g>`;
}
const line = (cls,a,b) => path(cls,`M${xy(...a)}L${xy(...b)}`);
const deckD = (x,y,w,d,z=0) => `M${xy(x,y,z)}L${xy(x+w,y,z)} ${xy(x+w,y+d,z)} ${xy(x,y+d,z)}Z`;
const deck = (cls,x,y,w,d,z=0) => path(cls,deckD(x,y,w,d,z));
const points = (list,closed=true) => list.map(([x,y,z],i) => `${i?'L':'M'}${xy(x,y,z)}`).join('') + (closed?'Z':'');
const faultEdge = (...shapes) => path('fault-edge',shapes.join(' '));

function symbols() {
  return `<defs>
    <g id="bin">
      ${box('iron',1,1,0,22,17,2)}${box('bin',2,2,2,20,15,8)}
      ${deck('tape',2,8,20,2,10.1)}${line('ticket',[22,5,6],[22,10,6])}
    </g>
    <g id="stack">
      ${series(3,i=>box('pallet',i*9,0,0,4,21,1.8))}${box('pallet',0,0,1.8,22,21,1)}
      ${box('stock',1,1,2.8,20,19,12.2)}
      ${deck('tape',9,1,4,19,15.1)}${line('ticket',[13,20,10],[18,20,10])}
    </g>
    <g id="post">
      ${box('iron',-0.8,-0.8,0,3.25,3.25,2.2)}${box('steel',0,0,0,1.65,1.65,77)}
    </g>
    <g id="rib">${box('steel',0,0,0,24,1.75,2)}</g>
    <g id="tread">
      ${box('iron',.6,-1,.4,1.8,26,1.2)}${box('roller',0,0,0,3,24,2)}
    </g>
    <g id="drive">
      ${box('iron',0,0,0,19,11,2)}${box('body',2,1,2,12,9,7)}
      ${box('iron',14,1,3,4,9,6)}${box('steel',8,4,8,2.5,3,3)}
      ${box('iron',4,10,3.5,9,.8,1)}${box('iron',4,10,6,9,.8,1)}
      ${box('lamp',15.5,10,4.5,2,1.5,2.2)}
    </g>
    <g id="truck">
      ${box('iron',-16,-10,2,32,20,5)}${box('body',-17,-11,6,34,22,7)}
      ${box('steel',-15,-10,13,30,20,2)}${box('body',-15,-12,11,30,2,4)}
      ${box('body',-15,10,11,30,2,4)}${series(5,i=>use('tread',i*5-11,-12,15))}
      ${box('iron',-12,10,3,6,2.5,4)}${box('iron',6,10,3,6,2.5,4)}
      ${box('iron',8,11,6,6,2,5)}${box('lamp',-12,10,7,5,2,2)}
      ${box('lamp',9.5,13,7.5,3,1,2)}
    </g>
    <g id="lift">
      ${box('iron',-10,-12,1,20,24,5)}${box('body',-12,-14,6,24,28,5)}
      ${box('iron',7,14,6,5,2.5,5)}${box('lamp',8.5,16.5,9,3,1,2)}
      ${box('body',-8,-6,10,5,12,90)}${box('steel',4,-6,10,3,12,90)}
      ${box('iron',-2,3,10,4,2,90)}
      ${box('steel',-6.1,5.8,12,1.2,.8,84)}${box('steel',4.9,5.8,12,1.2,.8,84)}
      ${box('iron',-3,4.8,24,7,1.4,1.2)}${box('iron',-3,4.8,50,7,1.4,1.2)}${box('iron',-3,4.8,76,7,1.4,1.2)}
      ${box('body',-12,-10,100,24,20,5)}
      ${box('lamp',-7,-3,105,14,6,2)}
    </g>
  </defs>`;
}

function foundation() {
  return `<g aria-hidden="true" class="foundation">
    ${deck('ground-shadow',-1,-1,422,390,-13)}${box('foundation',0,0,-9,420,388,9)}
    ${series(9,i=>line('seam',[(i+1)*42,0],[(i+1)*42,388]))}
    ${series(8,i=>line('seam',[0,(i+1)*43],[420,(i+1)*43]))}
    ${deck('lane',4,229,349,46)}${deck('lane',4,310,412,52)}
    ${line('paint',[12,366],[401,366])}${line('paint',[357,12],[357,216])}
    ${series(4,i=>path('direction',`M${xy(83+i*81,367)}l9 9 -18 -1`))}
    ${path('shadow',series(2,i=>series(2,j=>deckD(375+j*22,183+i*30,23,25))))}
    ${series(2,i=>{
      const y = 185+i*30;
      return series(2,j=>use('stack',376+j*22,y));
    })}
  </g>`;
}

function rack(index) {
  const x = 12+index*76;
  const end = 213;
  const bays = 10;
  const pitch = 20;
  // Stock is decorative, not a live capacity readout.
  return `<g class="rack" aria-hidden="true">
    ${deck('shadow',x-4,12,36,205)}${box('iron',x,13,0,24,200,3)}
    ${box('recess',x,13,3,6,200,72)}
    ${series(5,level=>{
      const z = 3+level*14.5;
      return box('beam',x,13,z,24,200,1.8) + series(bays,i=>{
        const seed = (index*17+level*11+i*7+level*i)%13;
        return seed < 3 ? '' : `<g class="load-${seed%3}">${use('bin',x,13+i*pitch,z+2)}</g>`;
      });
    })}
    ${series(bays+1,i=>use('post',x+23,12+i*pitch))}
    ${box('beam',x,13,75,25,200,2)}${box('steel',x+1,14,77,2,199,1.5)}
    ${box('steel',x+21,14,77,2,199,1.5)}${series(bays+1,i=>use('rib',x,12+i*pitch,77))}
    ${use('post',x,end)}${use('post',x+23,end)}
    ${series(3,i=>{
      const z=i*24+4;
      return line('brace',[x+1,end+1,z],[x+23,end+1,z+24])+line('brace',[x+1,end+1,z+24],[x+23,end+1,z]);
    })}
    ${box('plate',x,end,58,25,2,17)}
    <text class="rack-no" transform="matrix(1 ${slope} 0 1 ${xy(x+4,end+2,62)})">0${index+1}</text>
  </g>`;
}

// The rails are fixed; their absolute endpoints also define the only allowed
// travel of a carriage. A static illustration is used for an unobserved aisle.
function track(x,y,length,across) {
  const ties = Math.max(3,Math.round(length/24));
  const pitch = length/(ties+1);
  const tieD = series(ties,i=>{
    const at = (i+1)*pitch;
    return across ? deckD(x+at-1.7,y-12,3.4,24,.5) : deckD(x-12,y+at-1.7,24,3.4,.5);
  });
  const shade = across ? deckD(x-2,y-12,length+4,24) : deckD(x-12,y-2,24,length+4);
  return `<g aria-hidden="true">${path('shadow',shade)}${path('rail-tie',tieD)}${series(2,i=>{
    const side = i ? -8 : 8;
    return across ? box('steel',x,y+side,0,length,2,2) : box('steel',x+side,y,0,2,length,2);
  })}</g>`;
}

function conveyor(id,x,length,load) {
  const y=321;
  return `<g class="machine belt" data-machine="${id}">
    ${deck('shadow',x-3,y,6+length,34)}
    ${series(3,i=>{
      const lx = x+3+i*(length-12)/2;
      return box('iron',lx,y+1,0,6,27,2)+box('steel',lx+1,y+2,0,4,25,13);
    })}
    ${use('drive',x+length-32,y+14,1)}
    ${box('body',x,y,11,length,29,6)}${box('iron',x+1,y+1,17,length-2,27,1)}
    ${series(Math.floor((length-2)/4),i=>use('tread',x+2+i*4,y+2,18))}
    ${box('body',x,y+27,16,length,2,5)}${box('body',x,y,17,length,2,4)}
    ${box('iron',x+3,y+29,13,10,2,6)}
    ${box('lamp',x+5,y+31,16,4,1,2.2)}${box('steel',x+10,y+31,16,2,1,2.2)}
    ${load ? use('stack',x+length*.58,y+5,20) : ''}
    ${faultEdge(
      points([[x,y,21],[x+length,y,21],[x+length,y+29,21],[x,y+29,21]]),
      points([[x+length,y+29,21],[x+length,y+29,11]],false),
      points([[x,y+29,21],[x,y+29,11]],false)
    )}
    <g transform="matrix(1 ${slope} -1 ${slope} ${xy(x+10,y+15,21)})">
      <path class="travel" d="M0 -6l6 6 -6 6m10 -12 6 6 -6 6"/>
    </g>
  </g>`;
}

function cabinet(id,y) {
  return `<g class="machine cabinet" data-machine="${id}">
    ${deck('shadow',368,y,45,36)}${box('iron',372,y,0,36,26,4)}
    ${box('shell',372,y,4,36,26,45)}${box('body',372,y,47,36,26,3)}
    ${line('vent',[374,y+26.2,24],[406,y+26.2,24])}
    ${box('steel',372,y+26,18,1.8,1.5,4)}${box('steel',372,y+26,38,1.8,1.5,4)}
    ${box('iron',376,y+26,26,27,1,16)}${box('body',378,y+27,28,23,1,12)}
    ${box('iron',381,y+28,32,10,1,5.5)}${box('steel',382,y+29,33,8,.6,3.5)}
    ${box('steel',393,y+28,34,2,1,2)}${box('lamp',397,y+28,34,2,1,2)}
    ${series(3,i=>line('vent',[378,y+26.2,10+3*i],[397,y+26.2,10+3*i]))}
    ${box('lamp',394,y+26,18,2.6,1,2.6)}${box('lamp',400,y+26,18,3,1,3)}
    ${box('steel',405,y+26.5,28,2,1.8,7)}
    ${series(3,i=>line('vent',[408.2,y+6,11+3*i],[408.2,y+20,11+3*i]))}
    ${box('iron',399,y+4,50,4,4,2.2)}
    ${faultEdge(
      points([[372,y,50],[408,y,50],[408,y+26,50],[372,y+26,50]]),
      points([[408,y+26,50],[408,y+26,4]],false),
      points([[376,y+27,42],[403,y+27,42],[403,y+27,26],[376,y+27,26]])
    )}
  </g>`;
}

function station() {
  return `<g class="machine" data-machine="GTR-01">
    ${deck('shadow',136,278,153,36)}
    ${box('iron',144,282,0,9,19,2)}${box('iron',268,282,0,9,19,2)}
    ${series(2,i=>box('steel',146+i*124,284,0,5,15,37))}
    ${box('body',139,284,37,145,14,6)}${box('steel',141,287,43,141,2,2)}
    ${box('iron',140,286,43,3,5,3)}${box('iron',281,286,43,3,5,3)}
    ${box('iron',194,289,17,2,2,25)}${box('iron',210,289,17,2,2,25)}
    ${box('steel',190,282,13,26,18,4)}${box('body',189,281,42,28,20,5)}
    ${box('iron',198,291,47,11,7,4)}
    ${box('iron',154,298,29,10,3,9)}
    ${box('lamp',156,301,34,3,1,2.2)}${box('steel',160,301,34,2,1,2.2)}
    ${box('lamp',209,301,43,3,1,2.5)}
    ${box('steel',193,292,8,4,6,5)}${box('steel',209,292,8,4,6,5)}
    ${faultEdge(
      points([[139,284,43],[284,284,43],[284,298,43],[139,298,43]]),
      points([[189,281,47],[217,281,47],[217,301,47],[189,301,47]]),
      points([[217,301,47],[217,301,42]],false),
      points([[151,299,37],[151,299,2]],false),
      points([[275,299,37],[275,299,2]],false)
    )}
  </g>`;
}

function scanner() {
  return `<g class="machine" data-machine="BAR-01">
    ${deck('shadow',104,313,18,47)}
    ${box('iron',106,314,0,13,8,2)}${box('iron',106,350,0,13,8,2)}
    ${box('steel',109,316,0,7,4,47)}${box('steel',109,352,0,7,4,47)}
    ${box('body',106,316,47,13,40,5)}${box('iron',111,331,52,4,12,3)}
    ${box('iron',108,330,42,8,10,5)}${box('lamp',109.5,340,43,5,1,2.2)}
    ${box('iron',108.5,320,22,8,2,8)}${box('steel',111,322,25.5,2.5,1,2.2)}
    ${box('lamp',110,356,37,5,2,4)}
    ${faultEdge(
      points([[106,316,52],[119,316,52],[119,356,52],[106,356,52]]),
      points([[116,320,47],[116,320,2]],false),
      points([[116,356,47],[116,356,2]],false),
      points([[108,330,42],[116,330,42],[116,340,42],[108,340,42]])
    )}
  </g>`;
}

export function plan(pin) {
  const labels = [];
  function tag(id,u,v,x,y,z) {
    labels.push(pin(id,u,v,point(x,y,z)));
  }
  const storage = series(4,i=>{
    const x=62+i*76, y=170-i*28;
    const id=`STC-0${i+1}`;
    tag(id,205+i*185,[72,40,40,96][i],x,y,107);
    return rack(i)+track(x,13,200,false)+`<g class="machine" data-machine="${id}" data-pos-kind="crane" data-pos-start="${203-y}" data-pos-end="${26-y}">
      ${deck('shadow',x-15,y-16,30,33)}${use('lift',x,y)}
      <g class="fork">
        ${box('iron',x-13,y+7,13,26,4,6)}
        ${box('steel',x-11,y+2,16,4,20,3)}${box('steel',x+7,y+2,16,4,20,3)}
        ${use('stack',x-10,y+1,19)}
      </g>
      ${faultEdge(
        points([[x-12,y-10,105],[x+12,y-10,105],[x+12,y+10,105],[x-12,y+10,105]]),
        points([[x+7,y+6,100],[x+7,y+6,10]],false),
        points([[x-12,y-14,11],[x+12,y-14,11],[x+12,y+14,11],[x-12,y+14,11]])
      )}
    </g>`;
  })+rack(4);
  const transfers = series(2,i=>{
    const id=`RGV-0${i+1}`, x=94+i*177;
    tag(id,i?780:107,i?426:137,x,251,18);
    return track(x-83,251,166,true)+`<g class="machine" data-machine="${id}" data-pos-kind="rgv" data-pos-start="-65" data-pos-end="65">
      ${deck('shadow',x-19,239,38,26)}${use('truck',x,251)}
      ${faultEdge(
        points([[x-11,239,17],[x+12,239,17],[x+12,263,17],[x-11,263,17]]),
        points([[x+17,262,13],[x+17,262,6]],false)
      )}
    </g>`;
  });
  tag('PLC-01',795,205,390,58,50);
  tag('PLC-02',791,343,390,123,50);
  tag('GTR-01',629,462,202,291,46);
  tag('CNV-01',103,337,57,335,21);
  tag('BAR-01',102,227,113,335,52);
  tag('CNV-02',170,399,164,335,21);
  tag('CNV-03',293,460,267,335,21);
  tag('CNV-04',454,460,362,335,21);
  return symbols()+foundation()+storage+cabinet('PLC-01',45)+cabinet('PLC-02',110)+
    transfers+station()+conveyor('CNV-01',12,100,true)+scanner()+conveyor('CNV-02',117,94,false)+
    conveyor('CNV-03',218,94,true)+conveyor('CNV-04',318,89,true)+labels.join('');
}
