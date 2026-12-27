/* Checks the orientation filter on simulated motion with sensor errors: accuracy, drift,
   and which way each angle counts, for every way the sensor can sit on the board.
   Run: node test-orientation.js [dashboard file] */
const fs=require('fs');
const t=fs.readFileSync(process.argv[2]||__dirname+"/../xiao-imu-dashboard.html",'utf8');
const part=t.slice(t.indexOf('const RAD ='),t.indexOf('/* ---- 3D view ---- */'));
const {F,qMul,qMatrix,mVec,mTrans,mMul,mInv,angles,boardToRoom,setUsb}=new Function(part+';return{F:OrientationFilter,qMul,qMatrix,mVec,mTrans,mMul,mInv,angles,boardToRoom,setUsb:a=>{usbAngle=a}}')();
const R=Math.PI/180;
let seed=7;
const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
const nrm=()=>Math.sqrt(-2*Math.log(rnd()))*Math.cos(2*Math.PI*rnd());
let fail=0;
const check=(n,ok,v)=>{console.log(ok?'PASS':'FAIL',n,v);if(!ok)fail++};
const m=[2,1,0,1,3,1,0,1,4];
check('matrix inverse',mMul(m,mInv(m)).every((v,i)=>Math.abs(v-(i%4==0))<1e-12),'');
function sim({T=120,rate=()=>[0,0,0],lin=()=>[0,0,0],bias=[-.6,-2.6,-.4],q0=[1,0,0,0],skip=0}){
 const f=new F(.02);const f0=[...q0];let q=q0.slice(),gy=null,g0=null;const sub=20,h=.02/sub;let inc=[],incG=[],n=0;let relStart=null,yawErr=0;
 for(let k=0;k<T*50;k++){let w;for(let j=0;j<sub;j++){w=rate(k*.02+j*h);const a=Math.hypot(...w)*h/2,s=a?Math.sin(a)/Math.hypot(...w):0;q=qMul(q,[Math.cos(a),w[0]*s,w[1]*s,w[2]*s])}
  const M=qMatrix(q);const ac=mVec(mTrans(M),lin((k+1)*.02).map((v,i)=>v+(i==2?9.81:0))).map(v=>v+nrm()*.024);const g=w.map((v,i)=>v+bias[i]*R+nrm()*.1*R);
  const e=f.update(g,ac);if(!g0)g0=e; const a=Math.hypot(...g)*.01,s=Math.sin(a)/Math.hypot(...g);g0=qMul(g0,[Math.cos(a),g[0]*s,g[1]*s,g[2]*s]);
  const up=p=>mVec(mTrans(qMatrix(p)),[0,0,1]);const ang=p=>Math.acos(Math.min(1,up(p).reduce((x,v,i)=>x+v*up(q)[i],0)))/R;
  if(k*.02>skip){inc.push(ang(e));incG.push(ang(g0))}
  // heading error
  const d=qMul(e,[q[0],-q[1],-q[2],-q[3]]);const yaw=2*Math.atan2(d[3],d[0])/R;if(relStart===null&&k*.02>skip)relStart=yaw;yawErr=((yaw-relStart)%360+540)%360-180}
 const rms=x=>Math.sqrt(x.reduce((a,b)=>a+b*b,0)/x.length);return{f,rms:rms(inc),max:Math.max(...inc),gyroOnly:rms(incG),yawErr,bias:f.bias.map(v=>v/R)}}
const tilt=[Math.cos(.4),Math.sin(.4)*.6,Math.sin(.4)*.8,0];
let r=sim({T:60,q0:tilt,skip:5});
check('at rest: tilt error',r.max<.5,r.max.toFixed(2)+'° (gyro only '+r.gyroOnly.toFixed(0)+'°)');
check('at rest: bias found',r.bias.every((v,i)=>Math.abs(v-[-.6,-2.6,-.4][i])<.05)&&r.f.settled,r.bias.map(v=>v.toFixed(2)));
check('at rest: heading drift 55 s',Math.abs(r.yawErr)<1,r.yawErr.toFixed(2)+'°');
const wob=t=>t<5?[0,0,0]:[150*Math.sin(1.9*t),120*Math.sin(1.3*t+1),140*Math.sin(.8*t+2)].map(v=>v*R);
const shake=t=>t<5?[0,0,0]:[3*Math.sin(7*t),3*Math.cos(5*t),2*Math.sin(6*t)];
r=sim({rate:wob,lin:shake,skip:6});
check('hand motion 2 min: tilt RMS',r.rms<2,r.rms.toFixed(2)+'° max '+r.max.toFixed(2)+'° (gyro only '+r.gyroOnly.toFixed(0)+'°)');
check('hand motion: heading drift',Math.abs(r.yawErr)<15,r.yawErr.toFixed(1)+'°');
r=sim({rate:t=>wob(t+5),lin:t=>shake(t+5),skip:60});
check('never still: tilt RMS after 60 s',r.rms<3,r.rms.toFixed(2)+'° bias '+r.bias.map(v=>v.toFixed(2)));
r=sim({T:20,rate:t=>[0,0,t>5&&t<14?20*R:0],bias:[0,0,0],skip:0});
check('slow steady 180° turn kept',Math.abs(r.yawErr)<3,r.yawErr.toFixed(2)+'°');
r=sim({T:5,q0:[0,1,0,0],bias:[0,0,0],skip:.1});
check('upside down start',r.max<1,r.max.toFixed(2)+'°');
// signs, for each possible USB direction
for(const u of[0,90,180,-90]){setUsb(u);const mount=boardToRoom([1,0,0,0],0);const imu=(ax,a)=>{const v=mVec(mTrans([mount[0],mount[3],mount[6],mount[1],mount[4],mount[7],mount[2],mount[5],mount[8]].slice()),ax);return v};
 const M=(b)=>{const s=Math.sin(u*R),c=Math.cos(u*R);return mVec([s,c,0,-c,s,0,0,0,1],b)};const rot=(b,d)=>{const v=M(b),s=Math.sin(d*R/2);return[Math.cos(d*R/2),v[0]*s,v[1]*s,v[2]*s]};
 const A=(q)=>{const base=angles(boardToRoom([1,0,0,0],0));const a=angles(boardToRoom(q,0));return[a.pitch,a.roll,((a.turn-base.turn)+540)%360-180].map(v=>Math.round(v)+0)};
 const p=A(rot([1,0,0],30)),ro=A(rot([0,1,0],30)),tu=A(rot([0,0,1],-30));check('signs, USB at '+u,''+p=='30,0,0'&&''+ro=='0,30,0'&&''+tu=='0,0,30',[p,ro,tu].join(' | '))}
process.exit(fail?1:0)
