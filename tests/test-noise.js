/* Checks that what is shown is steady on a real recording of a board at rest
   (still-board.json) and hardly lags on simulated motion.
   Run: node test-noise.js [dashboard file] */
const fs=require('fs');
const t=fs.readFileSync(process.argv[2]||__dirname+"/../xiao-imu-dashboard.html",'utf8');
const part=t.slice(t.indexOf('const RAD ='),t.indexOf('/* ---- 3D view ---- */'));
const {F,Sm,qMul,angles,boardToRoom}=new Function(part+';return{F:OrientationFilter,Sm:Smoother,qMul,angles,boardToRoom}')();
const R=Math.PI/180;
let fail=0;
const check=(n,ok,v)=>{console.log(ok?'PASS':'FAIL',n,v);if(!ok)fail++};
const sd=v=>{const m=v.reduce((a,b)=>a+b)/v.length;return Math.sqrt(v.reduce((a,b)=>a+(b-m)**2,0)/v.length)};
// 1. real recording of the board at rest
const rows=JSON.parse(fs.readFileSync(__dirname+'/still-board.json'));
let f=new F(.02),s=new Sm,raw=[],sm=[];
rows.forEach((r,i)=>{const accel=r.slice(2,5).map(v=>v/1000),gyro=r.slice(5).map(v=>v/1000),dt=i?(r[1]-rows[i-1][1])/1000:.02;const q=f.update(gyro.map(v=>v*R),accel,dt);const o=s.step({accel,gyro,q},dt);if(i>250){raw.push({accel,gyro,q});sm.push(o)}});
for(const [k,u] of [['accel','m/s²'],['gyro','°/s']])for(let i=0;i<3;i++){const a=sd(raw.map(x=>x[k][i])),b=sd(sm.map(x=>x[k][i]));check('still: '+k+' '+'xyz'[i],b<a/3,`${a.toFixed(4)} → ${b.toFixed(4)} ${u} (${(a/b).toFixed(1)}×)`)}
const jit=(x,n)=>{const v=x.map(o=>angles(boardToRoom(o.q,0))[n]);return sd(v.slice(1).map((c,i)=>c-v[i]))};
for(const n of ['pitch','roll'])check('still: '+n+' jitter not worse',jit(sm,n)<=jit(raw,n),jit(raw,n).toFixed(4)+' → '+jit(sm,n).toFixed(4)+'° per sample');
// 2. lag and shape when moving
const run=(sig,T=6)=>{const s=new Sm,out=[];for(let i=0;i<T*50;i++){const v=sig(i*.02);const q=[Math.cos(v.a*R/2),0,0,Math.sin(v.a*R/2)];out.push([v,s.step({accel:[v.x,0,9.8],gyro:[v.g,0,0],q},.02)])}return out};
const ang=o=>2*Math.atan2(o.q[3],o.q[0])/R;
for(const [n,rate] of [['slow turn 20 °/s',20],['turn 90 °/s',90],['fast turn 300 °/s',300]]){const o=run(t=>({a:t<1?0:Math.min((t-1)*rate,170),x:0,g:0}),1+170/rate*.95);const e=Math.max(...o.map(([v,s])=>Math.abs(ang(s)-v.a)));check(n+': 3D view behind by at most',e<6,e.toFixed(1)+'° ('+(e/rate*1000).toFixed(0)+' ms)')}
{const o=run(t=>({a:0,x:t<1?0:4*Math.sin(2*Math.PI*1.5*(t-1)),g:t<1?0:200*Math.sin(2*Math.PI*1.5*(t-1))}));const tail=o.filter((_,i)=>i>100);const pk=(g)=>Math.max(...tail.map(g));check('hand motion 1.5 Hz: gyro peak kept',pk(([,s])=>s.gyro[0])>180,pk(([,s])=>s.gyro[0]).toFixed(0)+' of 200');check('hand motion 1.5 Hz: accel peak kept',pk(([,s])=>s.accel[0])>3.4,pk(([,s])=>s.accel[0]).toFixed(2)+' of 4')}
{const o=run(t=>({a:t<1?0:40,x:t<1?0:5,g:0}),3);const at=(g,l)=>o.findIndex(([v,s],i)=>i>=50&&g(s)>l*.95)-50;check('sudden step settles',at(ang,40)<=8&&at(s=>s.accel[0],5)<=10,`angle ${at(ang,40)*20} ms, accel ${at(s=>s.accel[0],5)*20} ms`)}
{const s=new Sm;let bad=0;for(let i=0;i<200;i++){const h=i*2*R;const sign=i%7?1:-1;const o=s.step({accel:[0,0,1],gyro:[0,0,0],q:[Math.cos(h/2),0,0,Math.sin(h/2)].map(v=>v*sign)},.02);if(!o.q.every(Number.isFinite)||Math.abs(Math.hypot(...o.q)-1)>1e-9)bad++;let d=(ang(o)-i*2)%360;d=((d+540)%360)-180;if(Math.abs(d)>6)bad++}check('full turns and sign flips are safe',!bad,bad)}
process.exit(fail?1:0)
