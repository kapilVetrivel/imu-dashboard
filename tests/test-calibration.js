/* Goes through the guided calibration with a simulated sensor that has known errors, held
   crooked and by hand, and checks that wrong positions and shaking are refused.
   Run: node test-calibration.js [dashboard file] */
const fs=require('fs');
const t=fs.readFileSync(process.argv[2]||__dirname+"/../xiao-imu-dashboard.html",'utf8');
const X=new Function(t.slice(t.indexOf('const RAD ='),t.indexOf('/* ---- 3D view ---- */'))+';return{Calibrator,POSITIONS,fitAccel,applyCalibration,qMatrix,mVec,GRAVITY,RAD}')();
let seed=11;
const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
const nrm=()=>Math.sqrt(-2*Math.log(rnd()))*Math.cos(2*Math.PI*rnd());
let fail=0;
const ck=(n,o,v='')=>{console.log(o?'PASS':'FAIL',n,v);if(!o)fail++};
const OFF=[.35,-.22,.41],SC=[1.02,.985,.97],GB=[-.6,-2.6,-.4];
function sample(dirBoard,usb,{tilt=0,noise=.024,gn=.1}={}){const s=Math.sin(usb*X.RAD),c=Math.cos(usb*X.RAD);let d=[dirBoard[0]*s+dirBoard[1]*c,-dirBoard[0]*c+dirBoard[1]*s,dirBoard[2]];
 d=d.map((v,i)=>v+tilt*[.6,-.7,.4][i]);const n=Math.hypot(...d);const g=d.map(v=>v/n*X.GRAVITY);
 return[g.map((v,i)=>v/SC[i]+OFF[i]+nrm()*noise),GB.map(v=>v+nrm()*gn)]}
for(const usb of[0,90,180,-90]){const c=new X.Calibrator();let n=0;
 X.POSITIONS.forEach((p,k)=>{for(let i=0;i<300&&c.index===k;i++,n++)c.add(...sample(p.up,usb,{tilt:k%2?.18:-.12,noise:k>1?.08:.024,gn:k>1?1:.1}))});
 const r=c.finished&&c.result();const e=r?Math.max(...r.offset.map((v,i)=>Math.abs(v-OFF[i]))):9,es=r?Math.max(...r.scale.map((v,i)=>Math.abs(v-SC[i]))):9,eg=r?Math.max(...r.gyro.map((v,i)=>Math.abs(v-GB[i]))):9;
 let worst=0;if(r)for(let i=0;i<500;i++){const d=[nrm(),nrm(),nrm()],m=Math.hypot(...d);const [a,g]=sample(d.map(v=>v/m),usb,{noise:0});worst=Math.max(worst,Math.abs(Math.hypot(...X.applyCalibration(r,a,g).accel)-X.GRAVITY))}
 ck('USB '+usb+': crooked, hand-held',r&&(r.usbAngle-usb)%360===0&&e<.05&&es<.005&&eg<.05&&worst<.06,`offset err ${e.toFixed(3)} scale err ${es.toFixed(4)} gyro err ${eg.toFixed(3)} worst |g| err in any direction ${worst.toFixed(3)} samples ${n}`)}
let c=new X.Calibrator();
for(let i=0;i<300;i++)c.add(...sample([0,0,-1],0));
ck('wrong position refused',c.index===0&&/Match/.test(c.hint),c.hint);
c=new X.Calibrator();
for(let i=0;i<300;i++)c.add(...sample([0,0,1],0,{noise:.5,gn:8}));
ck('shaking refused',c.index===0&&/still/.test(c.hint),c.hint);
c=new X.Calibrator();
for(let i=0;i<80;i++)c.add(...sample([0,0,1],0));
for(let i=0;i<30;i++)c.add(...sample([0,0,1],0,{noise:1,gn:20}));
ck('moving restarts the hold',c.progress===0);
c=new X.Calibrator();
for(let i=0;i<150;i++)c.add(...sample([0,0,1],0));
ck('advances once',c.index===1,'progress '+c.progress);
c.back();
ck('back',c.index===0);
c=new X.Calibrator();
const feed=(d,n=200)=>{const k=c.index;for(let i=0;i<n&&c.index===k;i++)c.add(...sample(d,0))};
feed([0,0,1]);
feed([0,0,-1]);
feed([0,1,0]);
feed([0,-1,0]);
feed([-1,0,0]);
ck('left/right mix-up refused',c.index===4);
{ // what the page does with a known correction
  const r = X.applyCalibration({ offset: OFF, scale: SC, gyro: GB }, ...sample([0, 0, 1], 0, { noise: 0, gn: 0 }));
  ck('correction applied the right way', Math.hypot(...r.gyro) < 1e-9 && Math.abs(r.accel[2] - X.GRAVITY) < 1e-9 && Math.hypot(r.accel[0], r.accel[1]) < 1e-9);
}
ck('nonsense rejected',X.fitAccel([[9.8,0,0],[9.8,0,0],[0,9.8,0],[0,-9.8,0],[0,0,9.8],[0,0,-9.8]])===null&&X.fitAccel([[14,0,0],[-6,0,0],[0,9.8,0],[0,-9.8,0],[0,0,9.8],[0,0,-9.8]])===null);
X.POSITIONS.forEach((p,i)=>{const m=X.qMatrix(p.q);const u=X.mVec(m,p.up),z=X.mVec(m,[0,0,1]),y=X.mVec(m,[0,1,0]);ck('picture '+p.title,u[2]>.999&&(i<2||z[1]<-.999)&&(i!==4||y[0]<-.999)&&(i!==5||y[0]>.999))});
process.exit(fail?1:0)
